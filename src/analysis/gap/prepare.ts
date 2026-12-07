import type { AppConfig } from "../../config/types.ts";
import type { Db } from "../../storage/db.ts";
import { all, get, run } from "../../storage/db.ts";
import { nowIso } from "../../domain/time.ts";
import { inspectRepo } from "../../adapters/git/repos.ts";
import { toEnglish, toKebab } from "./en.ts";
import { loadFormLayout } from "./form-layout.ts";
import { buildScreenPreview } from "./preview.ts";
import { listGapItems } from "./scan.ts";
import type { GapItemView, ScreenSp } from "./types.ts";

const FE_PATTERN = "src/components/mediatracker/pages/reports/Invoice/dataApiRequest.js";
const FE_MENU = "src/utils/menuOptionsConfig.js";
const FE_LEFTBAR = "src/components/mediatracker/LeftBar.js";
const FE_PAGE_HELPER = "src/utils/pageHelper.js";
const FE_PAGES_INDEX = "src/components/mediatracker/pages/index.js";
const BE_CONTROLLER = "Controllers/ReporteController.cs";
const BE_DTO = "DTO/ReporteInvoiceConsultaRequestDTO.cs";
const BE_RESPONSE = "Models/Response.cs";

export function prepareGapItems(db: Db, config: AppConfig, ids?: string[]): { ok: true; prepared: number; items: GapItemView[] } {
  const selected = ids?.length
    ? ids
    : all<{ id: string }>(db, "SELECT id FROM gap_items WHERE status = 'missing'").map((row) => row.id);
  const fe = config.repositories.find((repo) => repo.role === "frontend");
  const be = config.repositories.find((repo) => repo.role === "backend");
  const ncslite = config.repositories.find((repo) => repo.role === "legacy" || repo.repoId === (config.gapMigration?.sourceRepoId || "ncslite"));
  const feSnap = fe ? inspectRepo(fe.repoId, fe.localPath, fe.baseRef) : null;
  const beSnap = be ? inspectRepo(be.repoId, be.localPath, be.baseRef) : null;
  let prepared = 0;
  for (const id of selected) {
    const row = get<RawGap>(db, "SELECT * FROM gap_items WHERE id = ?", id);
    if (!row || row.status !== "missing") continue;
    const sps = parseJson<ScreenSp[]>(row.sps_json, []);
    const screenEs = row.screen || "pantalla";
    const layout = ncslite?.localPath ? loadFormLayout(ncslite.localPath, row.form_path) : null;
    const preview = buildScreenPreview({
      screen: screenEs,
      menuPath: row.menu_path,
      formName: row.form_name,
      layout,
      sps
    });
    const routeBase = `api/${toKebab(preview.screenEn)}`;
    const story = storyPayload(row, sps, routeBase, config, preview);
    const beDraft = layerPayload("BE", row, sps, routeBase, beSnap, be?.repoId ?? "backend", be?.baseRef ?? "sandbox", preview);
    const feDraft = layerPayload("FE", row, sps, routeBase, feSnap, fe?.repoId ?? "frontend", fe?.baseRef ?? "sandbox", preview);
    run(
      db,
      `UPDATE gap_items
       SET story_payload_json = ?, be_payload_json = ?, fe_payload_json = ?, review_status = CASE WHEN review_status = 'rejected' THEN 'pending' ELSE review_status END, updated_at = ?
       WHERE id = ?`,
      JSON.stringify(story),
      JSON.stringify(beDraft),
      JSON.stringify(feDraft),
      nowIso(),
      id
    );
    prepared += 1;
  }
  return { ok: true, prepared, items: listGapItems(db, "missing") };
}

export function reviewGapItem(db: Db, id: string, status: "pending" | "approved" | "rejected"): GapItemView {
  const row = get<{ id: string }>(db, "SELECT id FROM gap_items WHERE id = ?", id);
  if (!row) throw new Error(`Pantalla no encontrada: ${id}`);
  run(db, "UPDATE gap_items SET review_status = ?, updated_at = ? WHERE id = ?", status, nowIso(), id);
  return listGapItems(db).find((item) => item.id === id)!;
}

