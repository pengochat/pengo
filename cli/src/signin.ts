/**
 * Signing in, in the browser. The command never sees a password: Pengo's own page asks the owner what this command may
 * do and sends them back to a small listener on this computer (OAuth 2.1 with PKCE, RFC 8252).
 *
 * The listener is its own process. Coding agents stop a command after a minute or two, and someone new to Pengo needs
 * longer to make an account: their approval still lands, and the next command finds it.
 */
import { spawn } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { CliError } from "./errors.js";
import { accountFrom, apiKey, form, request, type TokenAnswer } from "./pengo.js";
import { appOrigin, clearPending, readAccount, readPending, saveAccount, savePending, sleep, withLock, type Account, type Pending } from "./store.js";
import { VERSION } from "./version.js";

const CLIENT_NAME = "Pengo command line";
const LISTEN_MS = 30 * 60_000;

export const SETUP_SCOPES = ["install:read", "install:write", "setup:read", "setup:write", "knowledge:read", "knowledge:write"];
export const INBOX_SCOPES = ["conversations:read", "conversations:write", "contacts:read"];

const covers = (has: string[], needs: string[]) => needs.every((s) => has.includes(s));

// ─── The listener ─────────────────────────────────────────────────────────────

const PAGE = (title: string, body: string) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;color:#0b1f33;background:#f3f8fb}main{max-width:26rem;padding:2rem;text-align:center}h1{font-size:1.5rem;margin:0 0 .5rem}p{margin:0;color:#4a6072}</style>
<main><h1>${title}</h1><p>${body}</p></main></html>`;

function page(res: ServerResponse, status: number, title: string, body: string) {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", Connection: "close" });
  res.end(PAGE(title, body));
}

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

async function saidNo(res: Response, doing: string): Promise<CliError> {
  const body = (await res.json().catch(() => null)) as { error_description?: string } | null;
  return new CliError(`Pengo couldn't ${doing}: ${body?.error_description ?? res.status}`);
}

