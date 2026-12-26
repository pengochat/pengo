/**
 * Looks at the folder the command runs in: which kind of site it is, and the file every page shares. Reads only.
 * Pengo's own steps (get_install_instructions) are the answer whenever there is no clear file.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, join, parse, relative, resolve, sep } from "node:path";
import { pengoIds, type Place } from "./edit.js";
import { usage } from "./errors.js";

export interface Target {
  /** From the project's folder, with forward slashes. */
  path: string;
  place: Place;
}

export interface Project {
  dir: string;
  /** "Next.js", "Astro", …; null when nothing here looks like a website. */
  label: string | null;
  /** Pengo's platform id, when the folder settles it. */
  platform: string | null;
  /** The files that get the code. */
  targets: Target[];
  /** A file to make instead (Nuxt). */
  create: string | null;
  /** Pengo's code that is already here. */
  existing: { path: string; ids: string[] }[];
  /** Files that set a Content-Security-Policy. */
  csp: string[];
}

const SKIP = new Set([
  ...["node_modules", "bower_components", "vendor", "dist", "build", "out", "output", "coverage", "target", "__pycache__", "venv", "env", "tmp", "temp", "logs"],
  // Pages nobody visits.
  ...["test", "tests", "__tests__", "__mocks__", "spec", "e2e", "cypress", "playwright", "fixtures", "stories", "storybook-static"],
  ...["email", "emails", "mail", "mails", "mailers", "mailer", "newsletters"],
]);
const MARKUP = new Set([".html", ".htm", ".php", ".liquid", ".njk", ".nunjucks", ".hbs", ".handlebars", ".mustache", ".ejs", ".eta", ".erb", ".twig", ".jinja", ".jinja2", ".j2", ".cshtml", ".astro"]);
const CODE = new Set([".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".vue", ".svelte", ".mdx"]);
const CONFIG = new Set(["vercel.json", "firebase.json", "staticwebapp.config.json", "netlify.toml", "_headers", "nginx.conf", "Caddyfile", ".htaccess"]);
const MAX_ENTRIES = 20_000;
const MAX_BYTES = 400_000;
export const MAX_FILES = 60;

type File = { path: string; ext: string; text: string };

function* files(root: string, skip: Set<string>): Generator<File> {
  const todo: [dir: string, depth: number][] = [[root, 0]];
  let seen = 0;
  while (todo.length) {
    const [dir, depth] = todo.shift()!;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (++seen > MAX_ENTRIES) return;
      const full = join(dir, e.name);
      if (e.isDirectory()) {
        // A project inside this one has its own shared file (sitesInside).
        if (!e.name.startsWith(".") && !skip.has(e.name) && depth < 9 && !has(full, ".git", "package.json")) todo.push([full, depth + 1]);
        continue;
      }
      const ext = extname(e.name).toLowerCase();
      if (!e.isFile() || !(MARKUP.has(ext) || CODE.has(ext) || CONFIG.has(e.name)) || e.name.endsWith(".min.js")) continue;
      try {
        if (statSync(full).size > MAX_BYTES) continue;
        yield { path: relative(root, full).split(sep).join("/"), ext, text: readFileSync(full, "utf8") };
      } catch {
        continue;
      }
    }
  }
}

/** The packages a project uses. Null: it has no package.json. */
function dependencies(dir: string): Set<string> | null {
  try {
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Record<string, Record<string, string> | undefined>;
    return new Set([...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})]);
  } catch {
    return null;
  }
}

const FRAMEWORKS: [dep: string, label: string][] = [
  ["next", "Next.js"],
  ["nuxt", "Nuxt"],
  ["astro", "Astro"],
  ["@sveltejs/kit", "SvelteKit"],
  ["@angular/core", "Angular"],
  ["@tanstack/react-start", "TanStack Start"],
  ["@remix-run/react", "Remix"],
  ["@react-router/dev", "React Router"],
  ["gatsby", "Gatsby"],
  ["@11ty/eleventy", "Eleventy"],
  ["react", "React"],
  ["vue", "Vue"],
  ["svelte", "Svelte"],
];

const has = (dir: string, ...names: string[]) => names.some((n) => existsSync(join(dir, n)));
const BODY_END = /<\/body\s*>/i;

export function openFolder(folder: string): string {
  const dir = resolve(folder);
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw usage(`There is no folder ${folder}`);
  return dir;
}

