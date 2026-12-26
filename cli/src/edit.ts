/** Puts Pengo's install code into a file's text. Pure: the caller reads, asks and writes. */

/** What kind of file it is, which decides the form of the code and how it goes in. */
export type Place = "html" | "jsx" | "astro" | "next-layout" | "next-app";

/** The form of the code each place takes, by Pengo's own names for them (get_install_instructions). */
export const VARIANT: Record<Place, "standard" | "oneline" | "nextjs"> = {
  html: "standard",
  jsx: "oneline",
  astro: "oneline",
  "next-layout": "nextjs",
  "next-app": "nextjs",
};

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const ID_PATTERNS = [
  new RegExp(`pengo\\.propertyId\\s*=\\s*["'\`](${UUID})["'\`]`, "gi"),
  new RegExp(`data-property-id=\\{?["'](${UUID})["']`, "gi"),
  new RegExp(`["']data-property-id["']\\s*:\\s*["'](${UUID})["']`, "gi"),
  new RegExp(`propertyId\\s*[=:]\\s*\\{?["'](${UUID})["']`, "gi"),
];

/** The website IDs of the Pengo code in a file. */
export function pengoIds(text: string): string[] {
  if (!/pengo/i.test(text)) return [];
  return [...new Set(ID_PATTERNS.flatMap((re) => [...text.matchAll(re)].map((m) => m[1]!.toLowerCase())))];
}

const indentOf = (text: string, at: number): string => {
  const line = text.slice(text.lastIndexOf("\n", at - 1) + 1, at);
  return /^[ \t]*$/.test(line) ? line : "";
};

/** `block` on its own lines, one step in from what it goes before. */
function before(text: string, at: number, block: string): string {
  const lineStart = text.lastIndexOf("\n", at - 1) + 1;
  const alone = /^[ \t]*$/.test(text.slice(lineStart, at));
  const indent = indentOf(text, at);
  const step = indent.includes("\t") || /\n\t+\S/.test(text) ? "\t" : "  ";
  const lines = block
    .split("\n")
    .map((line) => (line.trim() ? indent + step + line : line))
    .join("\n");
  return alone ? `${text.slice(0, lineStart)}${lines}\n${text.slice(lineStart)}` : `${text.slice(0, at)}\n${lines}\n${text.slice(at)}`;
}

/** The same text with comments and PHP blanked out, so that a </body> inside one is never found. Positions stay the same. */
function withoutComments(text: string): string {
  return text.replace(/<\?(?:php\b|=|\s)[\s\S]*?(?:\?>|(?![\s\S]))|<!--[\s\S]*?-->|\{\/\*[\s\S]*?\*\/\}|^[ \t]*\/\/.*$/gm, (c) => c.replace(/[^\n]/g, " "));
}

/** Next.js code as Pengo gives it: an import, a comment saying where, and the element. */
function nextParts(snippet: string): { element: string } | null {
  const element = snippet
    .split("\n")
    .filter((line) => !/^import\s/.test(line) && !/^\/\/\s/.test(line))
    .join("\n")
    .trim();
  return element.startsWith("<Script") && element.endsWith("</Script>") ? { element } : null;
}

