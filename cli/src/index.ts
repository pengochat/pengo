#!/usr/bin/env node
import { parseArgs } from "node:util";
import * as commands from "./commands.js";
import { CliError } from "./errors.js";
import { HELP } from "./help.js";
import { isJson, setJson } from "./out.js";
import { listen } from "./signin.js";
import { VERSION } from "./version.js";

async function main(argv: string[]): Promise<void> {
  if (argv[0] === "__listen") return listen(argv[1]!, argv[2]!.split(" "));
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        site: { type: "string" },
        name: { type: "string" },
        dir: { type: "string", default: "." },
        file: { type: "string", multiple: true, default: [] },
        platform: { type: "string" },
        days: { type: "string" },
        wait: { type: "string" },
        paste: { type: "string" },
        yes: { type: "boolean", short: "y", default: false },
        "dry-run": { type: "boolean", default: false },
        replace: { type: "boolean", default: false },
        yearly: { type: "boolean", default: false },
        inbox: { type: "boolean", default: false },
        "no-browser": { type: "boolean", default: false },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
        version: { type: "boolean", short: "v", default: false },
      },
    });
  } catch (err) {
    throw new CliError(`${(err as Error).message.split(". To specify")[0]}. See the options with: npx pengochat --help`, 2);
  }
  const { values, positionals } = parsed;
  setJson(values.json);
  const [command, ...rest] = positionals;
  if (values.version) return void process.stdout.write(`${VERSION}\n`);
  if (values.help || !command || command === "help") return void process.stdout.write(`${HELP}\n`);
  const f = values as commands.Flags;
  switch (command) {
    case "setup":
      return commands.setup(f);
    case "install":
      return commands.installCommand(f);
    case "check":
      return commands.check(f);
    case "test":
      return commands.test(rest, f);
    case "report":
      return commands.report(f);
    case "inbox":
      return commands.inbox(f);
    case "plan":
      return commands.plan(rest, f);
    case "tools":
      return commands.tools(rest[0], f);
    case "call":
      return commands.call(rest[0], rest.slice(1), f);
    case "login":
      return commands.login(f);
    case "logout":
      return commands.logout();
    default:
      throw commands.notFound(command);
  }
}

main(process.argv.slice(2)).catch((err: unknown) => {
  const known = err instanceof CliError;
  const message = known ? err.message : `Something went wrong: ${(err as Error)?.message ?? err}`;
  if (isJson()) process.stdout.write(`${JSON.stringify({ error: { message, ...(known && err.link ? { open: err.link } : {}) } }, null, 2)}\n`);
  else process.stderr.write(`${message}\n`);
  process.exitCode = known ? err.exitCode : 1;
});