export function reviewGapItems(
  db: Db,
  status: "pending" | "approved" | "rejected",
  ids?: string[]
): { ok: true; reviewed: number; items: GapItemView[] } {
  const selected = ids?.length
    ? ids
    : all<{ id: string }>(
        db,
        "SELECT id FROM gap_items WHERE status = 'missing' AND story_payload_json IS NOT NULL"
      ).map((row) => row.id);
  let reviewed = 0;
  for (const id of selected) {
    const row = get<RawGap>(db, "SELECT * FROM gap_items WHERE id = ?", id);
    if (!row || row.status !== "missing" || !row.story_payload_json) continue;
    run(db, "UPDATE gap_items SET review_status = ?, updated_at = ? WHERE id = ?", status, nowIso(), id);
    reviewed += 1;
  }
  return { ok: true, reviewed, items: listGapItems(db, "missing") };
}

function storyPayload(
  row: RawGap,
  sps: ScreenSp[],
  routeBase: string,
  config: AppConfig,
  preview: ReturnType<typeof buildScreenPreview>
): Record<string, unknown> {
  const screenEn = preview.screenEn;
  const ac = [
    `NWeb has the screen «${screenEn}» (NCSLite: ${row.menu_path}) under the NCSLite left-bar menu, permission NCSL.`,
    "All visible UI copy (title, filters, buttons, columns, tabs) is English even if NCSLite is Spanish. DTO/SP param names stay as in NCSLite.",
    "Consulta and, if needed, create/edit use POST + DTO. Combos without a body may stay on GET.",
    sps.length
      ? `Reuse NCSLite stored procedures: ${sps.map((sp) => sp.name).join(", ")}. Do not create new SPs.`
      : "No SP found on the NCSLite form; confirm the contract before implementing.",
    "Frontend: menuOptionsConfigNcslite + pageHelper + Invoice/v2 (axiosApi, api.post, data.model / data.message.success).",
    "Backend: existing module controller/DTO/model, currentStoredProc, Response<T>."
  ];
  return {
    layer: "STORY",
    title: `Migrate to NWeb: ${screenEn}`,
    screen: screenEn,
    screenEs: row.screen,
    module: toEnglish(row.module || "") || row.module,
    objetivo: `Migrate ${row.menu_path} from NCSLite to NWeb as «${screenEn}», reusing existing SPs and the current NWeb Invoice pattern.`,
    expected: ac.join(" "),
    acceptanceCriteria: ac,
    contratoApi: contratoApi(sps, routeBase, false),
    files: [
      row.form_path,
      ...(sps.map((sp) => sp.file)),
      FE_MENU,
      FE_LEFTBAR,
      FE_PAGE_HELPER,
      FE_PATTERN,
      BE_CONTROLLER,
      BE_DTO
    ].filter(Boolean),
    dod: ["Screen usable in NWeb under NCSLite / NCSL", "English UI copy", "Same SPs as NCSLite", "FE and BE subtasks published"],
    iterationPath: config.gapMigration?.iterationPath,
    formName: row.form_name,
    menuPath: row.menu_path,
    menuSpec: preview.menuSpec,
    uiCopy: preview.uiCopy,
    previewHtml: preview.previewHtml,
    previewFileName: preview.previewFileName,
    modernFileName: preview.modernFileName
  };
}

