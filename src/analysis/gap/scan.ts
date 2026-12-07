import type { AppConfig } from "../../config/types.ts";
import type { Db } from "../../storage/db.ts";
import { all, get, run } from "../../storage/db.ts";
import { nowIso } from "../../domain/time.ts";
import { resolveGapContext } from "./context.ts";
import { parseNcsliteMenu } from "./ncslite-menu.ts";
import { parseNwebScreens } from "./nweb-screens.ts";
import { extractScreenSps } from "./sp-extract.ts";
import { isDone, matchScreen } from "./match.ts";
import { slugify } from "./normalize.ts";
import type { GapItemView, GapScanSummary, GapStatus, NwebScreen, ScreenSp } from "./types.ts";

export function scanGap(db: Db, config: AppConfig): { ok: true; summary: GapScanSummary; items: GapItemView[] } {
  const ctx = resolveGapContext(config);
  const ncsliteScreens = parseNcsliteMenu(ctx.ncslite.localPath);
  const nwebScreens = parseNwebScreens(ctx.frontend.localPath);
  const scanId = `gap-${Date.now()}`;
  const createdAt = nowIso();
  const matchedNweb = new Set<string>();

  run(db, "DELETE FROM gap_scans");
  run(
    db,
    "INSERT INTO gap_scans(id, created_at, ncslite_sha, frontend_sha, backend_sha, payload_json) VALUES (?, ?, ?, ?, ?, ?)",
    scanId,
    createdAt,
    ctx.ncslite.sha,
    ctx.frontend.sha,
    ctx.backend.sha,
    JSON.stringify({
      ncsliteCount: ncsliteScreens.length,
      nwebCount: nwebScreens.length,
      iterationPath: ctx.gap.iterationPath,
      team: ctx.gap.team
    })
  );

  const keep = all<{
    id: string;
    story_azure_id: number | null;
    be_azure_id: number | null;
    fe_azure_id: number | null;
    review_status: string;
    publish_status: string;
    override_status: string | null;
    story_payload_json: string | null;
    be_payload_json: string | null;
    fe_payload_json: string | null;
  }>(
    db,
    `SELECT id, story_azure_id, be_azure_id, fe_azure_id, review_status, publish_status, override_status,
            story_payload_json, be_payload_json, fe_payload_json
     FROM gap_items`
  );
  const previous = new Map(keep.map((row) => [row.id, row]));
  const seen = new Set<string>();

  for (const screen of ncsliteScreens) {
    const matches = matchScreen(screen, nwebScreens);
    for (const hit of matches) matchedNweb.add(hit.nweb.id);
    const sps = extractScreenSps(ctx.ncslite.localPath, screen);
    const computed: GapStatus = isDone(matches) ? "done" : "missing";
    const prev = previous.get(screen.id);
    const status = (prev?.override_status as GapStatus | null) || computed;
    upsertItem(db, {
      id: screen.id,
      scanId,
      status,
      module: screen.module,
      screen: screen.screen,
      menuPath: screen.menuPath,
      formName: screen.formName,
      formPath: screen.formPath,
      nweb: matches.map((hit) => ({ ...hit.nweb, score: hit.score, reason: hit.reason })),
      sps,
      prev,
      azureHint: findExistingStory(db, config, ctx.gap.iterationPath, screen.screen, screen.id)
    });
    seen.add(screen.id);
  }

  for (const nweb of nwebScreens) {
    if (matchedNweb.has(nweb.id)) continue;
    const id = `extra-${slugify(nweb.path || nweb.screen)}`;
    if (seen.has(id)) continue;
    const prev = previous.get(id);
    upsertItem(db, {
      id,
      scanId,
      status: "extra",
      module: nweb.module,
      screen: nweb.screen,
      menuPath: nweb.path,
      formName: null,
      formPath: null,
      nweb: [nweb],
      sps: [],
      prev
    });
    seen.add(id);
  }

  for (const row of keep) {
    if (!seen.has(row.id) && row.story_azure_id) continue;
    if (!seen.has(row.id)) run(db, "DELETE FROM gap_items WHERE id = ? AND story_azure_id IS NULL", row.id);
  }

  return { ok: true, summary: gapSummary(db, config), items: listGapItems(db) };
}

const GAP_LIST_COLUMNS = `id, status, module, screen, menu_path, form_name, form_path, nweb_json, sps_json,
  story_azure_id, be_azure_id, fe_azure_id, review_status, publish_status, override_status,
  CASE WHEN story_payload_json IS NOT NULL THEN '1' END AS story_payload_json`;

