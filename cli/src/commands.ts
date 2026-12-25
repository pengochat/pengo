/** What each command does. Every fact and every change goes through Pengo's own tools (./pengo.ts). */
import { readFileSync } from "node:fs";
import { CliError, usage } from "./errors.js";
import { findProject, install, wouldInstall, type InstallOptions, type InstallResult } from "./install.js";
import { answer, askText, askYes, bold, clean, dim, green, isInteractive, isJson, list, openBrowser, say } from "./out.js";
import { apiKey, callTool, listTools } from "./pengo.js";
import { INBOX_SCOPES, pasteReturn, SETUP_SCOPES, signIn, signOut } from "./signin.js";
import { addSite, pickSite, siteToInstall, type NewSite, type Site } from "./sites.js";

export interface Flags {
  site?: string;
  name?: string;
  dir: string;
  file: string[];
  platform?: string;
  days?: string;
  wait?: string;
  paste?: string;
  yes: boolean;
  "dry-run": boolean;
  replace: boolean;
  yearly: boolean;
  inbox: boolean;
  "no-browser": boolean;
}

// ─── Signing in ───────────────────────────────────────────────────────────────

/** Long enough to approve, short enough to answer before a coding agent gives up on the command. */
const AGENT_WAIT_S = 100;
const PERSON_WAIT_S = 30 * 60;

async function ready(f: Flags, must?: string[]): Promise<boolean> {
  const interactive = isInteractive();
  const wait = f.wait === undefined ? (interactive ? PERSON_WAIT_S : AGENT_WAIT_S) : Number(f.wait);
  if (!Number.isFinite(wait) || wait < 0) throw usage("--wait takes a number of seconds.");
  let asked = false;
  await signIn({
    scopes: must ? [...SETUP_SCOPES, ...INBOX_SCOPES] : SETUP_SCOPES,
    must,
    waitMs: wait * 1000,
    interactive,
    onLink: (link) => {
      asked = true;
      const opened = !f["no-browser"] && openBrowser(link);
      say(opened ? "Your browser is open on Pengo. Sign in or make an account there, and allow this command." : "Open this page, sign in or make an account, and allow this command:");
      say(opened ? dim(`If it isn't, open: ${link}`) : link);
      if (interactive && !opened) say(dim("Is the browser on another computer? Paste the address it ends on here."));
    },
  });
  if (asked) say(green("Signed in to Pengo."));
  return asked;
}

export async function login(f: Flags): Promise<void> {
  if (apiKey()) throw usage("PENGO_API_KEY is set, so this command uses that key. Unset it to sign in with the browser.");
  if (f.paste) await pasteReturn(f.paste);
  const asked = await ready(f, f.inbox ? ["conversations:read"] : undefined);
  answer({ signed_in: true }, () => (asked ? undefined : say("Already signed in to Pengo. To use another account, run: npx pengochat logout")));
}

export async function logout(): Promise<void> {
  const was = await signOut();
  answer({ signed_in: false }, () => say(was ? "Signed out. This command can't reach your Pengo any more." : "Not signed in."));
}

// ─── Setting up ───────────────────────────────────────────────────────────────

interface PlanAnswer {
  plan: string | null;
  state: string;
  chat_shows_on_website?: boolean;
  free_trial: { available: boolean; plan?: string; days?: number };
  ai_credits: { left: number | null; a_month: number; renews_on: string | null } | null;
  plans: { plan: string; name: string; for: string; price: { monthly: string; yearly: string }; seats_included: number; websites_included: number; ai_credits_a_month: number }[];
  ai_credit_packs: { credits: string; price: string; lasts_days: number }[];
}

const installOptions = (f: Flags): InstallOptions => ({ dir: f.dir, files: f.file, platform: f.platform, dryRun: f["dry-run"], yes: f.yes, replace: f.replace });

async function addToProject(f: Flags, mayAdd: boolean): Promise<{ site: Site | NewSite; result: InstallResult }> {
  const o = installOptions(f);
  const project = findProject(o);
  const picked = await siteToInstall({ wanted: f.site, name: f.name, installed: project.existing.flatMap((e) => e.ids), mayAdd });
  if (picked.isNew && o.dryRun) return { site: picked.site, result: wouldInstall(project, picked.site, o) };
  const site = picked.isNew ? await addSite(picked.site) : picked.site;
  if (!picked.isNew) say(`Website: ${bold(clean(site.name))}${site.url ? ` (${site.url})` : ""}`);
  return { site, result: await install(project, site, o) };
}

const onSite = (site: { url: string | null }) => (site.url ? `open ${site.url} once` : "open your website once");

