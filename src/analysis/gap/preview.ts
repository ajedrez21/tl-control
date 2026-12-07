import { fieldNameFromControl, toEnglish, toPascalCase } from "./en.ts";
import type { FormLayout, UiField } from "./form-layout.ts";
import type { ScreenSp } from "./types.ts";

export const NCSLITE_MENU_PERMISSION = "NCSL";

export interface MenuSpec {
  listName: "NCSLite";
  permission: typeof NCSLITE_MENU_PERMISSION;
  name: string;
  nameUrl: string;
  path: string;
  pageHelperPath: string;
  folder: string;
  component: string;
}

export interface ScreenPreview {
  screenEn: string;
  menuSpec: MenuSpec;
  uiCopy: {
    title: string;
    tabs: string[];
    filters: string[];
    fields: string[];
    buttons: string[];
    columns: string[];
  };
  menuSnippet: string;
  pageHelperSnippet: string;
  previewHtml: string;
  previewUiHtml: string;
  previewFileName: string;
  modernPreviewHtml: string;
  modernFileName: string;
}

const DEFAULT_BUTTONS = ["Search", "Clear", "Export Excel"];

export function buildScreenPreview(input: {
  screen: string;
  menuPath: string | null;
  formName: string | null;
  layout: FormLayout | null;
  sps: ScreenSp[];
}): ScreenPreview {
  const screenEn = toEnglish(input.screen) || "Screen";
  const nameUrl = toPascalCase(screenEn);
  const folder = `src/components/mediatracker/pages/ncslite/${nameUrl}`;
  const menuSpec: MenuSpec = {
    listName: "NCSLite",
    permission: NCSLITE_MENU_PERMISSION,
    name: screenEn,
    nameUrl,
    path: `../../MoreOptions/NCSLite/${nameUrl}`,
    pageHelperPath: `ncslite/${nameUrl.toLowerCase()}`,
    folder,
    component: `${nameUrl}View`
  };
  const layout = input.layout;
  const filters = layout?.filters.length ? layout.filters : fallbackFilters(input.sps);
  const fields = layout?.fields ?? [];
  const buttons = unique([
    ...(layout?.buttons.map((btn) => btn.text) ?? []),
    ...DEFAULT_BUTTONS
  ]);
  const columns = layout?.columns.length
    ? layout.columns
    : unique([...filters.map((field) => field.label), "Id", "Name", "Status"]);
  const tabs = layout?.tabs.map((tab) => tab.text) ?? [];
  const title = layout?.title || screenEn;
  const uiCopy = {
    title,
    tabs,
    filters: filters.map((field) => field.label),
    fields: fields.map((field) => field.label),
    buttons,
    columns
  };
  return {
    screenEn,
    menuSpec,
    uiCopy,
    menuSnippet: menuSnippet(menuSpec),
    pageHelperSnippet: pageHelperSnippet(menuSpec),
    previewHtml: azurePreview(menuSpec, uiCopy, input.menuPath, filters, fields),
    previewUiHtml: dashboardPreview(menuSpec, uiCopy, filters, fields),
    previewFileName: previewFileName(nameUrl),
    modernPreviewHtml: modernPreviewDocument(menuSpec, uiCopy, filters, fields),
    modernFileName: modernFileName(nameUrl)
  };
}

function fallbackFilters(sps: ScreenSp[]): UiField[] {
  const params = unique(sps.flatMap((sp) => sp.params));
  return params.slice(0, 8).map((param) => ({
    source: param,
    label: fieldNameFromControl(param) || toEnglish(param),
    labelEs: param,
    kind: "textbox",
    search: true
  }));
}

function menuSnippet(menu: MenuSpec): string {
  return [
    "export const menuOptionsConfigNcslite = (redirectHandler, permissions) => {",
    '  const basePath = "../../MoreOptions/";',
    "  return [{",
    '    listName: "NCSLite",',
    "    options: [{",
    `      name: "${menu.name}",`,
    `      nameUrl: "${menu.nameUrl}",`,
    `      path: \`\${basePath}NCSLite/${menu.nameUrl}\`,`,
    `      handleClick: permissions.includes("${menu.permission}") ? () => redirectHandler(\`\${basePath}NCSLite/${menu.nameUrl}\`) : () => {},`,
    `      isDisabled: !permissions.includes("${menu.permission}"),`,
    "    }]",
    "  }];",
    "};"
  ].join("\n");
}

