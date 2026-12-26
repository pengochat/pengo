/** The built command from start to finish, against a small stand-in for Pengo: the sign-in, the setup and the way out. */
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const CLI = resolve(import.meta.dirname, "..");
const ID = "052b03bf-1e4d-4355-9257-cf9e91a528a5";
const TAG = `<script src="https://app.pengo.chat/embed.js" data-property-id="${ID}" async></script>`;

const temp = mkdtempSync(join(tmpdir(), "pengo-cli-"));
let server: Server;
let origin = "";
let project = "";
let config = "";
let n = 0;

/** What the stand-in knows, and what it was asked. */
const pengo = {
  sites: [] as { id: string; name: string; url: string }[],
  codes: new Map<string, string>(),
  access: new Set<string>(),
  refresh: new Set<string>(),
  scope: "",
  shows: false,
  expiresIn: 3600,
  log: [] as string[],
};

const TOOLS: Record<string, (args: Record<string, unknown>) => unknown> = {
  list_sites: () => ({ sites: pengo.sites }),
  create_site: ({ name, url }) => {
    const site = { id: ID, name: String(name), url: String(url) };
    pengo.sites.push(site);
    return site;
  },
  get_install_instructions: ({ platform }) => ({
    platform: { id: platform ?? "webflow", label: platform ?? "Webflow" },
    placement: "Before </body>",
    steps: ["Paste the code", "Publish"],
    tip: null,
    snippet: { language: "html", filename: null, code: TAG },
    content_security_policy: "script-src https://app.pengo.chat",
  }),
  get_plan: () => ({
    plan: null,
    state: pengo.shows ? "free trial of Growth" : "No plan yet",
    chat_shows_on_website: pengo.shows,
    free_trial: { available: !pengo.shows, plan: "Growth", days: 7 },
    ai_credits: null,
    plans: [{ plan: "growth", name: "Growth", for: "Small teams", price: { monthly: "$1 a month", yearly: "$10 a year" }, seats_included: 5, websites_included: 1, ai_credits_a_month: 1000 }],
    ai_credit_packs: [],
  }),
  verify_install: ({ site_id }) => ({ site_id, live: true, last_seen_at: "now", live_on: "harbour-coffee.example", test_hosts: [], problems: [], dashboard: "" }),
  get_setup_status: () => ({ websites: [{ site_id: ID, intelligence: "on" }] }),
  ask_pengo: ({ question }) => {
    if (question === "Do you ship?") throw new Error("You've used the free test questions.");
    return { reply: "Yes.", outcome: "answer", confidence: 80, sources: question === "Do you repair tents?" ? [] : [{ title: "Delivery", url: null }], free_previews_left: 3 };
  },
  search_knowledge: () => {
    throw new Error("MCP error -32602: Input validation error: Invalid arguments for tool search_knowledge: Invalid input: expected string, received undefined at question");
  },
  get_report: () => {
    throw new Error("This part of Pengo starts with the free trial. Nothing was done. Tell the user they can try it, and give them the link from prepare_purchase.");
  },
};