/** Runs in its own process (`pengochat __listen <id> <scopes>`): makes the link, waits for the approval, keeps the sign-in. */
export async function listen(id: string, scopes: string[]): Promise<void> {
  const origin = appOrigin();
  const state = randomBytes(24).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  let client = "";
  let redirect = "";
  let done = false;

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    // The command asks these two; only it knows the id.
    if (url.pathname === `/${id}/alive`) return void res.end("yes");
    if (url.pathname === `/${id}/stop`) {
      res.end("ok");
      return finish();
    }
    if (url.pathname !== "/callback") return page(res, 404, "Nothing here", "Go back to your terminal.");
    if (!same(url.searchParams.get("state") ?? "", state) || (url.searchParams.get("iss") ?? origin) !== origin) {
      return page(res, 400, "This link is from another sign-in", "Go back to your terminal and use the newest link.");
    }
    if (done) return page(res, 200, "Pengo is connected", "You can close this tab and go back to your terminal.");
    const code = url.searchParams.get("code");
    if (!code) {
      const declined = url.searchParams.get("error") === "access_denied";
      fail(declined ? "The connection was declined in the browser." : (url.searchParams.get("error_description") ?? "Pengo didn't approve the connection."));
      page(res, 200, "Not connected", "Nothing was changed. You can close this tab.");
      return finish();
    }
    done = true;
    exchange(code).then(
      () => {
        page(res, 200, "Pengo is connected", "You can close this tab and go back to your terminal.");
        finish();
      },
      (err: Error) => {
        fail(err.message);
        page(res, 200, "Not connected", "Something went wrong. Your terminal says what.");
        finish();
      }
    );
  });

  const pending = (extra: Partial<Pending> = {}): Pending => ({ id, origin, link: "", port: (server.address() as AddressInfo | null)?.port ?? 0, scopes, expires_at: Date.now() + LISTEN_MS, ...extra });
  const fail = (error: string) => savePending(pending({ error }));
  function finish() {
    clearTimeout(timer);
    server.close();
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 1_500).unref();
  }
  const timer = setTimeout(() => {
    clearPending(id);
    finish();
  }, LISTEN_MS);

  async function exchange(code: string) {
    const res = await request(
      `${origin}/api/oauth/token`,
      form({ grant_type: "authorization_code", code, code_verifier: verifier, client_id: client, redirect_uri: redirect, resource: `${origin}/api/mcp` })
    );
    if (!res.ok) throw await saidNo(res, "finish signing in");
    const account = accountFrom(client, (await res.json()) as TokenAnswer, scopes);
    const before = await withLock(async () => {
      const old = readAccount(origin);
      saveAccount(origin, account);
      return old;
    });
    clearPending(id);
    if (before) await revoke(origin, before).catch(() => undefined);
  }

  try {
    await new Promise<void>((ok, no) => {
      server.once("error", no);
      server.listen(0, "127.0.0.1", ok);
    });
    redirect = `http://127.0.0.1:${(server.address() as AddressInfo).port}/callback`;
    const res = await request(`${origin}/api/oauth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        client_name: CLIENT_NAME,
        redirect_uris: [redirect],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        software_id: "pengo-cli",
        software_version: VERSION,
      }),
    });
    if (!res.ok) throw await saidNo(res, "start signing in");
    client = ((await res.json()) as { client_id: string }).client_id;
    const query = new URLSearchParams({
      response_type: "code",
      client_id: client,
      redirect_uri: redirect,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      state,
      scope: scopes.join(" "),
      resource: `${origin}/api/mcp`,
    });
    savePending(pending({ link: `${origin}/api/oauth/authorize?${query}` }));
  } catch (err) {
    fail((err as Error).message);
    finish();
  }
}

// ─── The command's side ───────────────────────────────────────────────────────

async function ask(p: Pending, what: "alive" | "stop"): Promise<boolean> {
  return fetch(`http://127.0.0.1:${p.port}/${p.id}/${what}`, { signal: AbortSignal.timeout(2_000) }).then((r) => r.ok, () => false);
}

/** The sign-in link that already waits, or a new one. */
async function waitingLink(origin: string, scopes: string[]): Promise<Pending> {
  const open = readPending();
  if (open && !open.error && (await ask(open, "alive"))) {
    if (open.origin === origin && covers(open.scopes, scopes)) return open;
    await ask(open, "stop");
  }
  clearPending();
  const id = randomBytes(18).toString("base64url");
  spawn(process.execPath, [fileURLToPath(new URL("./index.js", import.meta.url)), "__listen", id, scopes.join(" ")], {
    cwd: homedir(),
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  }).unref();
  for (let i = 0; i < 300; i++) {
    const p = readPending();
    if (p?.id === id) {
      if (!p.error) return p;
      clearPending(id);
      throw new CliError(p.error);
    }
    await sleep(100);
  }
  throw new CliError("Couldn't start signing in. Try again.");
}

/** Hand the listener the address a browser on another computer ended on. */
export async function pasteReturn(address: string): Promise<void> {
  const open = readPending();
  if (!open || open.error || !(await ask(open, "alive"))) throw new CliError("No sign-in is waiting. Start one with: npx pengochat login");
  let query: string;
  try {
    const url = new URL(address.trim());
    if (url.pathname !== "/callback") throw new Error();
    query = url.search;
  } catch {
    throw new CliError("That isn't the address Pengo sent the browser to. It starts with http://127.0.0.1 and has /callback in it.", 2);
  }
  const res = await fetch(`http://127.0.0.1:${open.port}/callback${query}`, { signal: AbortSignal.timeout(100_000) });
  if (res.status === 400) throw new CliError("That address is from another sign-in. Use the newest link.");
}

export interface SignInOptions {
  scopes: string[];
  /** Ask again when the sign-in there is doesn't allow these. */
  must?: string[];
  waitMs: number;
  interactive: boolean;
  /** Show the link, and open the browser. */
  onLink: (link: string) => void;
}

/** Signed in, or signing in now. Null: an API key is used instead. */
export async function signIn(o: SignInOptions): Promise<Account | null> {
  if (apiKey()) return null;
  const origin = appOrigin();
  const before = readAccount(origin);
  if (before && covers(before.scopes, o.must ?? [])) return before;
  const pending = await waitingLink(origin, o.scopes);
  o.onLink(pending.link);

  const lines = o.interactive ? createInterface({ input: process.stdin }) : null;
  let pasted: string | null = null;
  lines?.on("line", (line) => {
    if (!line.trim()) return;
    pasteReturn(line).catch((err: Error) => (pasted = err.message));
  });
  try {
    for (const end = Date.now() + o.waitMs; Date.now() < end; ) {
      const now = readAccount(origin);
      if (now && now.access_token !== before?.access_token && now.signed_in_at !== before?.signed_in_at) return now;
      const p = readPending();
      if (p?.error) {
        clearPending();
        throw new CliError(p.error, 3);
      }
      if (pasted) {
        process.stderr.write(`${pasted}\n`);
        pasted = null;
      }
      await sleep(400);
    }
  } finally {
    lines?.close();
  }
  throw new CliError("Waiting for someone to approve this in the browser. The link keeps working for half an hour; when it's approved, run the same command again.", 3, pending.link);
}

async function revoke(origin: string, account: Account): Promise<void> {
  const res = await request(`${origin}/api/oauth/revoke`, form({ token: account.refresh_token, client_id: account.client_id }));
  if (!res.ok) throw new CliError(`Pengo couldn't end the connection (${res.status}).`);
}

/** End the connection in Pengo, then forget it here. */
export async function signOut(): Promise<boolean> {
  const origin = appOrigin();
  const open = readPending();
  if (open) await ask(open, "stop");
  clearPending();
  const account = readAccount(origin);
  if (!account) return false;
  await revoke(origin, account);
  saveAccount(origin, null);
  return true;
}
