/** What the command keeps on this computer: its sign-in, and a sign-in that is waiting for approval. Nothing else. */
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { CliError } from "./errors.js";

/** Where Pengo runs. PENGO_URL is for Pengo's own tests; a sign-in is only ever sent to the address it came from. */
export function appOrigin(): string {
  const raw = process.env.PENGO_URL || "https://app.pengo.chat";
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new CliError(`PENGO_URL is not an address: ${raw}`);
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !local) throw new CliError("PENGO_URL must start with https://");
  return url.origin;
}

export function configDir(): string {
  if (process.env.PENGO_CONFIG_DIR) return process.env.PENGO_CONFIG_DIR;
  if (process.platform === "win32") return join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "pengo");
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "pengo");
}

export interface Account {
  client_id: string;
  access_token: string;
  refresh_token: string;
  /** Milliseconds since 1970. */
  expires_at: number;
  scopes: string[];
  signed_in_at: number;
}

/** A sign-in waiting for a person. `id` lets the command recognise its own listener. */
export interface Pending {
  id: string;
  origin: string;
  link: string;
  port: number;
  scopes: string[];
  expires_at: number;
  error?: string;
}

const accountsFile = () => join(configDir(), "credentials.json");
const pendingFile = () => join(configDir(), "pending.json");

function readJson<T>(file: string): T | null {
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new CliError(`Couldn't read ${file}: ${(err as Error).message}`);
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new CliError(`${file} is damaged. Delete it and run: npx pengochat login`);
  }
}

/** Written whole and only readable by this user. */
function writeJson(file: string, value: unknown): void {
  mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  const part = `${file}.${process.pid}.part`;
  writeFileSync(part, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  chmodSync(part, 0o600);
  renameSync(part, file);
}

type Accounts = Record<string, Account>;

export function readAccount(origin: string): Account | null {
  return readJson<Accounts>(accountsFile())?.[origin] ?? null;
}

export function saveAccount(origin: string, account: Account | null): void {
  const all = readJson<Accounts>(accountsFile()) ?? {};
  if (account) all[origin] = account;
  else delete all[origin];
  if (Object.keys(all).length) writeJson(accountsFile(), all);
  else rmSync(accountsFile(), { force: true });
}

export const readPending = (): Pending | null => readJson<Pending>(pendingFile());
export const savePending = (pending: Pending): void => writeJson(pendingFile(), pending);
export function clearPending(id?: string): void {
  if (!id || readPending()?.id === id) rmSync(pendingFile(), { force: true });
}

export const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** One at a time across every running command: two of them renewing the same sign-in would end it. */
export async function withLock<T>(run: () => Promise<T>): Promise<T> {
  mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  const lock = join(configDir(), "lock");
  for (let tries = 0; ; tries++) {
    try {
      mkdirSync(lock);
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      const age = Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? 0);
      if (age > 40_000 || tries > 300) rmSync(lock, { recursive: true, force: true });
      else await sleep(150);
    }
  }
  try {
    return await run();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}