beforeAll(async () => {
  const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc");
  execFileSync(process.execPath, [tsc, "-p", CLI, "--outDir", join(temp, "dist")]);
  writeFileSync(join(temp, "package.json"), readFileSync(join(CLI, "package.json")));

  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const url = new URL(req.url!, origin);
      const send = (status: number, data: unknown) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(data));
      const tokens = () => {
        const id = ++n;
        pengo.access.add(`access-${id}`);
        pengo.refresh.add(`refresh-${id}`);
        send(200, { access_token: `access-${id}`, refresh_token: `refresh-${id}`, expires_in: pengo.expiresIn, scope: pengo.scope });
      };
      if (url.pathname === "/api/oauth/register") return send(201, { client_id: "client-1" });
      if (url.pathname === "/api/oauth/authorize") {
        const q = url.searchParams;
        const code = `code-${++n}`;
        pengo.codes.set(code, q.get("code_challenge")!);
        pengo.scope = q.get("scope")!;
        const back = new URL(q.get("redirect_uri")!);
        back.search = new URLSearchParams({ code, state: q.get("state")!, iss: origin }).toString();
        return res.writeHead(302, { Location: back.href }).end();
      }
      const form = new URLSearchParams(body);
      if (url.pathname === "/api/oauth/token") {
        pengo.log.push(form.get("grant_type")!);
        if (form.get("grant_type") === "refresh_token") return pengo.refresh.delete(form.get("refresh_token")!) ? tokens() : send(400, { error: "invalid_grant" });
        const challenge = createHash("sha256").update(form.get("code_verifier")!).digest("base64url");
        return pengo.codes.get(form.get("code")!) === challenge ? tokens() : send(400, { error: "invalid_grant", error_description: "Wrong verifier." });
      }
      if (url.pathname === "/api/oauth/revoke") {
        pengo.log.push("revoke");
        return send(200, {});
      }
      const bearer = req.headers.authorization?.replace("Bearer ", "") ?? "";
      if (!pengo.access.has(bearer) && bearer !== "pgk_live_test") return send(401, {});
      const { method, params } = JSON.parse(body) as { method: string; params: { name: string; arguments: Record<string, unknown> } };
      if (method === "tools/list") {
        return send(200, { result: { tools: Object.keys(TOOLS).map((name) => ({ name, title: name, inputSchema: { required: name === "verify_install" ? ["site_id"] : [] } })) } });
      }
      pengo.log.push(params.name);
      try {
        send(200, { result: { content: [{ type: "text", text: JSON.stringify(TOOLS[params.name]!(params.arguments)) }] } });
      } catch (err) {
        send(200, { result: { isError: true, content: [{ type: "text", text: (err as Error).message }] } });
      }
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 60_000);

afterAll(async () => {
  await pengoCommand("logout");
  server.close();
  rmSync(temp, { recursive: true, force: true });
});

beforeEach(() => {
  Object.assign(pengo, { sites: [], shows: false, expiresIn: 3600, log: [] });
  const id = ++n;
  project = join(temp, `site-${id}`);
  config = join(temp, `config-${id}`);
  mkdirSync(project);
  writeFileSync(join(project, "index.html"), "<html>\n  <body>\n    <h1>Hi</h1>\n  </body>\n</html>\n");
});

function pengoCommand(...args: string[]): Promise<{ code: number; out: string; err: string; json: Record<string, never> }> {
  return run(args, {});
}
function run(args: string[], env: Record<string, string>): Promise<{ code: number; out: string; err: string; json: Record<string, never> }> {
  return new Promise((done) => {
    execFile(
      process.execPath,
      [join(temp, "dist/index.js"), ...args],
      { cwd: project, env: { ...process.env, PENGO_URL: origin, PENGO_CONFIG_DIR: config, PENGO_API_KEY: "", BROWSER: "none", ...env } },
      (err, out, stderr) => done({ code: typeof err?.code === "number" ? err.code : 0, out, err: stderr, json: args.includes("--json") ? JSON.parse(out) : {} })
    );
  });
}
const page = () => readFileSync(join(project, "index.html"), "utf8");
const count = (what: string) => pengo.log.filter((l) => l === what).length;

const SETUP = ["setup", "--site", "harbour-coffee.example", "--json", "--wait"];
async function signedIn() {
  const first = (await pengoCommand(...SETUP, "0")).json as unknown as { error: { open: string } };
  expect(await (await fetch(first.error.open)).text()).toContain("Pengo is connected");
}