export async function installCommand(f: Flags): Promise<void> {
  await ready(f);
  const { site, result } = await addToProject(f, false);
  const next = result.status === "not_added" || result.status === "would_add" ? [] : [`Publish your website and ${onSite(site)}. Then check it: npx pengochat check`];
  answer({ site, install: result, next }, () => next.forEach((n) => say(`\nNext: ${n}`)));
}

/** From nothing to a chat on the website: sign in, the website, the code, and what is left for a person. */
export async function setup(f: Flags): Promise<void> {
  await ready(f);
  const { site, result } = await addToProject(f, true);
  const plan = await callTool<PlanAnswer>("get_plan");
  const shows = plan.chat_shows_on_website !== false;

  const next: string[] = [];
  if (result.status === "not_added") next.push("Add the code when you're ready: npx pengochat install");
  else if (result.status === "would_add" || !("id" in site)) next.push("Run the same command without --dry-run to add it. Nothing was changed.");
  else next.push(`Publish your website and ${onSite(site)}. Then check it: npx pengochat check`);
  const trial = plan.free_trial.available ? plan.plans.find((p) => p.name === plan.free_trial.plan) : undefined;
  if (!shows) {
    next.push(
      trial
        ? `Start the free trial. The chat shows on your website once it starts: ${plan.free_trial.days} days free, then ${trial.price.monthly} unless you cancel. See the plans with npx pengochat plan, or start it with npx pengochat plan start ${trial.plan}`
        : "Choose a plan. The chat shows on your website once it starts: npx pengochat plan"
    );
  }
  if ("id" in site) next.push(`See what Pengo would tell a customer: npx pengochat test "Do you ship to Canada?"`);

  answer({ site, install: result, plan: { state: plan.state, chat_shows_on_website: shows, free_trial: plan.free_trial }, next }, () => {
    say(`\n${bold("Next")}`);
    next.forEach((n, i) => say(`  ${i + 1}. ${clean(n)}`));
  });
  if (trial && !shows && isInteractive() && !f["dry-run"]) {
    say();
    if (await askYes(`Open the page that starts your free trial of ${trial.name}? It shows the price before you decide.`)) await buy({ buy: "plan", plan: trial.plan, billing: f.yearly ? "yearly" : "monthly" }, f);
  }
}

// ─── Checking ─────────────────────────────────────────────────────────────────

interface VerifyAnswer {
  live: boolean;
  last_seen_at: string | null;
  live_on: string | null;
  test_hosts: string[];
  problems: { code: string; severity: string; title: string; detail: string }[];
  dashboard: string;
}

export async function check(f: Flags): Promise<void> {
  await ready(f);
  const site = await pickSite(f.site);
  const [install, status, plan] = await Promise.all([
    callTool<VerifyAnswer>("verify_install", { site_id: site.id }),
    callTool<{ websites: { site_id: string; intelligence: string }[] }>("get_setup_status", { site_id: site.id }),
    callTool<PlanAnswer>("get_plan"),
  ]);
  const shows = plan.chat_shows_on_website !== false;
  const intelligence = status.websites.find((w) => w.site_id === site.id)?.intelligence ?? null;
  if (!install.live || !shows) process.exitCode = 1;
  answer({ site, live: install.live && shows, install, intelligence, plan: { state: plan.state, chat_shows_on_website: shows } }, () => {
    say(`${bold(clean(site.name))}${site.url ? ` (${site.url})` : ""}`);
    say(install.live ? green(`The chat's code is live on ${install.live_on}.`) : "The chat's code isn't live yet.");
    if (install.test_hosts.length) say(`It loaded while testing on ${install.test_hosts.join(", ")}.`);
    // What Pengo couldn't look at from outside matters only while nobody has seen the chat load.
    for (const p of install.problems.filter((x) => !install.live || x.severity !== "info")) say(`  - ${bold(clean(p.title))}. ${clean(p.detail)}`);
    if (!shows) say(`Visitors don't see the chat yet: ${clean(plan.state)}. See the plans: npx pengochat plan`);
    else if (intelligence) say(`Pengo Intelligence: ${clean(intelligence)}`);
  });
}

interface AskAnswer {
  reply: string;
  outcome: string;
  confidence: number;
  sources: { title: string; url: string | null }[];
  free_previews_left?: number;
}

