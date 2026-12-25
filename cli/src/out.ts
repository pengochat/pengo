/** What the command prints. Plain sentences for people; with --json, one JSON answer on stdout and the talking on stderr. */
import { spawn } from "node:child_process";
import { createInterface } from "node:readline/promises";

let json = false;
export const setJson = (on: boolean) => void (json = on);
export const isJson = () => json;

export const isInteractive = () => !json && Boolean(process.stdin.isTTY && process.stdout.isTTY) && !process.env.CI;

const color = () => Boolean(process.stdout.isTTY) && !process.env.NO_COLOR && process.env.TERM !== "dumb";
const paint = (code: number, end: number) => (text: string) => (color() ? `\u001b[${code}m${text}\u001b[${end}m` : text);
export const bold = paint(1, 22);
export const dim = paint(2, 22);
export const green = paint(32, 39);

/** Words from Pengo or a visitor, without anything that could move the cursor or recolour the terminal. */
// eslint-disable-next-line no-control-regex
export const clean = (text: string) => text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");

export function say(text = ""): void {
  (json ? process.stderr : process.stdout).write(`${text}\n`);
}

/** The command's answer: as JSON when asked for, else whatever `print` says. */
export function answer(data: unknown, print: () => void): void {
  if (json) process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
  else print();
}

export function list(lines: string[], mark = "-"): void {
  for (const line of lines) say(`  ${mark} ${clean(line)}`);
}

async function prompt(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

export async function askText(question: string, fallback = ""): Promise<string> {
  return (await prompt(`${question}${fallback ? dim(` (${fallback})`) : ""} `)) || fallback;
}

export async function askYes(question: string): Promise<boolean> {
  return !/^n/i.test(await prompt(`${question} ${dim("(Y/n)")} `));
}

export async function askChoice<T>(question: string, options: { label: string; value: T }[]): Promise<T> {
  say(question);
  options.forEach((o, i) => say(`  ${i + 1}. ${clean(o.label)}`));
  for (;;) {
    const picked = options[Number(await prompt("Number: ")) - 1];
    if (picked) return picked.value;
  }
}

/** Open a page in the person's browser. False when this computer has none to open. */
export function openBrowser(link: string): boolean {
  if (process.env.CI || process.env.SSH_CONNECTION || process.env.BROWSER === "none") return false;
  if (process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY && !process.env.WSL_DISTRO_NAME) return false;
  const [command, args] =
    process.platform === "darwin" ? ["open", [link]] : process.platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", link]] : ["xdg-open", [link]];
  const child = spawn(command as string, args as string[], { stdio: "ignore", detached: true, windowsHide: true });
  child.on("error", () => undefined);
  child.unref();
  return true;
}
