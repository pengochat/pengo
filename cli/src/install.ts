/** Adds Pengo's code to the project in this folder, or says exactly what to do when it can't be done from files. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { addedLines, addSnippet, nuxtPlugin, VARIANT, type Place } from "./edit.js";
import { CliError, usage } from "./errors.js";
import { askYes, bold, clean, dim, green, isInteractive, list, say } from "./out.js";
import { callTool } from "./pengo.js";
import { folderName, MAX_FILES, namedTarget, openFolder, readProject, sitesInside, type Project, type Target } from "./project.js";
import type { NewSite, Site } from "./sites.js";

export interface InstallOptions {
  dir: string;
  files: string[];
  platform?: string;
  dryRun: boolean;
  yes: boolean;
  replace: boolean;
}

/** What get_install_instructions answers. */
interface Guide {
  platform: { id: string; label: string };
  placement: string;
  steps: string[];
  tip: string | null;
  no_code?: boolean;
  snippet?: { language: string; filename: string | null; code: string };
  content_security_policy?: string;
}

export interface InstallResult {
  status: "added" | "already_there" | "would_add" | "not_added" | "by_hand";
  /** No added_lines for a website that isn't in Pengo yet: its code comes with it. */
  files: { path: string; added_lines?: number }[];
  /** For a person or an agent to do, when there was no clear file. */
  by_hand?: { platform: string; where: string; steps: string[]; tip: string | null; code: string | null };
  content_security_policy?: { found_in: string[]; add: string };
}

/** The project to work on: this folder, or the one website inside this repository. */
export function findProject(o: InstallOptions): Project {
  const dir = openFolder(o.dir);
  const project = readProject(dir);
  if (o.files.length || project.targets.length || project.create || o.platform) return project;
  const inside = sitesInside(dir);
  if (inside.length === 1) return inside[0]!;
  if (inside.length > 1) throw usage(`This repository has several websites. Say which folder:\n${inside.map((p) => `  --dir ${p.dir} (${p.label})`).join("\n")}`);
  return project;
}

const guideFor = (site: Site, platform?: string | null, variant?: string) =>
  callTool<Guide>("get_install_instructions", { site_id: site.id, ...(platform ? { platform } : {}), ...(variant ? { variant } : {}) });

/**
 * A file as its bytes, one character each ("latin1" to Node). The code Pengo adds is found and put in by plain ASCII, so
 * everything else in the file goes back exactly as it was, whatever encoding it is saved in.
 */
const readBytes = (project: Project, path: string) => readFileSync(join(project.dir, path), "latin1");
const toBytes = (text: string) => Buffer.from(text, "utf8").toString("latin1");
const fromBytes = (bytes: string) => Buffer.from(bytes, "latin1").toString("utf8");

function byHand(guide: Guide): InstallResult {
  say(`${bold(`Adding it to ${clean(guide.platform.label)}`)}: ${clean(guide.placement)}`);
  guide.steps.forEach((step, i) => say(`  ${i + 1}. ${clean(step)}`));
  if (guide.tip) say(`  ${dim(clean(guide.tip))}`);
  if (guide.snippet) say(`\n${clean(guide.snippet.code)}\n`);
  return {
    status: "by_hand",
    files: [],
    by_hand: { platform: guide.platform.id, where: guide.placement, steps: guide.steps, tip: guide.tip, code: guide.snippet?.code ?? null },
  };
}

function policyNote(project: Project, guide: Guide): InstallResult["content_security_policy"] {
  if (!project.csp.length || !guide.content_security_policy) return undefined;
  say(`\n${bold("Content-Security-Policy")}: this project sets one in ${project.csp.slice(0, 3).join(", ")}. Add these to it, or the chat is blocked:`);
  say(clean(guide.content_security_policy));
  return { found_in: project.csp, add: guide.content_security_policy };
}

/** The files the code goes into, or the one to make. */
function chosen(project: Project, o: InstallOptions): { targets: Target[]; create: string | null } {
  const targets = o.files.length ? o.files.map((f) => namedTarget(project.dir, f, project)) : o.platform ? [] : project.targets;
  if (targets.length > MAX_FILES) {
    throw usage(`${targets.length} files here have a page of their own. Name the shared one with --file, for example: --file ${targets[0]!.path}`);
  }
  return { targets, create: o.files.length || o.platform ? null : (project.create ?? null) };
}

const otherSite = (path: string, id: string, name: string) =>
  new CliError(`${path} already has Pengo's code for another website (${id}). To make it ${clean(name)}'s, run this again with --replace.`);

