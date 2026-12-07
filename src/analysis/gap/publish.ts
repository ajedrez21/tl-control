import type { AppConfig } from "../../config/types.ts";
import type { Db } from "../../storage/db.ts";
import { all, run } from "../../storage/db.ts";
import { azurePat } from "../../config/load.ts";
import { AzureDevOpsClient, persistWorkItems } from "../../adapters/azure/client.ts";
import { FetchHttpClient } from "../../adapters/http.ts";
import { azureDescriptionFromPayload } from "../story.ts";
import { previewAttachmentsFromPayload } from "./preview.ts";
import { publishTag } from "../../cli/publish.ts";
import { nowIso } from "../../domain/time.ts";
import { resolveGapContext } from "./context.ts";
import { listGapItems } from "./scan.ts";
import type { GapItemView } from "./types.ts";

export interface GapPublishResult {
  ok: boolean;
  published: boolean;
  created: Array<{ gapId: string; storyAzureId: number; beAzureId: number | null; feAzureId: number | null; reused: boolean }>;
  reason: string;
  items: GapItemView[];
}

export async function publishGapItems(
  db: Db,
  config: AppConfig,
  confirm: boolean,
  ids?: string[]
): Promise<GapPublishResult> {
  const ctx = resolveGapContext(config);
  const pending = ids?.length
    ? all<{ id: string; n: number }>(
        db,
        `SELECT COUNT(*) AS n FROM gap_items WHERE status = 'missing' AND review_status = 'approved' AND story_payload_json IS NOT NULL AND id IN (${ids.map(() => "?").join(",")})`,
        ...ids
      )
    : all<{ n: number }>(
        db,
        "SELECT COUNT(*) AS n FROM gap_items WHERE status = 'missing' AND review_status = 'approved' AND story_payload_json IS NOT NULL"
      );
  const pendingCount = Number(pending[0]?.n ?? 0);

  if (!pendingCount) {
    return { ok: true, published: false, created: [], reason: "No hay pantallas faltantes aprobadas para publicar.", items: listGapItems(db) };
  }
  if (!confirm) {
    const pat = azurePat();
    return {
      ok: true,
      published: false,
      created: [],
      reason: [
        `Se van a crear ${pendingCount} User Stories con subtareas FE y BE en ${ctx.gap.iterationPath} (team ${ctx.gap.team}).`,
        "Puede tardar varios minutos; no cierres el dashboard.",
        pat ? "" : "Falta PAT de Azure: no se va a poder escribir."
      ]
        .filter(Boolean)
        .join(" "),
      items: []
    };
  }
  if (!config.azure.writes.enabled) {
    return {
      ok: true,
      published: false,
      created: [],
      reason: "writes.enabled=false. No se escribe Azure; los borradores quedan locales.",
      items: listGapItems(db)
    };
  }
  const pat = azurePat();
  if (!pat) {
    return { ok: false, published: false, created: [], reason: "Sin PAT de Azure.", items: listGapItems(db) };
  }

  const rows = (
    ids?.length
      ? all<GapDraftRow>(db, `SELECT * FROM gap_items WHERE id IN (${ids.map(() => "?").join(",")})`, ...ids)
      : all<GapDraftRow>(db, "SELECT * FROM gap_items WHERE status = 'missing' AND review_status = 'approved'")
  ).filter((row) => row.story_payload_json);

  const azure = new AzureDevOpsClient(config, new FetchHttpClient(), { pat });
  const created: GapPublishResult["created"] = [];
  const errors: string[] = [];
  process.stdout.write(`[tl-control] gap-publish inicio: ${rows.length} pantallas → ${ctx.gap.iterationPath}\n`);

  for (const [index, row] of rows.entries()) {
    try {
      process.stdout.write(`[tl-control] gap-publish ${index + 1}/${rows.length} ${row.screen ?? row.id}\n`);
      const storyPayload = parsePayload(row.story_payload_json);
      const bePayload = parsePayload(row.be_payload_json);
      const fePayload = parsePayload(row.fe_payload_json);
      const storyHtml = storyDescription(storyPayload, row);
      const story = row.story_azure_id
        ? {
            item: await azure.updateWorkItemFields(row.story_azure_id, { "System.Description": storyHtml }),
            reused: true
          }
        : await azure.createWorkItem({
            type: config.azure.workItemTypes.story || "User Story",
            title: String(storyPayload.title || `Migrar a NWeb: ${row.screen}`),
            description: storyHtml,
            iterationPath: ctx.gap.iterationPath,
            areaPath: ctx.gap.areaPath || config.azure.areaPath,
            assignedTo: null,
            tag: publishTag(row.idempotency_key || `gap:${row.id}:story:v1`),
            extraFields: acceptanceFields(config, storyPayload),
            skipTagLookup: true
          });
      if ("fields" in story.item) persistWorkItems(db, config, [story.item], `gap-publish-${story.item.id}`);
      run(
        db,
        "UPDATE gap_items SET story_azure_id = ?, updated_at = ? WHERE id = ?",
        story.item.id,
        nowIso(),
        row.id
      );

      const be = row.be_azure_id
        ? { item: { id: row.be_azure_id } }
        : bePayload
          ? await azure.createChildWorkItem({
              type: config.azure.workItemTypes.task || "Task",
              parentAzureId: story.item.id,
              title: String(bePayload.title || `BE: ${row.screen}`),
              description: azureDescriptionFromPayload(bePayload),
              iterationPath: ctx.gap.iterationPath,
              areaPath: ctx.gap.areaPath || config.azure.areaPath,
              assignedTo: null,
              tag: publishTag(`gap:${row.id}:layer:BE:v1`),
              skipTagLookup: true
            })
          : null;
      const feHtml = fePayload ? azureDescriptionFromPayload(fePayload) : "";
      const fe = row.fe_azure_id
        ? { item: await azure.updateWorkItemFields(row.fe_azure_id, { "System.Description": feHtml }) }
        : fePayload
          ? await azure.createChildWorkItem({
              type: config.azure.workItemTypes.task || "Task",
              parentAzureId: story.item.id,
              title: String(fePayload.title || `FE: ${row.screen}`),
              description: feHtml,
              iterationPath: ctx.gap.iterationPath,
              areaPath: ctx.gap.areaPath || config.azure.areaPath,
              assignedTo: null,
              tag: publishTag(`gap:${row.id}:layer:FE:v1`),
              skipTagLookup: true
            })
          : null;
      if (be && "fields" in be.item) persistWorkItems(db, config, [be.item], `gap-publish-${be.item.id}`);
      if (fe && "fields" in fe.item) persistWorkItems(db, config, [fe.item], `gap-publish-${fe.item.id}`);
      const targets = [story.item.id, fe?.item.id].filter((id): id is number => typeof id === "number");
      for (const file of previewAttachmentsFromPayload(fePayload)) {
        await azure.attachFileToWorkItems(targets, file.fileName, file.html, "tl-control-screen-preview");
      }

      run(
        db,
        `UPDATE gap_items SET story_azure_id = ?, be_azure_id = ?, fe_azure_id = ?, publish_status = 'published', updated_at = ? WHERE id = ?`,
        story.item.id,
        be?.item.id ?? null,
        fe?.item.id ?? null,
        nowIso(),
        row.id
      );
      created.push({
        gapId: row.id,
        storyAzureId: story.item.id,
        beAzureId: be?.item.id ?? null,
        feAzureId: fe?.item.id ?? null,
        reused: Boolean(row.story_azure_id)
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`${row.screen ?? row.id}: ${message}`);
      process.stdout.write(`[tl-control] gap-publish error ${row.screen ?? row.id}: ${message}\n`);
    }
  }

  return {
    ok: errors.length === 0,
    published: created.length > 0,
    created,
    reason: [
      created.length ? `Publicadas ${created.length} de ${rows.length} en ${ctx.gap.iterationPath}.` : "",
      errors.length ? `Falló ${errors.length}: ${errors.slice(0, 5).join(" | ")}${errors.length > 5 ? "…" : ""}.` : ""
    ]
      .filter(Boolean)
      .join(" ") || "Sin cambios.",
    items: listGapItems(db)
  };
}

function storyDescription(payload: Record<string, unknown>, row: GapDraftRow): string {
  const extra = azureDescriptionFromPayload(payload);
  const head = [
    `<p><strong>Migración NCSLite → NWeb.</strong> ${esc(String(row.menu_path || row.screen || ""))}</p>`,
    row.form_name ? `<p><strong>Formulario NCSLite.</strong> ${esc(row.form_name)}${row.form_path ? ` (${esc(row.form_path)})` : ""}</p>` : "",
    "<p>Subtareas FE y BE con el contrato. Frontend en formato nuevo de NWeb (menú + api.post + DTO). Backend reusa los SP de NCSLite.</p>"
  ]
    .filter(Boolean)
    .join("\n");
  return `${head}\n${extra}`;
}

function acceptanceFields(config: AppConfig, payload: Record<string, unknown>): Record<string, string> {
  const field = config.azure.fieldMap.acceptanceCriteria;
  const ac = Array.isArray(payload.acceptanceCriteria)
    ? (payload.acceptanceCriteria as unknown[]).map((item) => String(item)).filter(Boolean)
    : [];
  if (!field || !ac.length) return {};
  return { [field]: `<div>${ac.map((item) => `<p>${esc(item)}</p>`).join("")}</div>` };
}

function parsePayload(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const value = JSON.parse(raw) as unknown;
    return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function esc(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

interface GapDraftRow {
  id: string;
  screen: string | null;
  menu_path: string | null;
  form_name: string | null;
  form_path: string | null;
  story_payload_json: string | null;
  be_payload_json: string | null;
  fe_payload_json: string | null;
  idempotency_key: string | null;
  review_status: string;
  status: string;
  story_azure_id: number | null;
  be_azure_id: number | null;
  fe_azure_id: number | null;
}
