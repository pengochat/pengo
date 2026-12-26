import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { namedTarget, readProject, sitesInside } from "../src/project.js";

const ID = "052b03bf-1e4d-4355-9257-cf9e91a528a5";
const PAGE = "<html><body>\n</body></html>";
const made: string[] = [];
afterEach(() => made.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function site(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "pengo-site-"));
  made.push(dir);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}
const pkg = (...deps: string[]) => JSON.stringify({ dependencies: Object.fromEntries(deps.map((d) => [d, "1"])) });
const look = (files: Record<string, string>) => {
  const { label, platform, targets, create } = readProject(site(files));
  return { label, platform, files: targets.map((t) => `${t.path}:${t.place}`), create };
};

it.each([
  ["plain HTML, every page", { "index.html": PAGE, "about/index.html": PAGE, "partial.html": "<p></p>" }, "HTML", "html", ["index.html:html", "about/index.html:html"]],
  ["Next.js app router", { "package.json": pkg("next", "react"), "src/app/layout.tsx": PAGE, "src/app/shop/layout.tsx": "<div/>", "public/old.html": PAGE }, "Next.js", "nextjs", ["src/app/layout.tsx:next-layout"]],
  ["Next.js in several languages", { "package.json": pkg("next"), "app/[locale]/layout.tsx": PAGE }, "Next.js", "nextjs", ["app/[locale]/layout.tsx:next-layout"]],
  ["Next.js pages router", { "package.json": pkg("next"), "pages/_app.jsx": "x", "pages/_document.jsx": PAGE }, "Next.js", "nextjs", ["pages/_app.jsx:next-app"]],
  ["Vite with React", { "package.json": pkg("react", "vite"), "index.html": PAGE, "src/App.tsx": "x", "dist/index.html": PAGE }, "React", "html", ["index.html:html"]],
  ["Create React App", { "package.json": pkg("react", "react-scripts"), "public/index.html": PAGE }, "React", "html", ["public/index.html:html"]],
  ["React Router", { "package.json": pkg("react", "@react-router/dev"), "app/root.tsx": PAGE, "app/Preview.tsx": "const x = '</body>'" }, "React Router", "html", ["app/root.tsx:jsx"]],
  ["Astro", { "package.json": pkg("astro"), "src/layouts/Base.astro": PAGE, "src/pages/index.astro": "<Base/>" }, "Astro", "html", ["src/layouts/Base.astro:astro"]],
  ["SvelteKit", { "package.json": pkg("@sveltejs/kit", "svelte"), "src/app.html": PAGE, ".svelte-kit/x.html": PAGE }, "SvelteKit", "html", ["src/app.html:html"]],
  ["Hugo", { "hugo.toml": "", "layouts/_default/baseof.html": PAGE, "public/index.html": PAGE }, "Hugo", "html", ["layouts/_default/baseof.html:html"]],
  ["Jekyll", { "_config.yml": "", "_layouts/default.html": PAGE, "_site/index.html": PAGE }, "Jekyll", "html", ["_layouts/default.html:html"]],
  ["Laravel", { "resources/views/layouts/app.blade.php": PAGE, "resources/views/emails/welcome.blade.php": PAGE }, "HTML", "html", ["resources/views/layouts/app.blade.php:html"]],
  ["a Shopify theme", { "layout/theme.liquid": PAGE, "layout/password.liquid": PAGE, "templates/gift_card.liquid": PAGE }, "Shopify theme", "shopify", ["layout/theme.liquid:html"]],
  ["a React library", { "package.json": pkg("react"), "src/index.ts": "x" }, "React", "react", []],
  ["an empty folder", { "notes.txt": "x" }, null, null, []],
])("%s", (_name, files, label, platform, targets) => {
  const seen = look(files as Record<string, string>);
  expect(seen).toMatchObject({ label, platform });
  expect(seen.files.sort()).toEqual([...targets].sort());
});

it("Nuxt gets a plugin, where that version keeps them", () => {
  expect(look({ "package.json": pkg("nuxt"), "app.vue": "x" }).create).toBe("plugins/pengo.client.ts");
  expect(look({ "package.json": pkg("nuxt"), "app/app.vue": "x" }).create).toBe("app/plugins/pengo.client.ts");
});

it("never offers to make a Nuxt plugin that is already there", () => {
  expect(look({ "package.json": pkg("nuxt"), "app.vue": "x", "plugins/pengo.client.ts": "// my own" })).toMatchObject({ platform: "vue", files: [], create: null });
});

it("sees Pengo's code and a content policy that is already there", () => {
  const p = readProject(site({ "index.html": `<body><script src="https://app.pengo.chat/embed.js" data-property-id="${ID}"></script></body>`, "vercel.json": '{"key":"Content-Security-Policy"}' }));
  expect(p.existing).toEqual([{ path: "index.html", ids: [ID] }]);
  expect(p.csp).toEqual(["vercel.json"]);
});

it("finds the websites inside a repository", () => {
  const dir = site({ "package.json": JSON.stringify({ workspaces: ["apps/*"] }), "apps/web/package.json": pkg("next"), "apps/web/app/layout.tsx": PAGE, "apps/api/package.json": pkg("express") });
  expect(readProject(dir).targets).toEqual([]);
  expect(sitesInside(dir).map((p) => p.dir)).toEqual([join(dir, "apps/web")]);
  const split = site({ "api/main.py": "x", "frontend/package.json": pkg("vite", "vue"), "frontend/index.html": PAGE });
  expect(readProject(split).targets).toEqual([]);
  expect(sitesInside(split).map((p) => p.dir)).toEqual([join(split, "frontend")]);
});

it("never reads a home folder as a website", () => {
  expect(readProject(homedir())).toMatchObject({ label: null, targets: [], existing: [] });
});

it("takes a file by name, inside the project only", () => {
  const dir = site({ "package.json": pkg("next"), "app/root/page.tsx": PAGE, "x.astro": PAGE });
  const p = readProject(dir);
  expect(namedTarget(dir, "app/root/page.tsx", p).place).toBe("next-layout");
  expect(namedTarget(dir, "x.astro", p).place).toBe("astro");
  expect(() => namedTarget(dir, "missing.html", p)).toThrow(/no file/);
  expect(() => namedTarget(join(dir, "app"), "../x.astro", p)).toThrow(/outside/);
});
