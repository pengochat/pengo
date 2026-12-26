import { describe, expect, it } from "vitest";
import { addedLines, addSnippet, nuxtPlugin, pengoIds } from "../src/edit.js";

const ID = "052b03bf-1e4d-4355-9257-cf9e91a528a5";
const HTML = `<!-- Pengo -->\n<script>\n  (function () {\n    window.pengo.propertyId = '${ID}';\n  })();\n</script>`;
const TAG = `<script src="https://app.pengo.chat/embed.js?v=2" data-property-id="${ID}" async></script>`;
const NEXT = `import Script from "next/script";\n\n// app/layout.tsx, inside <body>:\n<Script id="pengo" strategy="afterInteractive">\n  {\`\n    window.pengo.propertyId = '${ID}';\n  \`}\n</Script>`;

describe("plain pages", () => {
  it("puts the code just before the closing body tag, one step in", () => {
    const out = addSnippet("<html>\n  <body>\n    <h1>Hi</h1>\n  </body>\n</html>\n", "html", HTML)!;
    expect(out).toContain("    <h1>Hi</h1>\n    <!-- Pengo -->\n    <script>\n");
    expect(out).toContain("    </script>\n  </body>\n</html>\n");
  });

  it("uses the real end of the page, never one in a comment", () => {
    const out = addSnippet("<body>\n<p>1</p>\n</body>\n<!-- old: </body> -->\n</html>", "html", HTML)!;
    expect(out.indexOf("Pengo")).toBeLessThan(out.indexOf("</body>\n<!-- old"));
  });

  it("never lands inside PHP code, only in the page around it", () => {
    expect(addSnippet("<p>Hi</p>\n<?php\necho '</div></body></html>';\n", "html", HTML)).toBeNull();
    expect(addSnippet('<?php if ($x) { echo "</body>"; } ?>\n</html>', "html", HTML)).toBeNull();
    const out = addSnippet("<?php get_header(); ?>\n<?php wp_footer(); // </body> ?>\n</body>\n</html>\n", "html", HTML)!;
    expect(out).toContain("<?php wp_footer(); // </body> ?>\n  <!-- Pengo -->");
    expect(out).toContain("  </script>\n</body>\n</html>\n");
  });

  it("works when everything is on one line", () => {
    expect(addSnippet("<body><p>Hi</p></body>", "html", TAG)).toBe(`<body><p>Hi</p>\n  ${TAG}\n</body>`);
  });

  it("keeps Windows line endings and tabs", () => {
    const out = addSnippet("<body>\r\n\t<p>Hi</p>\r\n</body>\r\n", "html", HTML)!;
    expect(out.replace(/\r\n/g, "")).not.toContain("\n");
    expect(out).toContain("\t<!-- Pengo -->\r\n");
  });

  it("says no when there is no end of page", () => {
    expect(addSnippet("<p>A piece of a page</p>", "html", HTML)).toBeNull();
  });
});

describe("Next.js", () => {
  const layout = `import type { Metadata } from "next";\nimport "./globals.css";\n\nexport default function RootLayout({ children }: { children: React.ReactNode }) {\n  return (\n    <html lang="en">\n      <body className="x">\n        {children}\n      </body>\n    </html>\n  );\n}\n`;

  it("adds the import after the others and the element inside the body", () => {
    const out = addSnippet(layout, "next-layout", NEXT)!;
    expect(out).toContain('import "./globals.css";\nimport Script from "next/script";\n\nexport default');
    expect(out).toContain('        {children}\n        <Script id="pengo"');
    expect(out).toContain("        </Script>\n      </body>");
    expect(out).not.toContain("// app/layout.tsx");
  });

  it("uses the Script it already imports, whatever it is called", () => {
    const out = addSnippet(layout.replace('import "./globals.css";', "import NextScript from 'next/script'"), "next-layout", NEXT)!;
    expect(out.match(/next\/script/g)).toHaveLength(1);
    expect(out).toContain('<NextScript id="pengo"');
    expect(out).toContain("</NextScript>\n      </body>");
  });

  it("follows the file's own quotes and semicolons", () => {
    const out = addSnippet("import a from 'a'\nimport {\n  b,\n  c,\n} from 'b'\n\nexport default () => <html><body>\n</body></html>\n", "next-layout", NEXT)!;
    expect(out).toContain("} from 'b'\nimport Script from 'next/script'\n");
  });

  it("goes under a directive when there are no imports", () => {
    const out = addSnippet('"use client";\nexport default () => (\n  <html>\n    <body>\n    </body>\n  </html>\n);\n', "next-layout", NEXT)!;
    expect(out.startsWith('"use client";\nimport Script from "next/script";\n')).toBe(true);
  });

  it("reaches every page a layout can return", () => {
    const two = "export default function L({ a }) {\n  if (a) return <html><body>\n  </body></html>;\n  return <html><body>\n  </body></html>;\n}\n";
    expect(addSnippet(two, "next-layout", NEXT)!.match(/<Script /g)).toHaveLength(2);
  });

  it("wraps the page in pages/_app, inside whatever is around it", () => {
    const app = 'import type { AppProps } from "next/app";\n\nexport default function App({ Component, pageProps }: AppProps) {\n  return (\n    <Provider>\n      <Component {...pageProps} />\n    </Provider>\n  );\n}\n';
    const out = addSnippet(app, "next-app", NEXT)!;
    expect(out).toContain("    <Provider>\n      <>\n        <Component {...pageProps} />\n        <Script id=\"pengo\"");
    expect(out).toContain("        </Script>\n      </>\n    </Provider>");
    expect(addSnippet("export default function App() { return <Something /> }", "next-app", NEXT)).toBeNull();
  });
});

it("Astro leaves the tag alone, and React documents take it as it is", () => {
  expect(addSnippet("<body>\n  <slot />\n</body>", "astro", TAG)).toContain(`  <script is:inline src=`);
  const root = addSnippet("return (\n  <html>\n    <body>\n      {/* </body> */}\n      <Scripts />\n    </body>\n  </html>\n)", "jsx", TAG)!;
  expect(root).toContain(`      <Scripts />\n      ${TAG}\n    </body>`);
});

it("makes a Nuxt plugin out of the Vue code", () => {
  const vue = `// Vue: App.vue\nimport { onMounted } from "vue";\n\nonMounted(() => {\n  const w = window as any;\n  w.pengo.propertyId = "${ID}";\n});`;
  expect(nuxtPlugin(vue)).toBe(`// Pengo live chat. Nuxt runs this once, in the browser only.\nexport default defineNuxtPlugin(() => {\n  const w = window as any;\n  w.pengo.propertyId = "${ID}";\n});\n`);
  expect(nuxtPlugin("something else")).toBeNull();
});

it("finds the website ID in every form of the code", () => {
  for (const code of [HTML, TAG, NEXT, `<PengoWidget propertyId="${ID}" />`, `<PengoWidget propertyId={"${ID}"} />`, `loadPengo({ propertyId: "${ID}" })`, `{ src: "x", "data-property-id": "${ID}" } // pengo`]) {
    expect(pengoIds(code), code).toEqual([ID]);
  }
  expect(pengoIds(`const propertyId = "${ID}"`)).toEqual([]);
});

it("shows only the lines that are new", () => {
  expect(addedLines("a\nb\nb\n", "a\nb\nx\nb\n")).toEqual(["x"]);
});