export function listGapItems(db: Db, status?: string): GapItemView[] {
  const rows = status
    ? all<GapRow>(db, `SELECT ${GAP_LIST_COLUMNS} FROM gap_items WHERE status = ? ORDER BY module, screen`, status)
    : all<GapRow>(
        db,
        `SELECT ${GAP_LIST_COLUMNS} FROM gap_items ORDER BY CASE status WHEN 'missing' THEN 0 WHEN 'done' THEN 1 ELSE 2 END, module, screen`
      );
  return rows.map(toView);
}

export function gapSummary(db: Db, config: AppConfig): GapScanSummary {
  const scan = get<{
    id: string;
    created_at: string;
    ncslite_sha: string | null;
    frontend_sha: string | null;
    backend_sha: string | null;
    payload_json: string;
  }>(db, "SELECT * FROM gap_scans ORDER BY created_at DESC LIMIT 1");
  const counts = all<{ status: string; n: number }>(db, "SELECT status, COUNT(*) AS n FROM gap_items GROUP BY status");
  const byStatus = Object.fromEntries(counts.map((row) => [row.status, Number(row.n)]));
  const prepared = get<{ n: number }>(db, "SELECT COUNT(*) AS n FROM gap_items WHERE story_payload_json IS NOT NULL AND status = 'missing'");
  const approved = get<{ n: number }>(
    db,
    "SELECT COUNT(*) AS n FROM gap_items WHERE status = 'missing' AND review_status = 'approved'"
  );
  const published = get<{ n: number }>(db, "SELECT COUNT(*) AS n FROM gap_items WHERE story_azure_id IS NOT NULL");
  let repos: GapScanSummary["repos"] = {
    ncslite: { path: "", available: false, sha: scan?.ncslite_sha ?? null },
    frontend: { path: "", available: false, sha: scan?.frontend_sha ?? null },
    backend: { path: "", available: false, sha: scan?.backend_sha ?? null }
  };
  let warning: string | null = scan ? null : "Todavía no hay un scan. Ejecutá Comparar pantallas.";
  let iterationPath = config.gapMigration?.iterationPath ?? null;
  let team = config.gapMigration?.team ?? null;
  try {
    const ctx = resolveGapContext(config);
    repos = {
      ncslite: { path: ctx.ncslite.localPath, available: ctx.ncslite.available, sha: ctx.ncslite.sha, error: ctx.ncslite.error },
      frontend: { path: ctx.frontend.localPath, available: ctx.frontend.available, sha: ctx.frontend.sha, error: ctx.frontend.error },
      backend: { path: ctx.backend.localPath, available: ctx.backend.available, sha: ctx.backend.sha, error: ctx.backend.error }
    };
    warning = ctx.warning ?? warning;
    iterationPath = ctx.gap.iterationPath;
    team = ctx.gap.team;
  } catch (error) {
    warning = error instanceof Error ? error.message : String(error);
  }
  return {
    scanId: scan?.id ?? "",
    createdAt: scan?.created_at ?? "",
    ncsliteCount: Number(byStatus.missing ?? 0) + Number(byStatus.done ?? 0),
    nwebCount: Number(byStatus.done ?? 0) + Number(byStatus.extra ?? 0),
    missing: Number(byStatus.missing ?? 0),
    done: Number(byStatus.done ?? 0),
    extra: Number(byStatus.extra ?? 0),
    prepared: Number(prepared?.n ?? 0),
    approved: Number(approved?.n ?? 0),
    published: Number(published?.n ?? 0),
    repos,
    iterationPath,
    team,
    warning
  };
}

export function getGapItem(db: Db, id: string): (GapItemView & { story?: Record<string, unknown>; be?: Record<string, unknown>; fe?: Record<string, unknown> }) | undefined {
  const row = get<GapRow & { story_payload_json: string | null; be_payload_json: string | null; fe_payload_json: string | null }>(
    db,
    "SELECT * FROM gap_items WHERE id = ?",
    id
  );
  if (!row) return undefined;
  return {
    ...toView(row),
    story: parseJson(row.story_payload_json, null) ?? undefined,
    be: parseJson(row.be_payload_json, null) ?? undefined,
    fe: parseJson(row.fe_payload_json, null) ?? undefined
  };
}

export function overrideGapItem(db: Db, id: string, status: GapStatus | null): GapItemView {
  const row = get<GapRow>(db, "SELECT * FROM gap_items WHERE id = ?", id);
  if (!row) throw new Error(`Pantalla no encontrada: ${id}`);
  run(
    db,
    "UPDATE gap_items SET override_status = ?, status = COALESCE(?, status), updated_at = ? WHERE id = ?",
    status,
    status,
    nowIso(),
    id
  );
  return toView(get<GapRow>(db, "SELECT * FROM gap_items WHERE id = ?", id)!);
}

