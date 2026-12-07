import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fieldNameFromControl, toEnglish } from "./en.ts";

export type ControlKind =
  | "label"
  | "button"
  | "textbox"
  | "combo"
  | "grid"
  | "tab"
  | "group"
  | "check"
  | "date"
  | "number"
  | "radio"
  | "menu-item"
  | "other";

export interface FormControl {
  name: string;
  kind: ControlKind;
  text: string;
  x: number;
  y: number;
}

export interface UiField {
  source: string;
  label: string;
  labelEs: string;
  kind: ControlKind;
  search: boolean;
}

export interface FormLayout {
  titleEs: string;
  title: string;
  tabs: Array<{ name: string; textEs: string; text: string }>;
  filters: UiField[];
  fields: UiField[];
  buttons: Array<{ name: string; textEs: string; text: string }>;
  columns: string[];
  grids: string[];
}

const KIND_MAP: Record<string, ControlKind> = {
  Label: "label",
  Button: "button",
  TextBox: "textbox",
  ComboBox: "combo",
  DataGridView: "grid",
  TabPage: "tab",
  GroupBox: "group",
  CheckBox: "check",
  DateTimePicker: "date",
  NumericUpDown: "number",
  RadioButton: "radio",
  ToolStripMenuItem: "menu-item"
};

const SKIP_TEXT = /^(picturebox|erroricono|tooltip|errorprovider|contextmenustrip|menupopup)$/i;

export function loadFormLayout(repoPath: string, formPath: string | null): FormLayout | null {
  const designer = designerPath(repoPath, formPath);
  if (!designer) return null;
  try {
    return parseFormLayoutText(readFileSync(designer, "utf8"));
  } catch {
    return null;
  }
}

export function parseFormLayoutText(source: string): FormLayout {
  const controls = new Map<string, FormControl>();
  const searchNames = new Set<string>();
  const headerTexts: string[] = [];

  for (const match of source.matchAll(/Me\.([^\s=]+)\s*=\s*New System\.Windows\.Forms\.(\w+)/g)) {
    const kind = KIND_MAP[match[2]] ?? "other";
    upsert(controls, match[1], { kind });
  }

  for (const match of source.matchAll(/Me\.([^\s.]+)\.Text\s*=\s*"([^"]*)"/g)) {
    upsert(controls, match[1], { text: match[2].replace(/&/g, "").trim() });
  }
  const windowTitle = source.match(/^\s*Me\.Text\s*=\s*"([^"]*)"/m)?.[1]?.trim() ?? "";

  for (const match of source.matchAll(/Me\.([^\s.]+)\.Location\s*=\s*New System\.Drawing\.Point\((-?\d+),\s*(-?\d+)\)/g)) {
    upsert(controls, match[1], { x: Number(match[2]), y: Number(match[3]) });
  }

  for (const match of source.matchAll(/Me\.([^\s.]+)\.HeaderText\s*=\s*"([^"]*)"/g)) {
    const header = toEnglish(match[2]);
    if (header) headerTexts.push(header);
  }

  for (const match of source.matchAll(/Me\.([^\s.]+)\.Controls\.Add\(Me\.([^\s)]+)\)/g)) {
    const parent = controls.get(match[1]);
    if (!parent) continue;
    const parentText = normalize(parent.text);
    if (parent.kind === "group" && /buscar|search|filtro/.test(parentText)) {
      searchNames.add(match[2]);
    }
  }

  const titleCtrl = [...controls.values()].find((ctrl) => /^lblTitulo$/i.test(ctrl.name) && ctrl.text);
  const formTitle = titleCtrl?.text || windowTitle || "";
  const labels = [...controls.values()].filter((ctrl) => ctrl.kind === "label" && visibleText(ctrl.text));
  const inputs = [...controls.values()].filter((ctrl) => isInput(ctrl.kind));
  const paired = pairFields(inputs, labels, searchNames);

  const buttons = [...controls.values()]
    .filter((ctrl) => (ctrl.kind === "button" || ctrl.kind === "menu-item") && visibleText(ctrl.text) && !SKIP_TEXT.test(ctrl.name))
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map((ctrl) => ({ name: ctrl.name, textEs: ctrl.text, text: toEnglish(ctrl.text) }));

  const tabs = [...controls.values()]
    .filter((ctrl) => ctrl.kind === "tab" && visibleText(ctrl.text))
    .map((ctrl) => ({ name: ctrl.name, textEs: ctrl.text, text: toEnglish(ctrl.text) }));

  const grids = [...controls.values()].filter((ctrl) => ctrl.kind === "grid").map((ctrl) => ctrl.name);
  const columns = unique([
    ...headerTexts,
    ...paired.filter((field) => field.search).map((field) => field.label)
  ]);

  return {
    titleEs: formTitle,
    title: toEnglish(formTitle),
    tabs,
    filters: paired.filter((field) => field.search),
    fields: paired.filter((field) => !field.search),
    buttons: uniqueBy(buttons, (item) => item.text),
    columns,
    grids
  };
}

function designerPath(repoPath: string, formPath: string | null): string | null {
  if (!formPath) return null;
  const designer = formPath.replace(/\.vb$/i, ".Designer.vb");
  const abs = join(repoPath, designer);
  return existsSync(abs) ? abs : null;
}

function upsert(map: Map<string, FormControl>, name: string, patch: Partial<FormControl>): void {
  const current = map.get(name) ?? { name, kind: "other", text: "", x: 0, y: 0 };
  map.set(name, { ...current, ...patch, name });
}

function pairFields(inputs: FormControl[], labels: FormControl[], searchNames: Set<string>): UiField[] {
  const used = new Set<string>();
  const fields: UiField[] = [];
  const sorted = [...inputs].sort((a, b) => a.y - b.y || a.x - b.x);
  for (const input of sorted) {
    const label = nearestLabel(input, labels, used);
    const labelEs = label?.text || fieldNameFromControl(input.name);
    const search = searchNames.has(input.name) || /buscar|search/i.test(input.name);
    fields.push({
      source: input.name,
      label: toEnglish(labelEs) || fieldNameFromControl(input.name),
      labelEs,
      kind: input.kind,
      search
    });
  }
  return uniqueBy(fields, (field) => `${field.search ? "s" : "f"}:${field.label}`);
}

function nearestLabel(input: FormControl, labels: FormControl[], used: Set<string>): FormControl | null {
  let best: FormControl | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const label of labels) {
    if (used.has(label.name)) continue;
    if (/titulo/i.test(label.name)) continue;
    const dy = Math.abs(label.y - input.y);
    if (dy > 12) continue;
    if (label.x >= input.x) continue;
    const score = input.x - label.x + dy * 2;
    if (score < bestScore) {
      best = label;
      bestScore = score;
    }
  }
  if (best) used.add(best.name);
  return best;
}

function isInput(kind: ControlKind): boolean {
  return kind === "textbox" || kind === "combo" || kind === "date" || kind === "number" || kind === "check" || kind === "radio";
}

function visibleText(value: string): boolean {
  return Boolean(value) && !/^label\d+$/i.test(value);
}

function normalize(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function unique(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

function uniqueBy<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const id = key(item);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(item);
  }
  return out;
}
