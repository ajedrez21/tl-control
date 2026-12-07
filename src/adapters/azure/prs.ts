import { basename } from "node:path";
import type { AppConfig } from "../../config/types.ts";
import { resolveAssignee } from "../../domain/members.ts";
import { calendarDaysBetween, nowIso } from "../../domain/time.ts";
import { sanitizeHtml } from "../../domain/sanitize.ts";
import type { Db } from "../../storage/db.ts";
import { all, get, run, sqlv } from "../../storage/db.ts";
import { lastSync } from "../../storage/backup.ts";
import type { CoverageMap } from "../http.ts";
import type { AzureDevOpsClient } from "./client.ts";

export type PrReviewStatus = "pending" | "approved" | "changes_requested";

export interface AzureIdentity {
  id?: string;
  displayName?: string;
  uniqueName?: string;
}

export interface AzurePrReviewer extends AzureIdentity {
  vote?: number;
  isRequired?: boolean;
}

export interface AzurePullRequest {
  pullRequestId: number;
  title?: string;
  status?: string;
  description?: string;
  creationDate?: string;
  closedDate?: string;
  isDraft?: boolean;
  mergeStatus?: string;
  sourceRefName?: string;
  targetRefName?: string;
  url?: string;
  createdBy?: AzureIdentity;
  reviewers?: AzurePrReviewer[];
  repository?: { id?: string; name?: string; url?: string };
  _links?: { web?: { href?: string } };
}

export interface StoredPrReviewer {
  id: string | null;
  name: string | null;
  uniqueName: string | null;
  vote: number;
  isRequired: boolean;
}

export interface StoredPrWorkItem {
  azureId: number;
  workItemId: string | null;
  title: string;
  url: string | null;
}

export interface PrListItem {
  id: string;
  azurePrId: number | null;
  title: string;
  status: string;
  url: string | null;
  repoId: string | null;
  azureRepoName: string | null;
  authorName: string | null;
  memberId: string | null;
  memberName: string | null;
  memberRole: string | null;
  fromTeam: boolean;
  sourceBranch: string | null;
  targetBranch: string | null;
  isDraft: boolean;
  mergeStatus: string | null;
  createdAt: string | null;
  closedAt: string | null;
  ageDays: number;
  stale: boolean;
  waitingReview: boolean;
  reviewers: StoredPrReviewer[];
  workItems: StoredPrWorkItem[];
  reviewStatus: PrReviewStatus;
  reviewNote: string | null;
  reviewedAt: string | null;
}

const REVIEW_STATUSES = new Set<PrReviewStatus>(["pending", "approved", "changes_requested"]);

export function prKey(repoName: string, pullRequestId: number): string {
  const slug = String(repoName || "repo").replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "repo";
  return `pr-${slug}-${pullRequestId}`;
}

