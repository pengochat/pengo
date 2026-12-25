/** Which of the workspace's websites a command is about. */
import { usage } from "./errors.js";
import { askChoice, askText, clean, isInteractive, say } from "./out.js";
import { callTool } from "./pengo.js";

export interface Site {
  id: string;
  name: string;
  url: string | null;
  widget?: string;
  last_seen_at?: string | null;
}

/** A website Pengo doesn't have yet. */
export type NewSite = { name: string; url: string };

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export const listSites = async (): Promise<Site[]> => (await callTool<{ sites: Site[] }>("list_sites")).sites;

/** "shop.example.com/x" → https://shop.example.com/x. Null when it isn't an address. */
export function address(raw: string): string | null {
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!url.hostname.includes(".") && url.hostname !== "localhost") return null;
    return url.pathname === "/" && !url.search ? url.origin : url.href;
  } catch {
    return null;
  }
}

const host = (raw: string | null) => {
  const url = raw ? address(raw) : null;
  return url ? new URL(url).hostname.replace(/^www\./, "").toLowerCase() : null;
};

/** The site the person meant: an ID, an address, or the name it has in Pengo. */
export function matchSite(sites: Site[], wanted: string): Site | null {
  if (UUID.test(wanted)) return sites.find((s) => s.id === wanted.toLowerCase()) ?? null;
  const at = host(wanted);
  return (at && sites.find((s) => host(s.url) === at)) || (sites.find((s) => s.name.toLowerCase() === wanted.trim().toLowerCase()) ?? null);
}

/** "harbour-coffee.com" → "Harbour Coffee": what visitors see until the owner changes it. */
export function nameFrom(url: string): string {
  const parts = new URL(url).hostname.replace(/^www\./, "").split(".");
  const word = parts.length > 2 && parts.at(-2)!.length <= 3 ? parts.at(-3)! : (parts.at(-2) ?? parts[0]!);
  return word.split(/[-_]/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ") || word;
}

const shown = (s: Site) => `${s.name}${s.url ? ` (${s.url})` : ""}`;
const choices = (sites: Site[]) => sites.map((s) => `  ${clean(shown(s))}: --site ${s.id}`).join("\n");

/** The website for a command that only looks at one that exists. */
export async function pickSite(wanted?: string): Promise<Site> {
  const sites = await listSites();
  if (wanted) {
    const site = matchSite(sites, wanted);
    if (!site) throw usage(sites.length ? `${wanted} isn't in this workspace. These are:\n${choices(sites)}` : `This workspace has no website yet. Add one with: npx pengochat setup --site ${wanted}`);
    return site;
  }
  if (sites.length === 1) return sites[0]!;
  if (!sites.length) throw usage("This workspace has no website yet. Add one with: npx pengochat setup --site https://your-website.com");
  if (isInteractive()) return askChoice("Which website?", sites.map((s) => ({ label: shown(s), value: s })));
  throw usage(`This workspace has ${sites.length} websites. Say which one:\n${choices(sites)}`);
}

/** The website to install on. `isNew`: Pengo doesn't have it yet, so addSite comes next. `installed`: IDs in the project's own Pengo code. */
export async function siteToInstall(o: { wanted?: string; name?: string; installed: string[]; mayAdd: boolean }): Promise<{ site: Site; isNew: false } | { site: NewSite; isNew: true }> {
  const sites = await listSites();
  const found = o.wanted ? matchSite(sites, o.wanted) : (sites.find((s) => o.installed.includes(s.id)) ?? null);
  if (found) return { site: found, isNew: false };

  let wanted = o.wanted;
  if (!wanted && sites.length === 1) return { site: sites[0]!, isNew: false };
  if (!wanted && !isInteractive()) {
    throw usage(sites.length ? `This workspace has ${sites.length} websites. Say which one:\n${choices(sites)}` : "Say which website this is: npx pengochat setup --site https://your-website.com");
  }
  if (!wanted && sites.length) {
    const picked = await askChoice<Site | null>("Which website is this?", [...sites.map((s) => ({ label: shown(s), value: s as Site | null })), { label: "Another one", value: null }]);
    if (picked) return { site: picked, isNew: false };
  }
  wanted ??= await askText("Your website's address:");
  const again = matchSite(sites, wanted);
  if (again) return { site: again, isNew: false };
  const url = UUID.test(wanted) ? null : address(wanted);
  if (!url) throw usage(UUID.test(wanted) ? `There is no website with the ID ${wanted} in this workspace.` : `${wanted || "That"} isn't a website address. It looks like https://your-website.com`);
  if (!o.mayAdd) throw usage(`${wanted} isn't in this workspace yet. Add it with: npx pengochat setup --site ${wanted}`);
  const name = o.name ?? (isInteractive() ? await askText("The name your visitors know it by:", nameFrom(url)) : nameFrom(url));
  return { site: { name, url }, isNew: true };
}

export async function addSite({ name, url }: NewSite): Promise<Site> {
  const made = await callTool<{ id: string; name: string; url: string }>("create_site", { name, url });
  say(`Added ${clean(made.name)} (${made.url}) to Pengo. Pengo learns from the pages it can read there.`);
  return made;
}