function upsertItem(
  db: Db,
  input: {
    id: string;
    scanId: string;
    status: GapStatus;
    module: string | null;
    screen: string | null;
    menuPath: string | null;
    formName: string | null;
    formPath: string | null;
    nweb: unknown;
    sps: ScreenSp[];
    prev?: {
      story_azure_id: number | null;
      be_azure_id: number | null;
      fe_azure_id: number | null;
      review_status: string;
      publish_status: string;
      override_status: string | null;
      story_payload_json: string | null;
      be_payload_json: string | null;
      fe_payload_json: string | null;
    };
    azureHint?: number | null;
  }
): void {
  run(
    db,
    `INSERT INTO gap_items(
       id, scan_id, status, module, screen, menu_path, form_name, form_path, nweb_json, sps_json,
       story_payload_json, be_payload_json, fe_payload_json, story_azure_id, be_azure_id, fe_azure_id,
       review_status, publish_status, override_status, idempotency_key, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       scan_id=excluded.scan_id,
       status=excluded.status,
       module=excluded.module,
       screen=excluded.screen,
       menu_path=excluded.menu_path,
       form_name=excluded.form_name,
       form_path=excluded.form_path,
       nweb_json=excluded.nweb_json,
       sps_json=excluded.sps_json,
       story_azure_id=COALESCE(gap_items.story_azure_id, excluded.story_azure_id),
       be_azure_id=COALESCE(gap_items.be_azure_id, excluded.be_azure_id),
       fe_azure_id=COALESCE(gap_items.fe_azure_id, excluded.fe_azure_id),
       story_payload_json=COALESCE(gap_items.story_payload_json, excluded.story_payload_json),
       be_payload_json=COALESCE(gap_items.be_payload_json, excluded.be_payload_json),
       fe_payload_json=COALESCE(gap_items.fe_payload_json, excluded.fe_payload_json),
       review_status=gap_items.review_status,
       publish_status=gap_items.publish_status,
       override_status=COALESCE(excluded.override_status, gap_items.override_status),
       updated_at=excluded.updated_at`,
    input.id,
    input.scanId,
    input.status,
    input.module,
    input.screen,
    input.menuPath,
    input.formName,
    input.formPath,
    JSON.stringify(input.nweb),
    JSON.stringify(input.sps),
    input.prev?.story_payload_json ?? null,
    input.prev?.be_payload_json ?? null,
    input.prev?.fe_payload_json ?? null,
    input.prev?.story_azure_id ?? input.azureHint ?? null,
    input.prev?.be_azure_id ?? null,
    input.prev?.fe_azure_id ?? null,
    input.prev?.review_status ?? "pending",
    input.prev?.publish_status ?? "local",
    input.prev?.override_status ?? null,
    `gap:${input.id}:story:v1`,
    nowIso()
  );
}

function findExistingStory(db: Db, _config: AppConfig, iterationPath: string, screen: string, gapId: string): number | null {
  const tag = `%tlc-gap-${gapId.replace(/^ncsl-/, "")}%`;
  const byTag = get<{ azure_id: number }>(
    db,
    "SELECT azure_id FROM work_items WHERE iteration_id = ? AND type != 'Task' AND IFNULL(tags,'') LIKE ? LIMIT 1",
    iterationPath,
    tag
  );
  if (byTag) return byTag.azure_id;
  const byTitle = get<{ azure_id: number }>(
    db,
    "SELECT azure_id FROM work_items WHERE iteration_id = ? AND type != 'Task' AND title LIKE ? LIMIT 1",
    iterationPath,
    `%${screen}%`
  );
  return byTitle?.azure_id ?? null;
}

interface GapRow {
  id: string;
  status: GapStatus;
  module: string | null;
  screen: string | null;
  menu_path: string | null;
  form_name: string | null;
  form_path: string | null;
  nweb_json: string | null;
  sps_json: string | null;
  story_payload_json: string | null;
  story_azure_id: number | null;
  be_azure_id: number | null;
  fe_azure_id: number | null;
  review_status: GapItemView["reviewStatus"];
  publish_status: string;
  override_status: GapStatus | null;
}

function toView(row: GapRow): GapItemView {
  const nweb = parseJson<NwebScreen[]>(row.nweb_json, []);
  const first = nweb[0] as (NwebScreen & { reason?: string }) | undefined;
  return {
    id: row.id,
    status: row.status,
    module: row.module,
    screen: row.screen,
    menuPath: row.menu_path,
    formName: row.form_name,
    formPath: row.form_path,
    nweb,
    matchReason: first?.reason ?? null,
    sps: parseJson<ScreenSp[]>(row.sps_json, []),
    storyAzureId: row.story_azure_id,
    beAzureId: row.be_azure_id,
    feAzureId: row.fe_azure_id,
    reviewStatus: row.review_status,
    publishStatus: row.publish_status,
    overrideStatus: row.override_status,
    prepared: Boolean(row.story_payload_json),
    title: row.screen
  };
}

function parseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
