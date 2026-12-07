import type { AppConfig } from "../../config/types.ts";
import type { Db } from "../../storage/db.ts";
import { get, run } from "../../storage/db.ts";
import { nowIso } from "../../domain/time.ts";
import { azurePat } from "../../config/load.ts";
import { FetchHttpClient } from "../http.ts";
import { AzureDevOpsClient } from "./client.ts";
import { reviewPullRequest } from "./prs.ts";
import { formatReviewComment, loadAnalysis, type ReviewVerdict } from "../../analysis/pr-review.ts";

export type AzurePrAction = "comment" | "approve" | "changes";

export async function applyAzurePrAction(
  db: Db,
  config: AppConfig,
  prId: string,
  action: AzurePrAction,
  text: string,
  confirm: boolean
): Promise<{ ok: true; action: AzurePrAction; threadId?: number; vote?: number }> {
  if (!config.azure.writes.enabled) {
    throw new Error("writes.enabled está apagado. No se escribe en Azure.");
  }
  if (!confirm) throw new Error("Confirmá la escritura a Azure.");
  const pat = azurePat();
  if (!pat) throw new Error("Sin PAT. Definí AZURE_DEVOPS_EXT_PAT o AZURE_DEVOPS_PAT.");
  const pr = get<{ id: string; azure_pr_id: number | null; azure_repo_id: string | null; title: string | null }>(
    db,
    "SELECT id, azure_pr_id, azure_repo_id, title FROM pull_requests WHERE id = ?",
    prId
  );
  if (!pr) throw new Error("PR no encontrado.");
  const azurePrId = Number(pr.azure_pr_id);
  const repoId = String(pr.azure_repo_id || "");
  if (!Number.isFinite(azurePrId) || !repoId) {
    throw new Error("Falta el id de Azure Git del PR (repository + pullRequestId).");
  }
  const analysis = loadAnalysis(db, prId);
  const comment = text.trim() || (analysis
    ? formatReviewComment(pr.title || prId, analysis.findings, analysis.verdict as ReviewVerdict)
    : "");
  if ((action === "comment" || action === "changes") && !comment) {
    throw new Error("Escribí el comentario con lo que hay que cambiar.");
  }
  const client = new AzureDevOpsClient(config, new FetchHttpClient(), { pat });
  let threadId: number | undefined;
  let vote: number | undefined;
  if (action === "comment" || action === "changes") {
    threadId = (await client.addPullRequestThread(repoId, azurePrId, comment)).id;
  }
  if (action === "approve") {
    vote = (await client.setPullRequestVote(repoId, azurePrId, 10)).vote;
    reviewPullRequest(db, prId, "approved", comment || "Aprobado en Azure");
  } else if (action === "changes") {
    vote = (await client.setPullRequestVote(repoId, azurePrId, -5)).vote;
    reviewPullRequest(db, prId, "changes_requested", comment);
  } else {
    reviewPullRequest(db, prId, "pending", comment);
  }
  run(db, "UPDATE pr_reviews SET posted_at = ? WHERE pr_id = ?", nowIso(), prId);
  return { ok: true, action, threadId, vote };
}