/** A dry run for a website that isn't in Pengo yet: where its code would go. Nothing is added to Pengo to find out. */
export function wouldInstall(project: Project, site: NewSite, o: InstallOptions): InstallResult {
  say(`Would add ${bold(clean(site.name))} (${site.url}) to Pengo.`);
  const there = project.existing.find((e) => e.ids.length);
  if (there && !o.replace) throw otherSite(there.path, there.ids[0]!, site.name);
  const { targets, create } = chosen(project, o);
  const files = project.existing.length ? [...new Set(project.existing.map((e) => e.path))] : create ? [create] : targets.map((t) => t.path);
  if (!files.length) {
    say("There is no clear file here to put the chat's code in. Pengo gives the steps once the website is added, or name the file every page shares with --file.");
    return { status: "by_hand", files: [] };
  }
  say(`${project.label ?? "Website"} in ${folderName(project.dir)}. The chat's code would go into ${files.length === 1 ? files[0]! : `${files.length} files:`}${files.length === 1 ? "." : ""}`);
  if (files.length > 1) list(files);
  return { status: "would_add", files: files.map((path) => ({ path })) };
}

export async function install(project: Project, site: Site, o: InstallOptions): Promise<InstallResult> {
  const others = project.existing.flatMap((e) => e.ids.filter((id) => id !== site.id).map((id) => ({ path: e.path, id })));
  if (others.length && !o.replace) throw otherSite(others[0]!.path, others[0]!.id, site.name);
  if (project.existing.length) {
    const files = [...new Set(project.existing.map((e) => e.path))];
    for (const path of others.length && !o.dryRun ? files : []) {
      const bytes = others.reduce((b, other) => b.replaceAll(new RegExp(other.id, "gi"), site.id), readBytes(project, path));
      writeFileSync(join(project.dir, path), bytes, "latin1");
    }
    say(others.length ? `${o.dryRun ? "Would change" : "Changed"} the website ID in ${files.join(", ")}.` : `The chat's code is already in ${files.join(", ")}.`);
    const guide = project.csp.length ? await guideFor(site, "html") : null;
    return {
      status: others.length ? (o.dryRun ? "would_add" : "added") : "already_there",
      files: files.map((path) => ({ path, added_lines: 0 })),
      content_security_policy: guide ? policyNote(project, guide) : undefined,
    };
  }

  const { targets, create } = chosen(project, o);
  // No file to change: Pengo's own steps, for the platform it sees on the live site.
  if (!targets.length && !create) return byHand(await guideFor(site, o.platform ?? project.platform));

  // One answer per form of the code: Pengo writes it, this only puts it in place.
  const guides = new Map<string, Guide>();
  const guideOf = async (place: Place) => {
    const variant = VARIANT[place];
    if (!guides.has(variant)) guides.set(variant, await guideFor(site, project.platform, variant));
    return guides.get(variant)!;
  };

  const edits: { path: string; bytes: string; lines: string[] }[] = [];
  let guide: Guide;
  if (create) {
    guide = await guideFor(site, "vue", "vue");
    const text = guide.snippet ? nuxtPlugin(guide.snippet.code) : null;
    if (!text) return byHand(guide);
    edits.push({ path: create, bytes: toBytes(text), lines: text.trimEnd().split("\n") });
  } else {
    guide = await guideOf(targets[0]!.place);
    // A store that Pengo's Shopify app connects gets the app's steps: nothing is pasted into its theme.
    if (guide.no_code || !guide.snippet) return byHand(guide);
    for (const target of targets) {
      const source = readBytes(project, target.path);
      const bytes = addSnippet(source, target.place, toBytes((await guideOf(target.place)).snippet!.code));
      if (bytes === null) {
        if (o.files.length) throw usage(`There is no clear spot in ${target.path}. It needs a closing </body> tag, outside any PHP code.`);
        continue;
      }
      edits.push({ path: target.path, bytes, lines: addedLines(source, bytes).map(fromBytes) });
    }
    if (!edits.length) return byHand(guide);
  }

  const result = (status: InstallResult["status"]): InstallResult => ({ status, files: edits.map((e) => ({ path: e.path, added_lines: e.lines.length })) });
  const interactive = isInteractive() && !o.yes;
  if (o.dryRun || interactive) {
    say(`\n${project.label ?? "Website"} in ${folderName(project.dir)}. ${o.dryRun ? "This would go" : "This goes"} into ${edits.length === 1 ? edits[0]!.path : `${edits.length} files`}:`);
    if (edits.length > 1) list(edits.map((e) => e.path));
    for (const line of edits[0]!.lines) say(green(`  + ${clean(line)}`));
  }
  if (o.dryRun) return { ...result("would_add"), content_security_policy: policyNote(project, guide) };
  if (interactive && !(await askYes("Add it?"))) return result("not_added");

  for (const e of edits) {
    const full = join(project.dir, e.path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, e.bytes, "latin1");
  }
  say(edits.length === 1 ? `Added the chat to ${edits[0]!.path}.` : `Added the chat to ${edits.length} files:`);
  if (edits.length > 1) list(edits.map((e) => e.path));
  return { ...result("added"), content_security_policy: policyNote(project, guide) };
}