export function shortBranch(ref: string | null | undefined): string | null {
  if (!ref) return null;
  return ref.replace(/^refs\/heads\//, "");
}

export function matchConfiguredRepo(config: AppConfig, azureRepoName: string | null | undefined): string {
  const name = String(azureRepoName ?? "").trim();
  if (!name) return "unknown";
  const compact = compactName(name);
  let fallback: string | null = null;
  for (const repo of config.repositories) {
    if (repo.repoId.toLowerCase() === name.toLowerCase()) return repo.repoId;
    const folder = basename(repo.localPath || "").trim();
    if (folder && compactName(folder) === compact) return repo.repoId;
    const repoCompact = compactName(repo.repoId);
    if (repoCompact && compact.includes(repoCompact)) fallback ??= repo.repoId;
    if (folder && compact.includes(compactName(folder))) fallback ??= repo.repoId;
  }
  return fallback ?? name;
}

function compactName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function coverageFromHttp(status: number): CoverageMap["pullRequests"] {
  if (status === 401 || status === 403) return "UNAUTHORIZED";
  if (status === 404) return "NOT_AVAILABLE";
  if (status >= 400) return "ERROR";
  return "OK";
}

export async function syncPullRequests(
  db: Db,
  config: AppConfig,
  client: AzureDevOpsClient
): Promise<CoverageMap["pullRequests"]> {
  const active = await listAzurePullRequests(client, config, "active");
  if (active.coverage !== "OK") {
    const linked = ingestPrsFromWorkItemLinks(db, config);
    return linked > 0 ? "PARTIAL" : active.coverage;
  }
  const completed = await listAzurePullRequests(client, config, "completed");
  const prs = [...active.prs];
  if (completed.coverage === "OK") prs.push(...completed.prs);
  persistPullRequests(db, config, prs, "azure");
  await enrichPrWorkItems(db, config, client, prs.filter((pr) => String(pr.status || "").toLowerCase() === "active").slice(0, 40));
  ingestPrsFromWorkItemLinks(db, config);
  return completed.coverage === "OK" || completed.coverage === "NOT_AVAILABLE" ? "OK" : "PARTIAL";
}

async function listAzurePullRequests(
  client: AzureDevOpsClient,
  config: AppConfig,
  status: "active" | "completed"
): Promise<{ prs: AzurePullRequest[]; coverage: CoverageMap["pullRequests"] }> {
  const apiVersion = config.azure.apiVersion || "7.1";
  const res = await client.gitJson<{ value?: AzurePullRequest[] }>(
    `git/pullrequests?searchCriteria.status=${status}&$top=100&api-version=${apiVersion}`
  );
  const coverage = coverageFromHttp(res.status);
  if (coverage !== "OK") return { prs: [], coverage };
  return { prs: res.json?.value ?? [], coverage: "OK" };
}

export function persistPullRequests(
  db: Db,
  config: AppConfig,
  prs: AzurePullRequest[],
  source: string,
  fetchedAt = nowIso()
): string[] {
  const ids: string[] = [];
  for (const pr of prs) {
    const azurePrId = Number(pr.pullRequestId);
    if (!Number.isFinite(azurePrId)) continue;
    const azureRepoName = pr.repository?.name || "repo";
    const id = prKey(pr.repository?.id || azureRepoName, azurePrId);
    const author = resolveAssignee(config.team.members, pr.createdBy);
    const reviewers = (pr.reviewers ?? []).map((rev) => ({
      id: rev.id ?? null,
      name: rev.displayName ?? null,
      uniqueName: rev.uniqueName ?? null,
      vote: Number(rev.vote ?? 0),
      isRequired: Boolean(rev.isRequired)
    })) satisfies StoredPrReviewer[];
    const url = pr._links?.web?.href || webPrUrl(config, azureRepoName, azurePrId) || pr.url || null;
    run(
      db,
      `INSERT INTO pull_requests (
        id, work_item_id, repo_id, title, status, url, created_at, source,
        azure_pr_id, azure_repo_id, azure_repo_name, author_id, author_name, member_id,
        source_branch, target_branch, is_draft, merge_status, reviewers_json, work_items_json,
        description, updated_at, closed_at, fetched_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title=excluded.title,
        status=excluded.status,
        url=excluded.url,
        created_at=excluded.created_at,
        source=excluded.source,
        azure_pr_id=excluded.azure_pr_id,
        azure_repo_id=excluded.azure_repo_id,
        azure_repo_name=excluded.azure_repo_name,
        author_id=excluded.author_id,
        author_name=excluded.author_name,
        member_id=excluded.member_id,
        source_branch=excluded.source_branch,
        target_branch=excluded.target_branch,
        is_draft=excluded.is_draft,
        merge_status=excluded.merge_status,
        reviewers_json=excluded.reviewers_json,
        description=excluded.description,
        updated_at=excluded.updated_at,
        closed_at=excluded.closed_at,
        fetched_at=excluded.fetched_at`
    ,
      id,
      sqlv(null),
      matchConfiguredRepo(config, azureRepoName),
      String(pr.title ?? `(PR ${azurePrId})`),
      String(pr.status ?? "active").toLowerCase(),
      sqlv(url),
      sqlv(pr.creationDate ?? fetchedAt),
      source,
      azurePrId,
      sqlv(pr.repository?.id ?? null),
      azureRepoName,
      sqlv(author.azureId),
      sqlv(author.displayName ?? pr.createdBy?.displayName ?? null),
      sqlv(author.memberId),
      sqlv(shortBranch(pr.sourceRefName)),
      sqlv(shortBranch(pr.targetRefName)),
      pr.isDraft ? 1 : 0,
      sqlv(pr.mergeStatus ?? null),
      JSON.stringify(reviewers),
      sqlv(null),
      sqlv(pr.description ?? ""),
      fetchedAt,
      sqlv(pr.closedDate ?? null),
      fetchedAt
    );
    ids.push(id);
  }
  return ids;
}

async function enrichPrWorkItems(
  db: Db,
  config: AppConfig,
  client: AzureDevOpsClient,
  prs: AzurePullRequest[]
): Promise<void> {
  const apiVersion = config.azure.apiVersion || "7.1";
  for (const pr of prs) {
    const repoId = pr.repository?.id;
    const azurePrId = Number(pr.pullRequestId);
    if (!repoId || !Number.isFinite(azurePrId)) continue;
    const res = await client.gitJson<{ value?: Array<{ id?: number | string; url?: string }> }>(
      `git/repositories/${encodeURIComponent(repoId)}/pullRequests/${azurePrId}/workitems?api-version=${apiVersion}`
    );
    if (coverageFromHttp(res.status) !== "OK") continue;
    const items = (res.json?.value ?? []).map((ref) => {
      const azureId = Number(ref.id);
      const local = Number.isFinite(azureId)
        ? get<{ id: string; title: string; url: string | null }>(db, "SELECT id, title, url FROM work_items WHERE azure_id = ?", azureId)
        : undefined;
      return {
        azureId: Number.isFinite(azureId) ? azureId : 0,
        workItemId: local?.id ?? null,
        title: local?.title ?? (Number.isFinite(azureId) ? `#${azureId}` : "Work item"),
        url: local?.url ?? ref.url ?? null
      } satisfies StoredPrWorkItem;
    }).filter((item) => item.azureId > 0);
    const first = items.find((item) => item.workItemId)?.workItemId ?? null;
    const id = prKey(pr.repository?.id || pr.repository?.name || "repo", azurePrId);
    run(db, "UPDATE pull_requests SET work_items_json = ?, work_item_id = COALESCE(?, work_item_id) WHERE id = ?", JSON.stringify(items), sqlv(first), id);
  }
}

export function ingestPrsFromWorkItemLinks(db: Db, config: AppConfig): number {
  const rows = all<{
    work_item_id: string;
    azure_id: number;
    title: string;
    assigned_to_id: string | null;
    assigned_to_name: string | null;
    state_normalized: string;
    target_url: string;
    attributes_json: string | null;
  }>(
    db,
    `SELECT w.id AS work_item_id, w.azure_id, w.title, w.assigned_to_id, w.assigned_to_name, w.state_normalized,
            r.target_url, r.attributes_json
     FROM work_item_relations r
     JOIN work_items w ON w.id = r.work_item_id
     WHERE r.target_url LIKE '%PullRequestId%'`
  );
  const grouped = new Map<string, {
    id: string;
    azurePrId: number;
    repoGuid: string;
    createdAt: string | null;
    workItems: StoredPrWorkItem[];
    open: boolean;
    authorId: string | null;
    authorName: string | null;
  }>();
  for (const row of rows) {
    const parsed = parsePullRequestArtifact(row.target_url);
    if (!parsed) continue;
    const id = prKey(parsed.repositoryId, parsed.pullRequestId);
    const attrs = parseJsonObject(row.attributes_json);
    const createdAt = typeof attrs.resourceCreatedDate === "string" ? attrs.resourceCreatedDate : null;
    let group = grouped.get(id);
    if (!group) {
      group = {
        id,
        azurePrId: parsed.pullRequestId,
        repoGuid: parsed.repositoryId,
        createdAt,
        workItems: [],
        open: false,
        authorId: row.assigned_to_id,
        authorName: row.assigned_to_name
      };
      grouped.set(id, group);
    }
    if (createdAt && (!group.createdAt || createdAt < group.createdAt)) group.createdAt = createdAt;
    if (!group.workItems.some((item) => item.azureId === row.azure_id)) {
      group.workItems.push({
        azureId: row.azure_id,
        workItemId: row.work_item_id,
        title: row.title,
        url: null
      });
    }
    if (!isClosedState(row.state_normalized)) group.open = true;
  }

  let count = 0;
  for (const pr of grouped.values()) {
    const existing = get<{ source: string }>(db, "SELECT source FROM pull_requests WHERE id = ?", pr.id);
    if (existing?.source === "azure") {
      run(
        db,
        "UPDATE pull_requests SET work_items_json = ?, work_item_id = COALESCE(work_item_id, ?) WHERE id = ?",
        JSON.stringify(pr.workItems),
        sqlv(pr.workItems[0]?.workItemId ?? null),
        pr.id
      );
      count += 1;
      continue;
    }
    const author = resolveAssignee(config.team.members, {
      id: pr.authorId ?? undefined,
      displayName: pr.authorName ?? undefined
    });
    const title = pr.workItems[0]?.title ? `PR ${pr.azurePrId}: ${pr.workItems[0].title}` : `PR ${pr.azurePrId}`;
    const url = webPrUrl(config, pr.repoGuid, pr.azurePrId);
    run(
      db,
      `INSERT INTO pull_requests (
        id, work_item_id, repo_id, title, status, url, created_at, source,
        azure_pr_id, azure_repo_id, azure_repo_name, author_id, author_name, member_id,
        source_branch, target_branch, is_draft, merge_status, reviewers_json, work_items_json,
        description, updated_at, closed_at, fetched_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title=excluded.title,
        status=excluded.status,
        url=excluded.url,
        author_id=excluded.author_id,
        author_name=excluded.author_name,
        member_id=excluded.member_id,
        work_items_json=excluded.work_items_json,
        work_item_id=excluded.work_item_id,
        fetched_at=excluded.fetched_at`,
      pr.id,
      sqlv(pr.workItems[0]?.workItemId ?? null),
      pr.repoGuid,
      title,
      pr.open ? "active" : "completed",
      sqlv(url),
      sqlv(pr.createdAt ?? nowIso()),
      "azure-link",
      pr.azurePrId,
      pr.repoGuid,
      pr.repoGuid,
      sqlv(author.azureId ?? pr.authorId),
      sqlv(author.displayName ?? pr.authorName),
      sqlv(author.memberId),
      sqlv(null),
      sqlv(null),
      0,
      sqlv(null),
      "[]",
      JSON.stringify(pr.workItems),
      "Vinculado desde la historia de Azure. El PAT no pudo leer Git; autor y reviewers pueden ser los del work item, no del PR.",
      nowIso(),
      pr.open ? null : nowIso(),
      nowIso()
    );
    count += 1;
  }
  return count;
}

function parsePullRequestArtifact(url: string): { repositoryId: string; pullRequestId: number } | null {
  const match = url.match(/Git\/PullRequestId\/([^?#]+)/i);
  if (!match) return null;
  const parts = decodeURIComponent(match[1]).split("/").filter(Boolean);
  const pullRequestId = Number(parts[2] ?? parts.at(-1));
  const repositoryId = parts[1] ?? parts[0];
  if (!repositoryId || !Number.isFinite(pullRequestId)) return null;
  return { repositoryId, pullRequestId };
}

function isClosedState(state: string): boolean {
  return ["DEV_DONE", "QA", "UAT", "PENDING_RELEASE", "REMOVED"].includes(state);
}

function parseJsonObject(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function webPrUrl(config: AppConfig, repoName: string, pullRequestId: number): string | null {
  const { organization, project } = config.azure;
  if (!organization || !project || !repoName) return null;
  return `https://dev.azure.com/${encodeURIComponent(organization)}/${encodeURIComponent(project)}/_git/${encodeURIComponent(repoName)}/pullrequest/${pullRequestId}`;
}

export function prsView(db: Db, config: AppConfig, asOf = nowIso()) {
  const rows = all<Record<string, unknown>>(
    db,
    `SELECT p.*, r.status AS review_status, r.note AS review_note, r.reviewed_at
     FROM pull_requests p
     LEFT JOIN pr_reviews r ON r.pr_id = p.id
     ORDER BY CASE p.status WHEN 'active' THEN 0 WHEN 'abandoned' THEN 2 ELSE 1 END, p.created_at DESC`
  );
  const items = rows.map((row) => toPrListItem(config, row, asOf));
  const active = items.filter((item) => item.status === "active" && !item.isDraft);
  const coverage = parseCoverage(lastSync(db)?.coverage_json);
  return {
    timezone: config.timezone,
    prOpenDays: config.alerts.prOpenDays,
    lastSync: lastSync(db),
    coverage,
    warning: prsWarning(coverage, items.length),
    counts: {
      active: active.length,
      draft: items.filter((item) => item.status === "active" && item.isDraft).length,
      waitingReview: active.filter((item) => item.waitingReview).length,
      stale: active.filter((item) => item.stale).length,
      team: active.filter((item) => item.fromTeam).length,
      completed: items.filter((item) => item.status === "completed").length
    },
    members: config.team.members.map((member) => ({
      id: member.id,
      displayName: member.displayName,
      role: member.role,
      openCount: active.filter((item) => item.memberId === member.id).length
    })),
    repos: [...new Set(items.map((item) => item.repoId).filter(Boolean))],
    items
  };
}

export function listStoryPullRequests(db: Db, config: AppConfig, workItemId: string, asOf = nowIso()): PrListItem[] {
  const rows = all<Record<string, unknown>>(
    db,
    `SELECT p.*, r.status AS review_status, r.note AS review_note, r.reviewed_at
     FROM pull_requests p
     LEFT JOIN pr_reviews r ON r.pr_id = p.id
     WHERE p.work_item_id = ?
        OR p.work_item_id IN (SELECT id FROM work_items WHERE parent_id = ?)
     ORDER BY p.created_at DESC`,
    workItemId,
    workItemId
  );
  return rows.map((row) => toPrListItem(config, row, asOf));
}

export async function prDetail(
  db: Db,
  config: AppConfig,
  client: AzureDevOpsClient | null,
  id: string
) {
  const row = get<Record<string, unknown>>(
    db,
    `SELECT p.*, r.status AS review_status, r.note AS review_note, r.reviewed_at, r.reviewed_by
     FROM pull_requests p
     LEFT JOIN pr_reviews r ON r.pr_id = p.id
     WHERE p.id = ?`,
    id
  );
  if (!row) return { error: "NOT_FOUND" as const };
  const item = toPrListItem(config, row, nowIso());
  const live = { threads: "NOT_AVAILABLE" as CoverageMap["pullRequests"], files: "NOT_AVAILABLE" as CoverageMap["pullRequests"] };
  let threads: Array<{ id: number; status: string; comments: Array<{ author: string; at: string; html: string }> }> = [];
  let files: Array<{ path: string; changeType: string }> = [];
  const repoGuid = String(row.azure_repo_id ?? "");
  const azurePrId = Number(row.azure_pr_id);
  if (client && repoGuid && Number.isFinite(azurePrId) && String(row.source) !== "demo") {
    const apiVersion = config.azure.apiVersion || "7.1";
    const threadRes = await client.gitJson<{ value?: AzurePrThread[] }>(
      `git/repositories/${encodeURIComponent(repoGuid)}/pullRequests/${azurePrId}/threads?api-version=${apiVersion}`
    );
    live.threads = coverageFromHttp(threadRes.status);
    if (live.threads === "OK") {
      threads = (threadRes.json?.value ?? [])
        .filter((thread) => !thread.isDeleted)
        .map((thread) => ({
          id: Number(thread.id ?? 0),
          status: String(thread.status ?? ""),
          comments: (thread.comments ?? [])
            .filter((comment) => !comment.isDeleted && comment.content)
            .map((comment) => ({
              author: comment.author?.displayName || "Azure",
              at: comment.publishedDate || "",
              html: sanitizeHtml(comment.content)
            }))
        }))
        .filter((thread) => thread.comments.length);
    }
    const iterRes = await client.gitJson<{ value?: Array<{ id?: number; isCurrent?: boolean }> }>(
      `git/repositories/${encodeURIComponent(repoGuid)}/pullRequests/${azurePrId}/iterations?api-version=${apiVersion}`
    );
    const iteration = (iterRes.json?.value ?? []).find((it) => it.isCurrent) ?? (iterRes.json?.value ?? []).at(-1);
    if (iteration?.id && coverageFromHttp(iterRes.status) === "OK") {
      const changeRes = await client.gitJson<{ changeEntries?: Array<{ changeType?: string; item?: { path?: string } }> }>(
        `git/repositories/${encodeURIComponent(repoGuid)}/pullRequests/${azurePrId}/iterations/${iteration.id}/changes?api-version=${apiVersion}`
      );
      live.files = coverageFromHttp(changeRes.status);
      if (live.files === "OK") {
        files = (changeRes.json?.changeEntries ?? [])
          .map((entry) => ({
            path: entry.item?.path || "",
            changeType: entry.changeType || "edit"
          }))
          .filter((entry) => entry.path)
          .slice(0, 200);
      }
    }
  }
  return {
    item,
    description: String(row.description ?? ""),
    live,
    threads,
    files,
    timezone: config.timezone
  };
}

export function reviewPullRequest(
  db: Db,
  id: string,
  status: string,
  note: string,
  reviewedBy = "TL"
): { ok: true; id: string; status: PrReviewStatus } {
  const pr = get<{ id: string }>(db, "SELECT id FROM pull_requests WHERE id = ?", id);
  if (!pr) throw new Error("PR no encontrado.");
  const next = REVIEW_STATUSES.has(status as PrReviewStatus) ? status as PrReviewStatus : "pending";
  run(
    db,
    `INSERT INTO pr_reviews(pr_id, status, note, reviewed_at, reviewed_by)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(pr_id) DO UPDATE SET
       status=excluded.status,
       note=excluded.note,
       reviewed_at=excluded.reviewed_at,
       reviewed_by=excluded.reviewed_by`,
    id,
    next,
    note,
    nowIso(),
    reviewedBy
  );
  return { ok: true, id, status: next };
}

function toPrListItem(config: AppConfig, row: Record<string, unknown>, asOf: string): PrListItem {
  const reviewers = parseJsonArray<StoredPrReviewer>(row.reviewers_json);
  const workItems = parseJsonArray<StoredPrWorkItem>(row.work_items_json);
  const createdAt = String(row.created_at ?? asOf);
  const ageDays = calendarDaysBetween(createdAt, asOf, config.timezone);
  const status = String(row.status ?? "active").toLowerCase();
  const isDraft = Number(row.is_draft ?? 0) === 1;
  const member = config.team.members.find((m) => m.id === row.member_id);
  const waitingReview = status === "active"
    && !isDraft
    && reviewers.some((rev) => rev.isRequired && Number(rev.vote) === 0)
    && !reviewers.some((rev) => Number(rev.vote) <= -5);
  return {
    id: String(row.id),
    azurePrId: row.azure_pr_id == null ? null : Number(row.azure_pr_id),
    title: String(row.title ?? ""),
    status,
    url: row.url ? String(row.url) : null,
    repoId: row.repo_id ? String(row.repo_id) : null,
    azureRepoName: row.azure_repo_name ? String(row.azure_repo_name) : null,
    authorName: row.author_name ? String(row.author_name) : null,
    memberId: row.member_id ? String(row.member_id) : null,
    memberName: member?.displayName ?? (row.author_name ? String(row.author_name) : null),
    memberRole: member?.role ?? null,
    fromTeam: Boolean(member),
    sourceBranch: row.source_branch ? String(row.source_branch) : null,
    targetBranch: row.target_branch ? String(row.target_branch) : null,
    isDraft,
    mergeStatus: row.merge_status ? String(row.merge_status) : null,
    createdAt,
    closedAt: row.closed_at ? String(row.closed_at) : null,
    ageDays,
    stale: status === "active" && !isDraft && ageDays >= config.alerts.prOpenDays,
    waitingReview,
    reviewers,
    workItems,
    reviewStatus: REVIEW_STATUSES.has(String(row.review_status) as PrReviewStatus)
      ? String(row.review_status) as PrReviewStatus
      : "pending",
    reviewNote: row.review_note ? String(row.review_note) : null,
    reviewedAt: row.reviewed_at ? String(row.reviewed_at) : null
  };
}

interface AzurePrThread {
  id?: number;
  status?: string;
  isDeleted?: boolean;
  comments?: Array<{
    content?: string;
    publishedDate?: string;
    isDeleted?: boolean;
    author?: AzureIdentity;
  }>;
}

function parseJsonArray<T>(raw: unknown): T[] {
  if (!raw || typeof raw !== "string") return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed as T[] : [];
  } catch {
    return [];
  }
}

function prsWarning(coverage: CoverageMap["pullRequests"], count: number): string | null {
  if (coverage === "PARTIAL") {
    return "Azure Git no dejó listar PRs (el PAT necesita Code Read). Se listan los PR vinculados a las historias. Autor/reviewers/archivos pueden faltar o ser del work item.";
  }
  if (coverage === "UNAUTHORIZED") {
    return count
      ? "Azure Git rechazó el listado (401/403). Hay PRs vinculados a historias; para el detalle completo el PAT necesita Code (Read)."
      : "Azure Git rechazó el listado. El PAT de Work Items no alcanza: hace falta el scope Code (Read).";
  }
  if (coverage === "NOT_AVAILABLE" && count === 0) {
    return "Todavía no hay PRs sincronizados. Tocá Actualizar PRs.";
  }
  return null;
}

function parseCoverage(raw: string | null | undefined): CoverageMap["pullRequests"] {
  if (!raw) return "NOT_AVAILABLE";
  try {
    const parsed = JSON.parse(raw) as { pullRequests?: CoverageMap["pullRequests"] };
    return parsed.pullRequests ?? "NOT_AVAILABLE";
  } catch {
    return "NOT_AVAILABLE";
  }
}