function pageHelperSnippet(menu: MenuSpec): string {
  return `{ path: "${menu.pageHelperPath}", component: (setPageLoading, isOpen) => <${menu.component} setPageLoading={setPageLoading} isOpenLeftBar={isOpen} /> }`;
}

/** Mockup visual con tablas + estilos inline: Azure recorta class, button, input y CSS externo. */
function azurePreview(
  menu: MenuSpec,
  copy: ScreenPreview["uiCopy"],
  menuPath: string | null,
  filters: UiField[],
  fields: UiField[]
): string {
  const filterList = filters.length
    ? filters
    : (copy.filters.length ? copy.filters : ["Search"]).map((label) => ({
        source: label,
        label,
        labelEs: label,
        kind: "textbox" as const,
        search: true
      }));
  const cols = copy.columns.length ? copy.columns : filterList.map((field) => field.label);
  const buttons = copy.buttons.length ? copy.buttons : DEFAULT_BUTTONS;
  return [
    `<p><strong>Menu.</strong> New left-bar accordion <strong>NCSLite</strong> → submenu <strong>${esc(menu.name)}</strong>. Permission: <strong>${esc(menu.permission)}</strong>. Route: ${esc(menu.path.replace("../", ""))}.</p>`,
    `<p><strong>UI language.</strong> All titles, filters, buttons and column headers in English. NCSLite source: ${esc(menuPath || copy.title)}.</p>`,
    screenMockupHtml(menu, copy, filterList, fields, buttons, cols)
  ].join("\n");
}

function screenMockupHtml(
  menu: MenuSpec,
  copy: ScreenPreview["uiCopy"],
  filters: Array<{ label: string; kind: UiField["kind"] }>,
  fields: Array<{ label: string; kind: UiField["kind"] }>,
  buttons: string[],
  cols: string[]
): string {
  const filterGrid = fieldTable(filters);
  const buttonRow = `<table cellpadding="0" cellspacing="6"><tr>${buttons
    .map((label, index) => actionCell(label, index === 0))
    .join("")}</tr></table>`;
  const tabs = copy.tabs.length
    ? `<table cellpadding="0" cellspacing="6"><tr>${copy.tabs
        .map((tab, index) => actionCell(tab, index === 0))
        .join("")}</tr></table>`
    : "";
  const th = cols
    .map(
      (col) =>
        `<td style="background-color:#232b38;color:#ffffff;padding:8px;font-size:12px;font-family:Segoe UI,Arial,sans-serif">${esc(col)}</td>`
    )
    .join("");
  const empty = cols
    .map(
      () =>
        `<td style="padding:8px;border-top:1px solid #e3e7ee;color:#98a2b3;font-family:Segoe UI,Arial,sans-serif">—</td>`
    )
    .join("");
  const details = fields.length
    ? `<table width="100%" cellpadding="8" cellspacing="0" style="border:1px solid #d0d5dd;background-color:#ffffff;margin-top:12px"><tr><td style="font-weight:bold;font-family:Segoe UI,Arial,sans-serif">Details</td></tr><tr><td>${fieldTable(fields)}</td></tr></table>`
    : "";
  return [
    `<table width="100%" cellpadding="12" cellspacing="0" style="border:1px solid #d0d5dd;background-color:#eef1f6">`,
    `<tr><td>`,
    `<p style="color:#667085;font-size:12px;margin:0 0 10px 0;font-family:Segoe UI,Arial,sans-serif">NCSLite / ${esc(menu.name)} · permission ${esc(menu.permission)}</p>`,
    `<table width="100%" cellpadding="10" cellspacing="0" style="border:1px solid #d0d5dd;background-color:#ffffff">`,
    `<tr><td style="font-weight:bold;font-family:Segoe UI,Arial,sans-serif">Search</td></tr>`,
    `<tr><td>${filterGrid}${buttonRow}</td></tr>`,
    `</table>`,
    `<p style="font-size:16px;font-weight:bold;font-family:Segoe UI,Arial,sans-serif;margin:12px 0 8px 0">${esc(copy.title)}</p>`,
    tabs,
    `<table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #d0d5dd;background-color:#ffffff;border-collapse:collapse"><tr>${th}</tr><tr>${empty}</tr><tr>${empty}</tr></table>`,
    details,
    `</td></tr></table>`
  ]
    .filter(Boolean)
    .join("\n");
}