// Each step starts the command as its own process, which a busy computer does slowly.
describe("the command", { timeout: 60_000 }, () => {
  it("signs in with a link, then carries on where it stopped", async () => {
    const first = await pengoCommand(...SETUP, "0");
    expect(first.code).toBe(3);
    const { open } = (first.json as unknown as { error: { open: string } }).error;
    expect(open).toContain(`${origin}/api/oauth/authorize?`);
    expect(open).not.toMatch(/conversations|contacts/);
    // Asked again before it is approved: the same link, not another one.
    expect((await pengoCommand(...SETUP, "0")).json).toMatchObject({ error: { open } });
    const plain = await pengoCommand("check", "--wait", "0");
    expect((plain.out + plain.err).split(open), "the link is there once").toHaveLength(2);

    expect(await (await fetch(open)).text()).toContain("Pengo is connected");
    const done = await pengoCommand(...SETUP, "0");
    expect(done.code, done.out + done.err).toBe(0);
    expect(done.json).toMatchObject({ site: { id: ID, name: "Harbour Coffee" }, install: { status: "added", files: [{ path: "index.html" }] }, plan: { chat_shows_on_website: false } });
    expect(JSON.stringify(done.json)).toContain("npx pengochat plan start growth");
    expect(page()).toContain(`    ${TAG}\n  </body>`);
    if (process.platform !== "win32") expect(statSync(join(config, "credentials.json")).mode & 0o777).toBe(0o600);

    // Once more changes nothing.
    const before = page();
    expect((await pengoCommand(...SETUP, "0")).json).toMatchObject({ install: { status: "already_there" } });
    expect(page()).toBe(before);
    expect(pengo.sites).toHaveLength(1);
  });

  it("takes the approval while it waits, and the address pasted from another computer", async () => {
    const waiting = pengoCommand(...SETUP, "20");
    const pending = join(config, "pending.json");
    while (!existsSync(pending)) await new Promise((r) => setTimeout(r, 50));
    const { link } = JSON.parse(readFileSync(pending, "utf8")) as { link: string };
    const back = (await fetch(link, { redirect: "manual" })).headers.get("location")!;
    expect((await pengoCommand("login", "--paste", back.replace(/state=[^&]+/, "state=somebody-else"), "--wait", "0")).code).toBe(1);
    expect((await pengoCommand("login", "--paste", back)).out).toContain("igned in");
    expect((await waiting).code).toBe(0);
  });

  it("looks before it changes, and never over another website's code", async () => {
    await signedIn();
    const before = page();
    const look = () => pengoCommand("setup", "--site", "harbour-coffee.example", "--dry-run");
    // A new website: nothing goes into Pengo just to look.
    const first = await look();
    expect(first.out).toContain("Would add Harbour Coffee (https://harbour-coffee.example) to Pengo.");
    expect(first.out).toContain("would go into index.html.");
    expect(first.out).toContain("Nothing was changed.");
    expect(pengo.sites).toHaveLength(0);
    pengo.sites = [{ id: ID, name: "Harbour Coffee", url: "https://harbour-coffee.example" }];
    expect((await look()).out).toContain(`+     ${TAG}`);
    expect(page()).toBe(before);
    const theirs = before.replace("</h1>", `</h1>${TAG.replace(ID, ID.replace("052b", "ffff"))}`);
    writeFileSync(join(project, "index.html"), theirs);
    const refused = await pengoCommand(...SETUP, "0");
    expect(refused.code).toBe(1);
    expect(refused.out).toContain("--replace");
    expect(page()).toBe(theirs);
    expect((await pengoCommand(...SETUP, "0", "--replace")).code).toBe(0);
    expect(page()).toContain(ID);
    expect(page()).not.toContain("ffff");
  });

  it("leaves every other character as it was, whatever encoding the file is saved in", async () => {
    await signedIn();
    // The same kind of page as Windows-1252, then as UTF-8 with a byte order mark.
    const old = Buffer.from("<html>\n  <body>\n    <h1>Caf\xe9 \x96 na\xefve</h1>\n  </body>\n</html>\n", "latin1");
    const utf8 = Buffer.from("\ufeff<html>\n  <body>\n    <h1>Caf\u00e9 \u65e5\u672c</h1>\n  </body>\n</html>\n", "utf8");
    for (const file of [old, utf8]) {
      writeFileSync(join(project, "index.html"), file);
      expect((await pengoCommand(...SETUP, "0")).json).toMatchObject({ install: { status: "added" } });
      const added = readFileSync(join(project, "index.html")).toString("latin1");
      expect(added).toContain(TAG);
      expect(added.replace(`    ${TAG}\n`, "")).toBe(file.toString("latin1"));
      writeFileSync(join(project, "index.html"), added.replace(ID, ID.replace("052b", "ffff")), "latin1");
      expect((await pengoCommand(...SETUP, "0", "--replace")).code).toBe(0);
      expect(readFileSync(join(project, "index.html")).toString("latin1")).toBe(added);
    }
  });

  it("prints the steps when there is no file to change", async () => {
    await signedIn();
    rmSync(join(project, "index.html"));
    const done = await pengoCommand(...SETUP, "0");
    expect(done.code).toBe(0);
    expect(done.json).toMatchObject({ install: { status: "by_hand", by_hand: { platform: "webflow", steps: ["Paste the code", "Publish"], code: TAG } } });
  });

  it("renews the sign-in once, also when several commands run together", async () => {
    pengo.expiresIn = 1;
    await signedIn();
    pengo.expiresIn = 3600;
    await pengoCommand(...SETUP, "0");
    expect(count("refresh_token")).toBe(1);
    // Pengo ended the access early: one of them renews it and the others use that.
    pengo.access.clear();
    const all = await Promise.all(["check", "check", "plan"].map((c) => pengoCommand(c, "--json")));
    expect(all.map((r) => r.err).join("")).toBe("");
    expect(count("refresh_token")).toBe(2);
  });

  it("says plainly when the sign-in has ended, and ends it on request", async () => {
    await signedIn();
    pengo.access.clear();
    pengo.refresh.clear();
    const gone = await pengoCommand("check");
    expect(gone.code).toBe(3);
    expect(gone.err).toContain("npx pengochat login");
    await signedIn();
    expect((await pengoCommand("logout")).out).toContain("Signed out");
    expect(count("revoke")).toBe(1);
    expect((await pengoCommand("logout")).out).toContain("Not signed in");
  });

  it("check: 0 when visitors see the chat, 1 when they don't yet", async () => {
    pengo.sites = [{ id: ID, name: "Harbour Coffee", url: "https://harbour-coffee.example" }];
    const key = { PENGO_API_KEY: "pgk_live_test" };
    expect(await run(["check", "--json"], key)).toMatchObject({ code: 1, json: { live: false } });
    pengo.shows = true;
    expect(await run(["check", "--json"], key)).toMatchObject({ code: 0, json: { live: true } });
    expect(existsSync(join(config, "credentials.json"))).toBe(false);
  });

  it("passes on Pengo's own words when it says no, and catches a typing mistake before that", async () => {
    pengo.sites = [{ id: ID, name: "Harbour Coffee", url: "https://harbour-coffee.example" }];
    const key = { PENGO_API_KEY: "pgk_live_test" };
    expect(await run(["test", "Do you ship?"], key)).toMatchObject({ code: 1, err: "You've used the free test questions.\n" });
    const asked = (await run(["test", "Where do you deliver?", "Do you repair tents?"], key)).out;
    expect(asked.split("Pengo knows nothing yet about:")[1]).toMatch(/^\n {2}- Do you repair tents\?\n/);
    expect(asked).toContain("3 free test questions left");
    expect(await run(["call", "search_knowledge", "query=returns"], key)).toMatchObject({
      code: 2,
      err: "search_knowledge was called with the wrong input. Invalid input: expected string, received undefined at question\nSee what it takes: npx pengochat tools search_knowledge\n",
    });
    expect((await run(["report"], key)).err).toBe("This part of Pengo starts with the free trial. Nothing was done. See the plans with: npx pengochat plan\n");
    expect((await run(["check", "--site", "other.example"], key)).err).toContain(`--site ${ID}`);
    expect((await run(["setpu"], key)).code).toBe(2);
    expect((await run(["call", "get_plan", "{nope"], key)).code).toBe(2);
    // The only website there is goes in by itself.
    expect(JSON.parse((await run(["call", "verify_install"], key)).out)).toMatchObject({ site_id: ID });
  });
});
