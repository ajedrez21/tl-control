import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { slugify } from "./normalize.ts";
import type { NcsliteScreen } from "./types.ts";

const SKIP_NAMES = /^(WindowsMenu|CascadeToolStripMenuItem|TileVerticalToolStripMenuItem|TileHorizontalToolStripMenuItem|CloseAllToolStripMenuItem|SalirToolStripMenuItem|LogoDMED|Servidor|BaseDeDatos|Usuario|Version|ToolStripSeparator\d*|ToolStripMenuItem1)$/i;

interface MenuNode {
  name: string;
  label: string;
  children: string[];
}

export function parseNcsliteMenu(repoPath: string): NcsliteScreen[] {
  const designer = join(repoPath, "Presentacion", "frmMenuppal.Designer.vb");
  const code = join(repoPath, "Presentacion", "frmMenuppal.vb");
  if (!existsSync(designer)) return [];
  const designerText = readFileSync(designer, "utf8");
  const codeText = existsSync(code) ? readFileSync(code, "utf8") : "";
  return parseNcsliteMenuText(designerText, codeText, repoPath);
}

export function parseNcsliteMenuText(designerText: string, codeText: string, repoPath = ""): NcsliteScreen[] {
  const ident = "([^\\s.,(){}]+)";
  const labels = new Map<string, string>();
  const children = new Map<string, string[]>();
  const labelRe = new RegExp(`Me\\.${ident}\\.Text\\s*=\\s*"([^"]*)"`, "g");
  let match: RegExpExecArray | null;
  while ((match = labelRe.exec(designerText))) {
    labels.set(match[1]!, cleanLabel(match[2]!));
  }
  const dropRe = new RegExp(`Me\\.${ident}\\.DropDownItems\\.AddRange\\(New System\\.Windows\\.Forms\\.ToolStripItem\\(\\)\\s*\\{([^}]+)\\}`, "g");
  while ((match = dropRe.exec(designerText))) {
    const kids = [...match[2]!.matchAll(/Me\.([^\s.,(){}]+)/g)].map((hit) => hit[1]!).filter((name) => !SKIP_NAMES.test(name));
    children.set(match[1]!, kids);
  }
  const roots = [...designerText.matchAll(/Me\.MenuStrip\.Items\.AddRange\(New System\.Windows\.Forms\.ToolStripItem\(\)\s*\{([^}]+)\}/g)]
    .flatMap((hit) => [...hit[1]!.matchAll(/Me\.([^\s.,(){}]+)/g)].map((item) => item[1]!))
    .filter((name) => !SKIP_NAMES.test(name));

  const forms = parseFormMap(codeText);
  const out: NcsliteScreen[] = [];
  const walk = (name: string, path: string[]) => {
    if (SKIP_NAMES.test(name)) return;
    const label = labels.get(name) || name.replace(/ToolStripMenuItem\d*$/i, "");
    if (!label.trim()) return;
    const next = [...path, label];
    const kids = (children.get(name) ?? []).filter((kid) => !SKIP_NAMES.test(kid));
    if (kids.length) {
      for (const kid of kids) walk(kid, next);
      return;
    }
    const mapped = forms.get(name) ?? [];
    const formName = mapped[0] ?? null;
    const formPath = formName && repoPath ? join("Presentacion", `${formName}.vb`) : formName ? `${formName}.vb` : null;
    out.push({
      id: `ncsl-${slugify(next.join(" "))}`,
      module: next[0] ?? label,
      screen: label,
      menuPath: next.join(" / "),
      itemName: name,
      formName,
      formPath,
      altForms: mapped.slice(1)
    });
  };
  for (const root of roots) walk(root, []);
  return uniqueScreens(out);
}

function parseFormMap(codeText: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const blocks = codeText.split(/Private Sub /i).slice(1);
  for (const block of blocks) {
    const header = block.match(/Handles\s+([^\n]+)/i);
    if (!header) continue;
    const handlers = [...header[1]!.matchAll(/([^\s.,()]+)\.Click/g)].map((hit) => hit[1]!);
    if (!handlers.length) continue;
    const forms: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("'")) continue;
      const shown = trimmed.match(/\b(frm\w+)\.(?:MdiParent|Show)\b/);
      if (shown) forms.push(shown[1]!);
    }
    const unique = [...new Set(forms)];
    for (const handler of handlers) {
      const prev = map.get(handler) ?? [];
      map.set(handler, [...new Set([...prev, ...unique])]);
    }
  }
  return map;
}

function cleanLabel(raw: string): string {
  return raw.replace(/&/g, "").replace(/\s+/g, " ").trim();
}

function uniqueScreens(items: NcsliteScreen[]): NcsliteScreen[] {
  const seen = new Set<string>();
  const out: NcsliteScreen[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}