function fieldTable(fields: Array<{ label: string; kind: UiField["kind"] }>): string {
  const rows = chunk(fields, 4).map((group) => {
    const labels = padCells(
      group.map(
        (field) =>
          `<td width="25%" style="font-size:12px;color:#667085;font-family:Segoe UI,Arial,sans-serif">${esc(field.label)}</td>`
      ),
      4
    );
    const controls = padCells(
      group.map((field) => controlCell(field.kind)),
      4
    );
    return `<tr>${labels}</tr><tr>${controls}</tr>`;
  });
  return `<table width="100%" cellpadding="4" cellspacing="6">${rows.join("")}</table>`;
}

function controlCell(kind: UiField["kind"]): string {
  if (kind === "check") {
    return `<td style="border:1px solid #d0d5dd;width:16px;height:16px;background-color:#ffffff">&nbsp;</td>`;
  }
  if (kind === "combo") {
    return `<td style="border:1px solid #d0d5dd;height:32px;background-color:#ffffff;color:#98a2b3;padding:6px;font-family:Segoe UI,Arial,sans-serif">Select</td>`;
  }
  return `<td style="border:1px solid #d0d5dd;height:32px;background-color:#ffffff">&nbsp;</td>`;
}

function actionCell(label: string, primary: boolean): string {
  const bg = primary ? "#2f5bea" : "#ffffff";
  const color = primary ? "#ffffff" : "#1b2430";
  return `<td style="background-color:${bg};color:${color};border:1px solid #d0d5dd;padding:6px 12px;text-align:center;font-family:Segoe UI,Arial,sans-serif">${esc(label)}</td>`;
}

function padCells(cells: string[], size: number): string {
  const extra = Array.from({ length: Math.max(0, size - cells.length) }, () => "<td>&nbsp;</td>");
  return [...cells, ...extra].join("");
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function dashboardPreview(
  menu: MenuSpec,
  copy: ScreenPreview["uiCopy"],
  filters: UiField[],
  fields: UiField[]
): string {
  const filterBlock = (filters.length ? filters : [{ label: "Search", kind: "textbox" as const }])
    .map((field) => fieldHtml(field.label, field.kind))
    .join("");
  const actionBtns = copy.buttons
    .map((label, index) => `<button type="button" class="${index === 0 ? "np-btn np-btn-primary" : "np-btn"}">${esc(label)}</button>`)
    .join("");
  const tabs = copy.tabs.length
    ? `<div class="np-tabs">${copy.tabs.map((tab, index) => `<span class="${index === 0 ? "is-on" : ""}">${esc(tab)}</span>`).join("")}</div>`
    : "";
  const cols = copy.columns.length ? copy.columns : copy.filters;
  const head = cols.map((col) => `<th>${esc(col)}</th>`).join("");
  const empty = cols.map(() => "<td>—</td>").join("");
  const details = fields.length
    ? `<div class="np-details"><h4>Details</h4><div class="np-grid">${fields.map((field) => fieldHtml(field.label, field.kind)).join("")}</div></div>`
    : "";
  return `
    <div class="nweb-preview">
      <div class="np-crumb">NCSLite / ${esc(menu.name)} · permission ${esc(menu.permission)}</div>
      <div class="np-search">
        <div class="np-search-head">Search</div>
        <div class="np-grid">${filterBlock}</div>
        <div class="np-actions">${actionBtns}</div>
      </div>
      <div class="np-toolbar">
        <h3>${esc(copy.title)}</h3>
        <div class="np-actions">${copy.buttons.filter((btn) => /export|new|save|delete/i.test(btn)).map((label) => `<button type="button" class="np-btn">${esc(label)}</button>`).join("")}</div>
      </div>
      ${tabs}
      <div class="np-table-wrap">
        <table><thead><tr>${head}</tr></thead><tbody><tr>${empty}</tr><tr>${empty}</tr></tbody></table>
      </div>
      ${details}
    </div>
  `.trim();
}

function fieldHtml(label: string, kind: UiField["kind"]): string {
  const control =
    kind === "combo"
      ? `<div class="np-input np-select">Select</div>`
      : kind === "check"
        ? `<div class="np-check"></div>`
        : `<div class="np-input"></div>`;
  return `<label class="np-field"><span>${esc(label)}</span>${control}</label>`;
}

function unique(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const key = value.trim();
    if (!key || seen.has(key.toLowerCase())) continue;
    seen.add(key.toLowerCase());
    out.push(key);
  }
  return out;
}