const SCRIPT_IMPORT = /import\s+(\w+)\s+from\s+["']next\/script["']/;

function withScriptImport(text: string): string {
  if (SCRIPT_IMPORT.test(text)) return text;
  const quote = /from\s+'/.test(text) && !/from\s+"/.test(text) ? "'" : '"';
  const semi = /^import[^\n]*[^;\s]\s*$/m.test(text) && !/^import[^\n]*;\s*$/m.test(text) ? "" : ";";
  const line = `import Script from ${quote}next/script${quote}${semi}`;
  const imports = [...text.matchAll(/^import\s(?:[^"';]*?\sfrom\s*)?["'][^"'\n]+["'];?[ \t]*$/gm)];
  const last = imports.at(-1);
  if (last) {
    const end = last.index + last[0].length;
    return `${text.slice(0, end)}\n${line}${text.slice(end)}`;
  }
  const directive = /^(?:\s*(?:\/\/.*|\/\*[\s\S]*?\*\/)\s*\n)*\s*["']use (?:client|server)["'];?[ \t]*\n/.exec(text);
  const at = directive ? directive[0].length : 0;
  return `${text.slice(0, at)}${line}\n${at ? "" : "\n"}${text.slice(at)}`;
}

/** The file with the code in it, or null when there is no clear spot. */
export function addSnippet(source: string, place: Place, snippet: string): string | null {
  const crlf = source.includes("\r\n");
  const text = crlf ? source.replace(/\r\n/g, "\n") : source;
  const out = place === "next-app" ? intoNextApp(text, snippet) : beforeBodyEnd(text, place, snippet);
  return out !== null && crlf ? out.replace(/\n/g, "\r\n") : out;
}

function beforeBodyEnd(text: string, place: Place, snippet: string): string | null {
  const ends = [...withoutComments(text).matchAll(/<\/body\s*>/gi)].map((m) => m.index);
  if (!ends.length) return null;
  // Markup has one real end, the last. A component can return a different page from each of its branches.
  const spots = place === "html" || place === "astro" ? ends.slice(-1) : ends;
  let block = snippet.trim();
  if (place === "astro") block = block.replace(/^<script\s/, "<script is:inline ");
  if (place === "next-layout") {
    const parts = nextParts(block);
    if (!parts) return null;
    const name = SCRIPT_IMPORT.exec(text)?.[1] ?? "Script";
    block = name === "Script" ? parts.element : parts.element.replace(/^<Script\b/, `<${name}`).replace(/<\/Script>$/, `</${name}>`);
  }
  let out = text;
  for (const at of spots.reverse()) out = before(out, at, block);
  return place === "next-layout" ? withScriptImport(out) : out;
}

/** pages/_app has no </body>: the code goes beside the page, wherever the page is drawn. */
function intoNextApp(text: string, snippet: string): string | null {
  const parts = nextParts(snippet.trim());
  const page = [...withoutComments(text).matchAll(/<Component\s+\{\s*\.\.\.pageProps\s*\}\s*\/>/g)];
  if (!parts || page.length !== 1) return null;
  const { 0: found, index: at } = page[0]!;
  const name = SCRIPT_IMPORT.exec(text)?.[1] ?? "Script";
  const element = name === "Script" ? parts.element : parts.element.replace(/^<Script\b/, `<${name}`).replace(/<\/Script>$/, `</${name}>`);
  const indent = /^[ \t]*/.exec(text.slice(text.lastIndexOf("\n", at - 1) + 1))![0];
  const inner = [found, ...element.split("\n")].map((line) => `${indent}  ${line}`).join("\n");
  const wrapped = `<>\n${inner}\n${indent}</>`;
  // `return <Component … />` keeps working: the fragment opens on the same line.
  return withScriptImport(text.slice(0, at) + wrapped + text.slice(at + found.length));
}

/** Nuxt loads every file in plugins/ by itself: the body of Pengo's Vue code, inside a plugin. */
export function nuxtPlugin(vueSnippet: string): string | null {
  const body = /onMounted\(\(\) => \{\n([\s\S]*)\n\}\);\s*$/.exec(vueSnippet.replace(/\r\n/g, "\n"))?.[1];
  return body ? `// Pengo live chat. Nuxt runs this once, in the browser only.\nexport default defineNuxtPlugin(() => {\n${body}\n});\n` : null;
}

/** The lines an edit adds, for showing it. */
export function addedLines(source: string, result: string): string[] {
  const old = new Map<string, number>();
  for (const line of source.split(/\r?\n/)) old.set(line, (old.get(line) ?? 0) + 1);
  return result.split(/\r?\n/).filter((line) => {
    const n = old.get(line) ?? 0;
    if (n) old.set(line, n - 1);
    return !n;
  });
}
