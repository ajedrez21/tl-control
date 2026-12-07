import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { slugify } from "./normalize.ts";
import type { NwebScreen } from "./types.ts";

export function parseNwebScreens(repoPath: string): NwebScreen[] {
  const files = [
    join(repoPath, "src", "utils", "menuOptionsConfig.js"),
    join(repoPath, "src", "components", "home", "menu", "Menu.js"),
    join(repoPath, "src", "App.js")
  ];
  const texts = files.map((file) => (existsSync(file) ? stripComments(readFileSync(file, "utf8")) : ""));
  return uniqueScreens([
    ...parseMenuOptions(texts[0] ?? ""),
    ...parseHomeMenu(texts[1] ?? ""),
    ...parseAppRoutes(texts[2] ?? "")
  ]);
}

export function parseNwebScreensText(menuText: string, homeText = "", appText = ""): NwebScreen[] {
  return uniqueScreens([
    ...parseMenuOptions(stripComments(menuText)),
    ...parseHomeMenu(stripComments(homeText)),
    ...parseAppRoutes(stripComments(appText))
  ]);
}

function parseMenuOptions(text: string): NwebScreen[] {
  const out: NwebScreen[] = [];
  let module = "NWeb";
  const lines = text.split(/\r?\n/);
  let pending: { name?: string; nameUrl?: string; path?: string; subName?: string } = {};
  const flush = () => {
    if (pending.name && pending.path) {
      const screen = pending.name;
      const path = normalizePath(pending.path);
      out.push({
        id: `nweb-${slugify(`${module} ${pending.subName ?? ""} ${screen} ${path}`)}`,
        module: pending.subName || module,
        screen,
        path,
        source: "menu"
      });
    }
    pending = {};
  };
  for (const line of lines) {
    const list = line.match(/listName:\s*["'`]([^"'`]+)["'`]/);
    if (list) {
      flush();
      module = list[1]!;
      continue;
    }
    const subName = line.match(/subName:\s*["'`]([^"'`]+)["'`]/);
    if (subName) pending.subName = subName[1]!;
    const name = line.match(/^\s*name:\s*["'`]([^"'`]+)["'`]/);
    if (name && !/listName|subListName/.test(line)) pending.name = name[1]!;
    const nameUrl = line.match(/nameUrl:\s*["'`]([^"'`]+)["'`]/);
    if (nameUrl) pending.nameUrl = nameUrl[1]!;
    const path = line.match(/path:\s*[`'"]([^`'"]+)[`'"]/);
    if (path) pending.path = path[1]!;
    if (pending.name && pending.path) flush();
  }
  flush();
  return out;
}

function parseHomeMenu(text: string): NwebScreen[] {
  const out: NwebScreen[] = [];
  const re = /<Link to="([^"]+)">([\s\S]*?)<\/Link>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    const path = normalizePath(match[1]!);
    const screen = match[2]!.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (!screen) continue;
    out.push({
      id: `nweb-${slugify(`home ${screen} ${path}`)}`,
      module: "Home",
      screen,
      path,
      source: "home"
    });
  }
  return out;
}

function parseAppRoutes(text: string): NwebScreen[] {
  const out: NwebScreen[] = [];
  const re = /path=["'](\/[^"']+)["']/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    const path = normalizePath(match[1]!);
    if (path.includes(":")) continue;
    if (["/login", "/error", "/", "/home", "/legacy"].includes(path.toLowerCase())) continue;
    const screen = path.replace(/^\//, "").replace(/\//g, " ");
    out.push({
      id: `nweb-${slugify(`route ${screen} ${path}`)}`,
      module: "Rutas",
      screen,
      path,
      source: "route"
    });
  }
  return out;
}

function stripComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

function normalizePath(path: string): string {
  return path.replace(/^\.\.\/\.\.\/MoreOptions\//, "/MoreOptions/").replace(/\\/g, "/");
}

function uniqueScreens(items: NwebScreen[]): NwebScreen[] {
  const seen = new Set<string>();
  const out: NwebScreen[] = [];
  for (const item of items) {
    const key = `${item.path.toLowerCase()}|${item.screen.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}