function esc(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const SEARCH_BUTTON = /^(search|clear|buscar|limpiar|close|cerrar|exit|salir|cancel|cancelar|print|imprimir)$/i;
const LOOKUP_LABEL = /^(id|code|client|customer|agency|program)$/i;

function modernPreviewDocument(
  menu: MenuSpec,
  copy: ScreenPreview["uiCopy"],
  filters: UiField[],
  fields: UiField[]
): string {
  const source = filters.length
    ? filters
    : [{ source: "search", label: "Search", labelEs: "Search", kind: "textbox" as const, search: true }];
  const primary = source.slice(0, 4);
  const more = source.slice(4);
  const actions = copy.buttons.filter((label) => !SEARCH_BUTTON.test(label.trim()));
  const cols = (copy.columns.length ? copy.columns : source.map((field) => field.label)).slice(0, 8);
  const tabs = copy.tabs.length
    ? `<div class="nw-tabs">${copy.tabs
        .map((tab, index) => `<span class="${index === 0 ? "is-on" : ""}">${esc(tab)}</span>`)
        .join("")}</div>`
    : "";
  const record = fields.length
    ? `<section class="nw-card">
        <h2>Selected record</h2>
        <p class="nw-note">Fields that stayed on the old form move here. The list stays a search plus a grid.</p>
        <div class="nw-filters">${fields.slice(0, 12).map((field) => modernField(field)).join("")}</div>
      </section>`
    : "";
  const moreBlock = more.length
    ? `<div class="nw-more"><div class="nw-more-title">More filters</div><div class="nw-filters">${more.map((field) => modernField(field)).join("")}</div></div>`
    : "";
  const heads = cols
    .map((col) => `<th>${esc(col)}<span class="nw-col-filter">Filter</span></th>`)
    .join("");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${esc(menu.listName)} / ${esc(menu.name)} — NWeb</title>
<style>
${MODERN_CSS}
</style>
</head>
<body>
  <p class="nw-banner">Proposed NWeb screen for «${esc(copy.title)}». Same data as NCSLite (${esc(menu.listName)} / ${esc(menu.name)}, permission ${esc(menu.permission)}). Layout follows current Invoice: collapsible Search, label beside the field, Apply / Clear, empty grid until search, export and columns. Extra old filters go under More filters.</p>
  <div class="nw-page">
    <section class="nw-card nw-search">
      <div class="nw-search-bar">
        <div class="nw-search-title">Search</div>
        <button type="button" class="nw-btn">Clear</button>
        <button type="button" class="nw-btn nw-btn-primary">Apply</button>
        <span class="nw-chevron" title="Collapse search">⌃</span>
      </div>
      <div class="nw-filters">${primary.map((field) => modernField(field)).join("")}</div>
      ${moreBlock}
    </section>
    <div class="nw-title-row">
      <div>
        <h1>${esc(copy.title)}</h1>
        ${tabs}
      </div>
      <div class="nw-actions">
        ${actions.map((label) => `<button type="button" class="nw-btn">${esc(label)}</button>`).join("")}
        <button type="button" class="nw-btn">Export Excel</button>
        <button type="button" class="nw-btn nw-icon" title="Columns">Columns</button>
      </div>
    </div>
    <section class="nw-card nw-grid">
      <table>
        <thead><tr>${heads}</tr></thead>
        <tbody><tr><td colspan="${cols.length || 1}">Generate a search to see the data</td></tr></tbody>
      </table>
    </section>
    ${record}
  </div>
</body>
</html>`;
}

function modernField(field: { label: string; kind: UiField["kind"] }): string {
  const lookup = LOOKUP_LABEL.test(field.label.trim());
  let control = `<span class="nw-input"></span>`;
  if (field.kind === "combo") control = `<span class="nw-input nw-select">Select options</span>`;
  else if (field.kind === "check") control = `<span class="nw-check"></span>`;
  else if (field.kind === "date") control = `<span class="nw-input nw-date">dd/mm/yyyy</span>`;
  else if (lookup) control = `<span class="nw-lookup"><span class="nw-input nw-id"></span><span class="nw-input"></span><span class="nw-mag">⌕</span></span>`;
  return `<label class="nw-field"><span>${esc(field.label)}</span>${control}</label>`;
}

const MODERN_CSS = `
body { margin: 0; background: #f7f8fa; color: #1b2430; font-family: "Segoe UI", Arial, sans-serif; }
.nw-banner { margin: 0; padding: 10px 20px; background: #e8f4f8; color: #24566a; font-size: 13px; }
.nw-page { display: flex; flex-direction: column; gap: 20px; padding: 20px; }
.nw-card { background: #fff; border-radius: 8px; padding: 12px 14px; }
.nw-search-bar, .nw-title-row, .nw-actions { display: flex; align-items: center; gap: 12px; }
.nw-search-title { flex: 1; font-weight: 500; }
.nw-title-row { justify-content: space-between; align-items: flex-start; }
.nw-title-row h1 { margin: 0; font-size: 22px; font-weight: 600; }
.nw-filters, .nw-more .nw-filters { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px 16px; margin-top: 12px; }
.nw-field { display: flex; align-items: center; gap: 12px; min-width: 0; }
.nw-field > span:first-child { flex: 0 0 110px; width: 110px; text-align: right; font-size: 14px; }
.nw-input { flex: 1; height: 32px; border: 1px solid lightgrey; border-radius: 6px; background: #fff; display: flex; align-items: center; padding: 0 10px; color: #98a2b3; min-width: 0; }
.nw-date { font-size: 13px; }
.nw-select::after { content: ""; }
.nw-check { width: 16px; height: 16px; border: 1px solid lightgrey; border-radius: 3px; }
.nw-lookup { display: flex; flex: 1; gap: 6px; min-width: 0; align-items: center; }
.nw-lookup .nw-id { flex: 0 0 72px; }
.nw-mag { width: 28px; height: 28px; border-radius: 6px; background: #61a5c3; color: #fff; display: flex; align-items: center; justify-content: center; }
.nw-btn { border: 1px solid #d0d5dd; background: #fff; border-radius: 6px; padding: 6px 12px; font: inherit; color: #1b2430; }
.nw-btn-primary { background: #2f5bea; color: #fff; border-color: transparent; }
.nw-icon { background: #f2f4f7; }
.nw-chevron { background: #61a5c3; color: #fff; border-radius: 6px; width: 28px; height: 28px; display: flex; align-items: center; justify-content: center; }
.nw-more { margin-top: 8px; padding-top: 8px; border-top: 1px solid #eaecf0; }
.nw-more-title { color: #667085; font-size: 12px; font-weight: 600; letter-spacing: .02em; text-transform: uppercase; }
.nw-tabs { display: flex; gap: 16px; margin-top: 8px; }
.nw-tabs span { padding-bottom: 6px; color: #667085; border-bottom: 2px solid transparent; }
.nw-tabs span.is-on { color: #2f5bea; border-bottom-color: #2f5bea; font-weight: 600; }
.nw-grid { padding: 0; overflow: auto; }
.nw-grid table { width: 100%; border-collapse: collapse; }
.nw-grid th { text-align: left; font-size: 12px; font-weight: 600; padding: 10px; border-bottom: 1px solid #eaecf0; background: #fff; }
.nw-col-filter { display: block; margin-top: 6px; height: 24px; border: 1px solid #eaecf0; border-radius: 4px; color: #98a2b3; font-weight: 400; font-size: 11px; padding: 2px 6px; }
.nw-grid td { padding: 28px 10px; text-align: center; color: #667085; }
.nw-note { margin: 0 0 8px; color: #667085; font-size: 13px; }
.nw-card h2 { margin: 0; font-size: 16px; }
`.trim();

function previewFileName(nameUrl: string): string {
  const safe = nameUrl.replace(/[^\w.-]+/g, "-") || "Screen";
  return `NCSLite-${safe}-preview.html`;
}

export function modernFileName(nameUrl: string): string {
  const safe = nameUrl.replace(/[^\w.-]+/g, "-") || "Screen";
  return `NCSLite-${safe}-nweb.html`;
}

export function previewAttachmentFromPayload(payload: Record<string, unknown>): { fileName: string; html: string } | null {
  const ui = typeof payload.previewUiHtml === "string" ? payload.previewUiHtml.trim() : "";
  const menu = payload.menuSpec && typeof payload.menuSpec === "object" ? (payload.menuSpec as MenuSpec) : null;
  if (!ui || !menu?.nameUrl) return null;
  return {
    fileName: typeof payload.previewFileName === "string" && payload.previewFileName.trim()
      ? payload.previewFileName.trim()
      : previewFileName(menu.nameUrl),
    html: wrapPreviewDocument(menu, ui)
  };
}

export function previewAttachmentsFromPayload(payload: Record<string, unknown>): Array<{ fileName: string; html: string }> {
  const files: Array<{ fileName: string; html: string }> = [];
  const current = previewAttachmentFromPayload(payload);
  if (current) files.push(current);
  const modern = typeof payload.modernPreviewHtml === "string" ? payload.modernPreviewHtml.trim() : "";
  const menu = payload.menuSpec && typeof payload.menuSpec === "object" ? (payload.menuSpec as MenuSpec) : null;
  if (modern && menu?.nameUrl) {
    files.push({
      fileName: typeof payload.modernFileName === "string" && payload.modernFileName.trim()
        ? payload.modernFileName.trim()
        : modernFileName(menu.nameUrl),
      html: modern
    });
  }
  return files;
}

export function wrapPreviewDocument(menu: MenuSpec, previewUiHtml: string): string {
  return [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8"/>',
    '<meta name="viewport" content="width=device-width, initial-scale=1"/>',
    `<title>${esc(menu.listName)} / ${esc(menu.name)}</title>`,
    `<style>${PREVIEW_FILE_CSS}</style>`,
    "</head>",
    "<body>",
    previewUiHtml,
    "</body>",
    "</html>"
  ].join("\n");
}

const PREVIEW_FILE_CSS = `
html, body { margin: 0; background: #f4f6fa; color: #1b2430; font-family: "Segoe UI", Arial, sans-serif; }
body { padding: 20px; }
.nweb-preview { background: #eef1f6; color: #1b2430; border: 1px solid #d0d5dd; border-radius: 10px; padding: 14px; font-size: 13px; }
.nweb-preview .np-crumb { color: #667085; font-size: 12px; margin-bottom: 10px; }
.nweb-preview .np-search, .nweb-preview .np-details { background: #fff; border: 1px solid #d0d5dd; border-radius: 8px; padding: 12px; margin-bottom: 12px; }
.nweb-preview .np-search-head, .nweb-preview .np-details h4 { font-weight: 600; margin: 0 0 10px; }
.nweb-preview .np-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.nweb-preview .np-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.nweb-preview .np-field span { color: #667085; font-size: 12px; }
.nweb-preview .np-input, .nweb-preview .np-select { height: 32px; border: 1px solid #d0d5dd; border-radius: 4px; background: #fff; }
.nweb-preview .np-check { width: 16px; height: 16px; border: 1px solid #d0d5dd; border-radius: 3px; background: #fff; }
.nweb-preview .np-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.nweb-preview .np-btn { border: 1px solid #d0d5dd; background: #fff; border-radius: 6px; padding: 6px 12px; font: inherit; color: #1b2430; }
.nweb-preview .np-btn-primary { background: #2f5bea; color: #fff; border-color: transparent; }
.nweb-preview .np-toolbar { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin: 8px 0; }
.nweb-preview .np-toolbar h3 { margin: 0; font-size: 1.1rem; }
.nweb-preview .np-tabs { display: flex; gap: 8px; margin-bottom: 8px; }
.nweb-preview .np-tabs span { padding: 4px 10px; border-radius: 999px; background: #fff; border: 1px solid #d0d5dd; }
.nweb-preview .np-tabs span.is-on { background: #2f5bea; color: #fff; border-color: transparent; }
.nweb-preview .np-table-wrap { overflow: auto; background: #fff; border: 1px solid #d0d5dd; border-radius: 8px; }
.nweb-preview table { width: 100%; border-collapse: collapse; }
.nweb-preview th { background: #232b38; color: #fff; font-size: 12px; padding: 8px; text-align: left; }
.nweb-preview td { padding: 8px; border-top: 1px solid #e3e7ee; color: #98a2b3; }
`.trim();

export { toEnglish, toPascalCase };