function layerPayload(
  layer: "BE" | "FE",
  row: RawGap,
  sps: ScreenSp[],
  routeBase: string,
  snap: { repoId: string; sha: string | null; baseRef: string } | null,
  repoId: string,
  baseRef: string,
  preview: ReturnType<typeof buildScreenPreview>
): Record<string, unknown> {
  const screenEn = preview.screenEn;
  const isBe = layer === "BE";
  const menu = preview.menuSpec;
  return {
    id: `gap-${row.id}-${layer.toLowerCase()}`,
    idempotencyKey: `gap:${row.id}:layer:${layer}:v1`,
    layer,
    title: `${layer}: ${isBe ? "implement existing contract/API" : "implement screen from HTML preview"} — ${screenEn}`,
    assignedTo: null,
    assignment: "UNASSIGNED",
    objetivo: isBe
      ? `Expose the ${row.menu_path} contract on NWebCore using NCSLite SPs. Zero front.`
      : `Build the NWeb screen «${screenEn}» from the HTML preview (NCSLite layout + Invoice look). English UI. Menu NCSLite / ${menu.name} with permission NCSL.`,
    expected: isBe
      ? "POST + DTO, Response<T>, currentStoredProc, same column aliases as the SP."
      : "English UI matching the preview. Accordion NCSLite + submenu + permission NCSL. axiosApi, api.post, typed body, data.model / data.message.success.",
    repo: repoId,
    blocked: sps.length === 0,
    contract: sps.length ? sps.map((sp) => sp.name).join(", ") : "SP UNKNOWN: no Ready",
    contratoApi: contratoApi(sps, routeBase, isBe),
    files: isBe
      ? [BE_CONTROLLER, BE_DTO, BE_RESPONSE, ...sps.map((sp) => sp.file)]
      : [FE_MENU, FE_LEFTBAR, FE_PAGE_HELPER, FE_PAGES_INDEX, FE_PATTERN, `${menu.folder}/`],
    pasos: isBe
      ? [
          "Copy the ReporteController POST + DTO pattern (no GET querystring for filtered lists).",
          "Put the NCSLite SPs on the model with currentStoredProc / addSqlParameter / readDB or impactDB.",
          "Map SELECT aliases to the DTO. User from HttpContext.Items, not in the DTO."
        ]
      : [
          `Create accordion NCSLite in menuOptionsConfig.js (menuOptionsConfigNcslite) if it does not exist, mount it in LeftBar.js, and add submenu "${menu.name}" (nameUrl ${menu.nameUrl}). Permission code NCSL: isDisabled: !permissions.includes("NCSL").`,
          `Register the page in pageHelper.js as path "${menu.pageHelperPath}" and export ${menu.component} from pages/index.js.`,
          `Build ${menu.folder}/ like Invoice/v2 (Box, collapsible Search, Apply/Clear, label beside the control, Table with column filters, Export Excel, column settings). Follow the attached ${preview.modernFileName}. ${preview.previewFileName} is only the old NCSLite layout. Keep the same fields; extra filters go under More filters and edit fields into the selected-record card. English UI. DTO names stay as in NCSLite.`,
          "Do not copy WinForms and do not invent GET with query for filters."
        ],
    dod: isBe
      ? ["Criterios comprobables", "Mismo contrato FE/BE", "Sin secretos"]
      : ["English UI matches the preview", "Menu NCSLite + permission NCSL", "Same FE/BE contract", "No secrets"],
    base: { repo: repoId, ref: snap?.baseRef ?? baseRef, sha: snap?.sha ?? "unknown" },
    sourceContext: [],
    menuPath: row.menu_path,
    formName: row.form_name,
    screenEn,
    screenEs: row.screen,
    menuSpec: isBe ? undefined : menu,
    uiCopy: isBe ? undefined : preview.uiCopy,
    menuSnippet: isBe ? undefined : preview.menuSnippet,
    pageHelperSnippet: isBe ? undefined : preview.pageHelperSnippet,
    previewHtml: isBe ? undefined : preview.previewHtml,
    previewUiHtml: isBe ? undefined : preview.previewUiHtml,
    previewFileName: isBe ? undefined : preview.previewFileName,
    modernPreviewHtml: isBe ? undefined : preview.modernPreviewHtml,
    modernFileName: isBe ? undefined : preview.modernFileName
  };
}

function contratoApi(sps: ScreenSp[], routeBase: string, hideFront: boolean): Array<Record<string, unknown>> {
  if (!sps.length) return [];
  const lectura = sps.filter((sp) => sp.usage !== "envio");
  const envio = sps.filter((sp) => sp.usage === "envio");
  const groups = [
    ...lectura.map((sp) => ({ sp, method: "POST", route: `${routeBase}/consulta`, action: "consulta" })),
    ...envio.map((sp) => ({ sp, method: "POST", route: `${routeBase}/guardar`, action: "guardar" }))
  ];
  const seen = new Set<string>();
  const out: Array<Record<string, unknown>> = [];
  for (const item of groups) {
    const key = `${item.method} ${item.route} ${item.sp.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const dto = item.sp.params.length
      ? item.sp.params.map((param) => `${param}: string | number | null`).join("\n")
      : "filtros: campos de la pantalla";
    out.push({
      method: item.method,
      route: item.route,
      ejemplo: hideFront ? `${BE_CONTROLLER} · ${BE_DTO}` : FE_PATTERN,
      sp: item.sp.name,
      requestDto: dto,
      responseDto: "Response<T> → { model, message.success }. Columnas = alias del SELECT del SP.",
      map: `${item.sp.file}: parámetros ${item.sp.params.join(", ") || "—"}. Alias del SELECT = nombre de columna del DataRow. UI labels are English; DTO keys stay as SP params.`,
      frontCall: hideFront
        ? ""
        : `const api = await axiosApi();\nconst { data } = await api.post("${item.route.replace(/^api\//, "")}", body);\nif (!data.message.success) { /* error */ }\nreturn data.model;`
    });
  }
  return out;
}

interface RawGap {
  id: string;
  status: string;
  module: string | null;
  screen: string | null;
  menu_path: string | null;
  form_name: string | null;
  form_path: string | null;
  sps_json: string | null;
}

function parseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
