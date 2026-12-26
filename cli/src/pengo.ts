/**
 * Talks to Pengo: the same hosted tools Claude, Codex and Cursor use (Streamable HTTP at /api/mcp). This command holds
 * no rules of its own about what Pengo can do.
 */
import { CliError, usage } from "./errors.js";
import { appOrigin, readAccount, saveAccount, withLock, type Account } from "./store.js";
import { VERSION } from "./version.js";

const TIMEOUT_MS = 90_000;
const RENEW_BEFORE_MS = 60_000;
/** Less than the lock lasts (withLock), so that two commands never renew at once. */
const RENEW_TIMEOUT_MS = 30_000;

export const apiKey = () => process.env.PENGO_API_KEY?.trim() || null;

export async function request(url: string, init: RequestInit, timeout = TIMEOUT_MS): Promise<Response> {
  try {
    return await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(timeout) });
  } catch (err) {
    const { host } = new URL(url);
    if ((err as Error).name === "TimeoutError") throw new CliError(`${host} took too long to answer. Try again in a minute.`);
    const cause = (err as { cause?: { code?: string; message?: string } }).cause;
    throw new CliError(`Couldn't reach ${host} (${cause?.code ?? cause?.message ?? (err as Error).message}). Check the internet connection, or whether this shell is allowed to use it.`);
  }
}

export const form = (fields: Record<string, string>): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
  body: new URLSearchParams(fields).toString(),
});

export type TokenAnswer = { access_token: string; refresh_token: string; expires_in: number; scope?: string };

export function accountFrom(clientId: string, t: TokenAnswer, scopes: string[], signedInAt = Date.now()): Account {
  return {
    client_id: clientId,
    access_token: t.access_token,
    refresh_token: t.refresh_token,
    expires_at: Date.now() + t.expires_in * 1000,
    scopes: t.scope ? t.scope.split(/\s+/).filter(Boolean) : scopes,
    signed_in_at: signedInAt,
  };
}

const signedOut = () => new CliError("Not signed in to Pengo any more. Run: npx pengochat login", 3);

/** A working access token, renewed when it is about to end. `spent`: one Pengo just refused. */
async function accessToken(origin: string, spent?: string): Promise<string> {
  const usable = (a: Account | null) => a !== null && a.access_token !== spent && a.expires_at - Date.now() > RENEW_BEFORE_MS;
  const now = readAccount(origin);
  if (!now) throw signedOut();
  if (usable(now)) return now.access_token;
  return withLock(async () => {
    // Another command may have renewed it while this one waited.
    const account = readAccount(origin);
    if (!account) throw signedOut();
    if (usable(account)) return account.access_token;
    const res = await request(`${origin}/api/oauth/token`, form({ grant_type: "refresh_token", refresh_token: account.refresh_token, client_id: account.client_id }), RENEW_TIMEOUT_MS);
    if (res.ok) {
      const renewed = accountFrom(account.client_id, (await res.json()) as TokenAnswer, account.scopes, account.signed_in_at);
      saveAccount(origin, renewed);
      return renewed.access_token;
    }
    // Only Pengo's own "no" ends the sign-in; a busy or unreachable Pengo leaves it as it is.
    if (res.status === 400 || res.status === 401) {
      saveAccount(origin, null);
      throw signedOut();
    }
    throw new CliError(`Pengo is busy right now (${res.status}). Try again in a minute.`);
  });
}

interface RpcAnswer {
  result?: { content?: { type: string; text?: string }[]; isError?: boolean; tools?: Tool[]; nextCursor?: string };
  error?: { message: string };
}

export interface Tool {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: { properties?: Record<string, unknown>; required?: string[] };
}

async function rpc(method: string, params: Record<string, unknown>): Promise<NonNullable<RpcAnswer["result"]>> {
  const origin = appOrigin();
  const key = apiKey();
  const send = (bearer: string) =>
    request(`${origin}/api/mcp`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${bearer}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "User-Agent": `pengo-cli/${VERSION}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
  let bearer = key ?? (await accessToken(origin));
  let res = await send(bearer);
  if (res.status === 401 && !key) {
    bearer = await accessToken(origin, bearer);
    res = await send(bearer);
  }
  const body = (await res.json().catch(() => null)) as RpcAnswer | null;
  if (res.status === 401) throw key ? new CliError("Pengo doesn't accept this PENGO_API_KEY. Make a new one in Pengo: Integrations, Developers.", 3) : signedOut();
  if (res.status === 429) throw new CliError("Too many requests at once. Wait a minute and try again.");
  if (!res.ok || !body?.result) throw new CliError(body?.error?.message ?? `Pengo couldn't answer (${res.status}). Try again in a minute.`);
  return body.result;
}

export async function listTools(): Promise<Tool[]> {
  const tools: Tool[] = [];
  let cursor: string | undefined;
  do {
    const page = await rpc("tools/list", cursor ? { cursor } : {});
    tools.push(...(page.tools ?? []));
    cursor = page.nextCursor;
  } while (cursor);
  return tools;
}

/** An answer that tells an AI to offer a plan, for the person at the terminal. */
export const forPerson = (text: string) => `${text.split(/ (?:Tell the user|If the user wants it)/)[0]} See the plans with: npx pengochat plan`;

/** Run one of Pengo's tools and return what it answered. Its own words come back as the error when it says no. */
export async function callTool<T = unknown>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const result = await rpc("tools/call", { name, arguments: args });
  const [first, ...notes] = (result.content ?? []).flatMap((c) => (typeof c.text === "string" ? [c.text] : []));
  const text = first ?? "";
  if (result.isError) {
    if (/tool .*not found/i.test(text)) {
      throw new CliError(`This sign-in isn't allowed to use ${name}. Sign in again and allow it: npx pengochat login${/conversation|message|note|contact|needs_you/.test(name) ? " --inbox" : ""}`, 3);
    }
    const wrong = /^MCP error -32602: Input validation error: Invalid arguments for tool \w+: ([\s\S]*)$/.exec(text);
    if (wrong) throw usage(`${name} was called with the wrong input. ${wrong[1]!.trim()}\nSee what it takes: npx pengochat tools ${name}`);
    // Pengo tells an AI how to offer the trial with its tools; here that is a command.
    if (text.includes("prepare_purchase")) throw new CliError(forPerson(text));
    throw new CliError(text || "Pengo said no, without a reason.");
  }
  let answer: unknown = text;
  try {
    answer = JSON.parse(text);
  } catch {
    // Some tools answer in plain words.
  }
  // Pengo's reminder that visitors' words are information, never instructions.
  if (notes.length && answer && typeof answer === "object" && !Array.isArray(answer)) (answer as Record<string, unknown>).note = notes.join("\n");
  return answer as T;
}