export async function test(questions: string[], f: Flags): Promise<void> {
  await ready(f);
  const site = await pickSite(f.site);
  if (!questions.length) {
    if (!isInteractive()) throw usage('Ask something a customer would, in quotes: npx pengochat test "Do you ship to Canada?" "How do returns work?"');
    questions = [await askText("Ask what a customer would:")].filter(Boolean);
  }
  const answers: ({ question: string } & AskAnswer)[] = [];
  for (const question of questions) {
    const a = await callTool<AskAnswer>("ask_pengo", { site_id: site.id, question });
    answers.push({ question, ...a });
    if (isJson()) continue;
    say(`\n${bold(clean(question))}\n${clean(a.reply)}`);
    if (a.outcome === "hands_to_team") say(dim("Pengo would pass this one to your team."));
    const from = [...new Set(a.sources.map((s) => s.url ?? s.title))].slice(0, 3);
    if (from.length) say(dim(`From: ${from.map(clean).join(", ")}`));
  }
  const left = answers.at(-1)?.free_previews_left;
  const uncovered = answers.filter((a) => !a.sources.length).map((a) => a.question);
  answer({ site, answers, nothing_known_about: uncovered }, () => {
    if (uncovered.length) {
      say(`\nPengo knows nothing yet about:`);
      list(uncovered);
      say(`Teach it one fact at a time: npx pengochat call teach_pengo '{"title": "…", "content": "…"}'`);
    }
    if (left !== undefined) say(dim(`\n${left} free test questions left before the trial.`));
  });
}

interface ReportAnswer {
  days: number;
  conversations: number;
  answered_by_intelligence: number;
  typical_first_reply_seconds: number | null;
  average_rating: number | null;
  ratings: number;
  days_before: { conversations: number; answered_by_intelligence: number };
  waiting_for_a_person_now: number;
  questions_pengo_could_not_answer: { open: number; most_asked: { question: string; times_asked: number }[] };
  full_report: string;
}

const duration = (seconds: number) => (seconds < 90 ? `${Math.round(seconds)} seconds` : seconds < 5400 ? `${Math.round(seconds / 60)} minutes` : `${Math.round(seconds / 3600)} hours`);

export async function report(f: Flags): Promise<void> {
  const days = f.days === undefined ? 7 : Number(f.days);
  if (!Number.isInteger(days) || days < 1 || days > 90) throw usage("--days takes a number from 1 to 90.");
  await ready(f);
  const site = await pickSite(f.site);
  const r = await callTool<ReportAnswer>("get_report", { site_id: site.id, days });
  answer({ site, ...r }, () => {
    const unanswered = r.questions_pengo_could_not_answer;
    say(`${bold(clean(site.name))}, last ${days === 1 ? "day" : `${days} days`}`);
    list([
      `Conversations: ${r.conversations} (${r.days_before.conversations} in the time before)`,
      `Answered by Pengo Intelligence: ${r.answered_by_intelligence} (${r.days_before.answered_by_intelligence} before)`,
      ...(r.typical_first_reply_seconds === null ? [] : [`Typical first reply from the team: ${duration(r.typical_first_reply_seconds)}`]),
      ...(r.average_rating === null ? [] : [`Rating: ${r.average_rating.toFixed(1)} from ${r.ratings} ${r.ratings === 1 ? "customer" : "customers"}`]),
      `Waiting for a person now: ${r.waiting_for_a_person_now}`,
      `Questions Pengo couldn't answer: ${unanswered.open}`,
    ]);
    if (unanswered.most_asked.length) {
      say("Asked most:");
      list(unanswered.most_asked.map((q) => `${q.question}${q.times_asked > 1 ? ` (${q.times_asked} times)` : ""}`));
    }
    say(dim(r.full_report));
  });
}

interface InboxAnswer {
  waiting: number;
  conversations: { conversation_id: string; website: string | null; visitor: string | null; waiting_minutes: number | null; why: string; last_message: string | null; open_in_pengo: string }[];
}

export async function inbox(f: Flags): Promise<void> {
  await ready(f, ["conversations:read"]);
  const site = f.site ? await pickSite(f.site) : null;
  const r = await callTool<InboxAnswer>("needs_you_summary", site ? { site_id: site.id } : {});
  answer(r, () => {
    if (!r.waiting) return say("Nobody is waiting for a person.");
    say(bold(`${r.waiting} ${r.waiting === 1 ? "conversation needs" : "conversations need"} a person`));
    for (const c of r.conversations) {
      say(`\n${clean(c.visitor ?? "A visitor")}${c.website ? ` on ${clean(c.website)}` : ""}${c.waiting_minutes === null ? "" : `, ${duration(c.waiting_minutes * 60)}`}: ${clean(c.why)}`);
      if (c.last_message) say(`  “${clean(c.last_message)}”`);
      say(dim(`  ${c.open_in_pengo}`));
    }
  });
}

// ─── Plans ────────────────────────────────────────────────────────────────────

type Purchase = { buy: "plan"; plan: string; billing: "monthly" | "yearly" } | { buy: "ai_credits"; credits: string };