export function readProject(dir: string): Project {
  const nothing: Project = { dir, label: null, platform: null, targets: [], create: null, existing: [], csp: [] };
  // A home folder or a whole disk is never a website.
  if (dir === homedir() || dir === parse(dir).root) return nothing;

  const deps = dependencies(dir);
  const framework = FRAMEWORKS.find(([dep]) => deps?.has(dep)) ?? null;
  const hugo = has(dir, "hugo.toml", "hugo.yaml", "hugo.json") || (has(dir, "config.toml") && has(dir, "layouts", "themes"));
  const jekyll = has(dir, "_config.yml") && has(dir, "_layouts", "_posts", "_includes");
  const shopify = has(dir, "layout/theme.liquid");
  const wordpress = has(dir, "style.css") && has(dir, "functions.php");
  // Where these write the finished site: the next build would undo an edit there.
  const skip = new Set(SKIP);
  if (hugo || deps?.has("gatsby") || deps?.has("hexo")) skip.add("public");
  if (jekyll || deps?.has("@11ty/eleventy")) skip.add("_site");

  const targets: Target[] = [];
  const existing: Project["existing"] = [];
  const csp: string[] = [];
  const dep = framework?.[0];
  for (const f of files(dir, skip)) {
    const ids = pengoIds(f.text);
    if (ids.length) existing.push({ path: f.path, ids });
    if (/content-security-policy/i.test(f.text)) csp.push(f.path);
    const place = placeOf(f, dep, shopify, deps !== null);
    if (place) targets.push({ path: f.path, place });
  }

  const label = shopify ? "Shopify theme" : wordpress ? "WordPress theme" : hugo ? "Hugo" : jekyll ? "Jekyll" : (framework?.[1] ?? (targets.length ? "HTML" : null));
  const platform = shopify ? "shopify" : wordpress ? "wordpress" : dep === "next" ? "nextjs" : dep === "nuxt" ? "vue" : targets.length ? "html" : dep === "react" || dep === "gatsby" ? "react" : dep === "vue" ? "vue" : null;
  const plugin = `${has(dir, "app/app.vue", "app/pages") ? "app/" : has(dir, "src/app.vue", "src/pages") ? "src/" : ""}plugins/pengo.client.ts`;
  // One that is there already is somebody's own work: they get the steps instead.
  const create = dep === "nuxt" && !has(dir, plugin) ? plugin : null;
  return { dir, label, platform, targets: dep === "nuxt" ? [] : targets, create, existing, csp };
}

function placeOf(f: File, dep: string | undefined, shopify: boolean, node: boolean): Place | null {
  if (shopify) return f.path === "layout/theme.liquid" && BODY_END.test(f.text) ? "html" : null;
  if (dep === "next") {
    if (/^(src\/)?app\/(.*\/)?layout\.(tsx|jsx|js)$/.test(f.path)) return BODY_END.test(f.text) ? "next-layout" : null;
    if (/^(src\/)?pages\/_app\.(tsx|jsx|js)$/.test(f.path)) return "next-app";
    return null;
  }
  if (!BODY_END.test(f.text)) return null;
  if (f.ext === ".astro") return "astro";
  // The document drawn by a component: React Router, Remix, TanStack Start.
  if ((f.ext === ".tsx" || f.ext === ".jsx") && node) return /<html[\s>]/i.test(f.text) && /<body[\s>]/i.test(f.text) ? "jsx" : null;
  return MARKUP.has(f.ext) ? "html" : null;
}

/** A file the person named themselves. */
export function namedTarget(dir: string, file: string, project: Project): Target {
  const full = resolve(dir, file);
  if (!statSync(full, { throwIfNoEntry: false })?.isFile()) throw usage(`There is no file ${file}`);
  const path = relative(dir, full).split(sep).join("/");
  if (path.startsWith("..")) throw usage(`${file} is outside ${dir}. Point --dir at its project.`);
  const known = project.targets.find((t) => t.path === path);
  if (known) return known;
  const ext = extname(full).toLowerCase();
  const next = project.platform === "nextjs";
  if (/^_app\.(tsx|jsx|js)$/.test(basename(full)) && next) return { path, place: "next-app" };
  if ([".tsx", ".jsx", ".js"].includes(ext)) return { path, place: next ? "next-layout" : "jsx" };
  return { path, place: ext === ".astro" ? "astro" : "html" };
}

/** The websites inside a repository, when the folder itself isn't one: apps/web, frontend and the like. */
export function sitesInside(dir: string): Project[] {
  if (dir === homedir() || dir === parse(dir).root) return [];
  const found: Project[] = [];
  for (const group of [".", "apps", "packages", "sites"]) {
    let names: string[];
    try {
      names = readdirSync(join(dir, group), { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".") && !SKIP.has(e.name)).map((e) => e.name);
    } catch {
      continue;
    }
    for (const name of names) {
      const sub = join(dir, group, name);
      if (!dependencies(sub)) continue;
      const project = readProject(sub);
      if (project.targets.length || project.create) found.push(project);
    }
  }
  return found;
}

/** What to call the folder in a sentence. */
export const folderName = (dir: string) => basename(dir) || dirname(dir);