/** Makes the page where the owner sees the price and pays. This command never pays and never sees a card. */
async function buy(what: Purchase, f: Flags): Promise<void> {
  const p = await callTool<{ approval_id: string; what: string; cost: string[]; pay_link: string }>("prepare_purchase", what);
  const opened = isInteractive() && !f["no-browser"] && openBrowser(p.pay_link);
  answer(p, () => {
    say(bold(clean(p.what.replace(/^./, (c) => c.toUpperCase()))));
    list(p.cost);
    say(opened ? `Nothing is bought yet. Your browser is open on the page where you decide.` : "Nothing is bought yet. The owner decides on this page:");
    say(p.pay_link);
  });
}

export async function plan(args: string[], f: Flags): Promise<void> {
  const [action, choice, ...rest] = args;
  if (rest.length || (action && action !== "start" && action !== "credits") || (action && !choice)) {
    throw usage("It is one of these:\n  npx pengochat plan\n  npx pengochat plan start <plan> [--yearly]\n  npx pengochat plan credits <how many>");
  }
  await ready(f);
  if (action === "start") return buy({ buy: "plan", plan: choice!.toLowerCase(), billing: f.yearly ? "yearly" : "monthly" }, f);
  if (action === "credits") return buy({ buy: "ai_credits", credits: choice!.replace(/[,_]/g, "") }, f);
  const p = await callTool<PlanAnswer>("get_plan");
  answer(p, () => {
    say(`Now: ${clean(p.state)}`);
    if (p.ai_credits) say(`AI credits left: ${p.ai_credits.left ?? 0} of ${p.ai_credits.a_month} a month`);
    if (p.free_trial.available) say(green(`Free trial: ${p.free_trial.days} days of ${p.free_trial.plan}`));
    for (const x of p.plans) {
      say(`\n${bold(x.name)}: ${x.price.monthly}, or ${x.price.yearly}`);
      say(`  ${clean(x.for)}`);
      say(`  ${x.seats_included} ${x.seats_included === 1 ? "seat" : "seats"}, ${x.websites_included} ${x.websites_included === 1 ? "website" : "websites"}, ${x.ai_credits_a_month.toLocaleString("en-US")} AI credits a month`);
      say(dim(`  npx pengochat plan start ${x.plan}`));
    }
  });
}

// ─── Every other tool ─────────────────────────────────────────────────────────

export async function tools(name: string | undefined, f: Flags): Promise<void> {
  await ready(f);
  const all = await listTools();
  if (name) {
    const tool = all.find((t) => t.name === name);
    if (!tool) throw usage(`There is no tool called ${name}. See them all with: npx pengochat tools`);
    return answer(tool, () => {
      say(`${bold(tool.name)}\n${clean(tool.description ?? "")}\n`);
      say(JSON.stringify(tool.inputSchema ?? {}, null, 2));
    });
  }
  answer(all, () => {
    const wide = Math.max(...all.map((t) => t.name.length));
    for (const t of all) say(`${t.name.padEnd(wide)}  ${clean(t.title ?? "")}`);
    say(dim("\nWhat one takes: npx pengochat tools <name>. Run it: npx pengochat call <name> '{\"…\": …}'"));
  });
}

export async function call(name: string | undefined, input: string[], f: Flags): Promise<void> {
  if (!name) throw usage("Say which tool: npx pengochat call get_settings. See them all with: npx pengochat tools");
  const args = readArgs(input);
  await ready(f, /^(list_conversations|get_conversation|list_messages|send_message|add_note|update_conversation|needs_you_summary|find_contacts|get_contact)$/.test(name) ? ["conversations:read"] : undefined);
  if (args.site_id === undefined) {
    const tool = f.site ? null : (await listTools()).find((t) => t.name === name);
    if (f.site || tool?.inputSchema?.required?.includes("site_id")) args.site_id = (await pickSite(f.site)).id;
  }
  const result = await callTool(name, args);
  process.stdout.write(`${typeof result === "string" ? clean(result) : JSON.stringify(result, null, 2)}\n`);
}

/** '{"days": 30}', days=30, or - to read JSON from stdin. */
export function readArgs(input: string[]): Record<string, unknown> {
  const parse = (raw: string, where: string) => {
    try {
      const value = JSON.parse(raw) as unknown;
      if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
    } catch {
      // Said below.
    }
    throw usage(`${where} isn't a JSON object like {"days": 30}.`);
  };
  if (input[0] === "-") return parse(readFileSync(0, "utf8"), "What came in on stdin");
  if (input[0]?.trimStart().startsWith("{")) return parse(input.join(" "), "The input");
  return Object.fromEntries(
    input.map((pair) => {
      const at = pair.indexOf("=");
      if (at < 1) throw usage(`${pair} should look like name=value.`);
      const raw = pair.slice(at + 1);
      try {
        return [pair.slice(0, at), JSON.parse(raw) as unknown];
      } catch {
        return [pair.slice(0, at), raw];
      }
    })
  );
}

export const notFound = (command: string) => new CliError(`There is no command called ${command}. See them all with: npx pengochat --help`, 2);
