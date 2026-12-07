import type { AppConfig } from "../config/types.ts";
import type { Db } from "../storage/db.ts";
import { all, get, run } from "../storage/db.ts";
import { htmlToText } from "../domain/sanitize.ts";
import { nowIso } from "../domain/time.ts";
import { spanishUiHits } from "./gap/en.ts";
import { collectPrDiff, type PrChangedFile } from "../adapters/git/pr-diff.ts";

export type FindingSeverity = "block" | "warn";
export type ReviewVerdict = "pass" | "review" | "fail";

export interface PrFinding {
  id: string;
  check: "task" | "english" | "tests" | "errors" | "fe-guidelines" | "be-guidelines";
  severity: FindingSeverity;
  title: string;
  detail: string;
  path?: string;
}

export interface PrCodeReview {
  prId: string;
  verdict: ReviewVerdict;
  summary: string;
  repoId: string | null;
  files: Array<{ path: string; changeType: string }>;
  findings: PrFinding[];
  comment: string;
  error?: string;
  createdAt: string;
}

export function analyzePullRequest(db: Db, config: AppConfig, prId: string, files?: PrChangedFile[]): PrCodeReview {
  const pr = get<Record<string, unknown>>(db, "SELECT * FROM pull_requests WHERE id = ?", prId);
  if (!pr) throw new Error("PR no encontrado.");
  const azurePrId = Number(pr.azure_pr_id);
  const diff = files
    ? { repoId: String(pr.repo_id || ""), localPath: "", baseRef: "", ref: "fixture", files, error: undefined }
    : Number.isFinite(azurePrId)
      ? collectPrDiff(config, azurePrId, pr.azure_repo_id ? String(pr.azure_repo_id) : null, pr.azure_repo_name ? String(pr.azure_repo_name) : String(pr.repo_id || ""))
      : { repoId: String(pr.repo_id || ""), localPath: "", baseRef: "", ref: "", files: [], error: "El PR no tiene número de Azure." };

  const task = loadTaskContext(db, pr);
  const findings: PrFinding[] = [];
  const repoRole = inferRole(config, diff.repoId, diff.files);

  if (diff.error) {
    findings.push({
      id: "diff-missing",
      check: "task",
      severity: "block",
      title: "No se pudo leer el código del PR",
      detail: diff.error
    });
  } else if (!diff.files.length) {
    findings.push({
      id: "diff-empty",
      check: "task",
      severity: "warn",
      title: "Sin archivos revisables",
      detail: "El diff no trae JS/CS/TS. Puede ser un PR de docs o el ref no matchea el repo local."
    });
  } else {
    findings.push(...taskCoverage(task, diff.files));
    if (repoRole !== "backend") findings.push(...englishUi(diff.files));
    if (repoRole !== "frontend") findings.push(...backendTests(diff.files));
    findings.push(...codeErrors(diff.files));
    if (repoRole !== "backend") findings.push(...feGuidelines(diff.files));
    if (repoRole !== "frontend") findings.push(...beGuidelines(diff.files));
  }

  const blocking = findings.filter((f) => f.severity === "block");
  const verdict: ReviewVerdict = blocking.length ? "fail" : findings.some((f) => f.severity === "warn") ? "review" : "pass";
  const summary = blocking.length
    ? `${blocking.length} problema(s) para corregir antes de aprobar.`
    : findings.length
      ? `${findings.length} observación(es). Se puede aprobar con matices.`
      : "Sin hallazgos automáticos. Revisá el diff igual.";
  const review: PrCodeReview = {
    prId,
    verdict,
    summary,
    repoId: diff.repoId || null,
    files: diff.files.map((f) => ({ path: f.path, changeType: f.changeType })),
    findings,
    comment: formatReviewComment(String(pr.title || prId), findings, verdict),
    error: diff.error,
    createdAt: nowIso()
  };
  saveAnalysis(db, review);
  return review;
}

export function loadAnalysis(db: Db, prId: string): PrCodeReview | null {
  const row = get<{ payload_json: string }>(db, "SELECT payload_json FROM pr_analyses WHERE pr_id = ?", prId);
  if (!row?.payload_json) return null;
  try {
    return JSON.parse(row.payload_json) as PrCodeReview;
  } catch {
    return null;
  }
}

export function formatReviewComment(title: string, findings: PrFinding[], verdict: ReviewVerdict): string {
  const header = verdict === "fail"
    ? `Review TL — hay que corregir: ${title}`
    : verdict === "pass"
      ? `Review TL — OK: ${title}`
      : `Review TL — observaciones: ${title}`;
  if (!findings.length) return `${header}\n\nSin hallazgos automáticos.`;
  const lines = findings.map((f) => {
    const tag = f.severity === "block" ? "BLOQUEA" : "OJO";
    const path = f.path ? ` (${f.path})` : "";
    return `- [${tag}] ${f.title}${path}: ${f.detail}`;
  });
  return [header, "", ...lines].join("\n");
}

function saveAnalysis(db: Db, review: PrCodeReview): void {
  run(
    db,
    `INSERT INTO pr_analyses(pr_id, verdict, payload_json, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(pr_id) DO UPDATE SET verdict=excluded.verdict, payload_json=excluded.payload_json, created_at=excluded.created_at`,
    review.prId,
    review.verdict,
    JSON.stringify(review),
    review.createdAt
  );
}

function loadTaskContext(db: Db, pr: Record<string, unknown>): { titles: string[]; text: string } {
  const linked = parseWorkItems(pr.work_items_json);
  const ids = linked.map((item) => item.workItemId).filter(Boolean) as string[];
  if (pr.work_item_id) ids.push(String(pr.work_item_id));
  const unique = [...new Set(ids)];
  const rows = unique.flatMap((id) =>
    all<{ title: string; description_html: string | null; acceptance_criteria: string | null }>(
      db,
      "SELECT title, description_html, acceptance_criteria FROM work_items WHERE id = ? OR parent_id = ?",
      id,
      id
    )
  );
  const titles = [...new Set(rows.map((row) => row.title).filter(Boolean))];
  const text = rows
    .map((row) => [row.title, htmlToText(row.description_html), row.acceptance_criteria].filter(Boolean).join(" "))
    .join(" ");
  return { titles, text: `${String(pr.title || "")} ${text}` };
}

function parseWorkItems(raw: unknown): Array<{ workItemId: string | null }> {
  if (!raw || typeof raw !== "string") return [];
  try {
    const parsed = JSON.parse(raw) as Array<{ workItemId?: string | null }>;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function inferRole(config: AppConfig, repoId: string, files: PrChangedFile[]): "frontend" | "backend" | "mixed" {
  const repo = config.repositories.find((r) => r.repoId === repoId);
  if (repo?.role === "frontend" || repo?.role === "backend") return repo.role;
  const fe = files.some((f) => /\.(js|jsx|ts|tsx|vue|css)$/i.test(f.path) && !f.path.endsWith(".cs"));
  const be = files.some((f) => /\.cs$/i.test(f.path));
  if (fe && be) return "mixed";
  if (be) return "backend";
  return "frontend";
}

function taskCoverage(task: { titles: string[]; text: string }, files: PrChangedFile[]): PrFinding[] {
  const tokens = tokenize(task.text);
  if (!tokens.length) {
    return [{
      id: "task-unknown",
      check: "task",
      severity: "warn",
      title: "No hay historia con texto para contrastar",
      detail: "El PR no está vinculado a un work item con descripción/AC. No se puede confirmar que cumpla la tarea."
    }];
  }
  const hay = `${files.map((f) => f.path).join(" ")}\n${files.map((f) => addedText(f.patch)).join("\n")}`.toLowerCase();
  const hits = tokens.filter((token) => hay.includes(token));
  if (hits.length === 0) {
    return [{
      id: "task-gap",
      check: "task",
      severity: "block",
      title: "El diff no se relaciona con la tarea",
      detail: `Ningún token de la historia aparece en el código. Tarea: ${task.titles[0] || "sin título"}.`
    }];
  }
  if (hits.length < Math.min(3, tokens.length)) {
    return [{
      id: "task-weak",
      check: "task",
      severity: "warn",
      title: "Cobertura parcial de la tarea",
      detail: `Solo matchea: ${hits.slice(0, 6).join(", ")}. Confirmá a mano el resto de la historia.`
    }];
  }
  return [];
}

function englishUi(files: PrChangedFile[]): PrFinding[] {
  const out: PrFinding[] = [];
  for (const file of files) {
    if (!/\.(js|jsx|ts|tsx|vue|html)$/i.test(file.path) || file.changeType === "delete") continue;
    if (/\.test\.|\.spec\.|__tests__/i.test(file.path)) continue;
    const strings = extractUiStrings(addedText(file.patch));
    const hits = [...new Set(strings.flatMap((s) => spanishUiHits(s)))].slice(0, 6);
    if (hits.length) {
      out.push({
        id: `en-${file.path}`,
        check: "english",
        severity: "block",
        title: "UI en español",
        detail: `Textos a pasar a inglés: ${hits.join("; ")}.`,
        path: file.path
      });
    }
  }
  return out;
}

function backendTests(files: PrChangedFile[]): PrFinding[] {
  const code = files.filter((f) => /\.cs$/i.test(f.path) && f.changeType !== "delete" && !isTestPath(f.path) && !/\b(Dto|DTO|Contract)\b/i.test(f.path));
  if (!code.length) return [];
  const tests = files.filter((f) => isTestPath(f.path) && f.changeType !== "delete");
  if (!tests.length) {
    return [{
      id: "be-tests",
      check: "tests",
      severity: "block",
      title: "Backend sin tests en el PR",
      detail: `Hay ${code.length} archivo(s) .cs de producción y ningún *Test*.cs. El back tiene que subir tests.`,
      path: code[0]?.path
    }];
  }
  return [];
}

function codeErrors(files: PrChangedFile[]): PrFinding[] {
  const out: PrFinding[] = [];
  for (const file of files) {
    if (file.changeType === "delete") continue;
    const added = addedLines(file.patch);
    const joined = added.join("\n");
    if (/\bdebugger\b/.test(joined) || /\bConsole\.WriteLine\s*\(/.test(joined)) {
      out.push({
        id: `err-debug-${file.path}`,
        check: "errors",
        severity: "block",
        title: "Código de debug",
        detail: "Hay debugger o Console.WriteLine en líneas nuevas.",
        path: file.path
      });
    }
    if (/catch\s*\([^)]*\)\s*\{\s*\}/.test(joined) || /catch\s*\{\s*\}/.test(joined)) {
      out.push({
        id: `err-catch-${file.path}`,
        check: "errors",
        severity: "block",
        title: "catch vacío",
        detail: "Un catch vacío traga errores.",
        path: file.path
      });
    }
    if (/(password|secret|api[_-]?key)\s*[:=]\s*['"][^'"]{8,}/i.test(joined)) {
      out.push({
        id: `err-secret-${file.path}`,
        check: "errors",
        severity: "block",
        title: "Posible secreto en el diff",
        detail: "Hay un literal que parece credencial. No mergear así.",
        path: file.path
      });
    }
  }
  return out;
}

function feGuidelines(files: PrChangedFile[]): PrFinding[] {
  const out: PrFinding[] = [];
  const fe = files.filter((f) => /\.(js|jsx|ts|tsx)$/i.test(f.path) && f.changeType !== "delete");
  for (const file of fe) {
    const added = addedText(file.patch);
    if (/fetch\s*\(\s*['"`]\/?api/i.test(added) && !/axiosApi/.test(added)) {
      out.push({
        id: `fe-fetch-${file.path}`,
        check: "fe-guidelines",
        severity: "warn",
        title: "Llamada HTTP fuera de axiosApi",
        detail: "El front usa axiosApi() + api.post y data.model / data.message.success.",
        path: file.path
      });
    }
    if (/api\.post\s*\(/.test(added) && !/data\.message\.success|data\.model/.test(added)) {
      out.push({
        id: `fe-contract-${file.path}`,
        check: "fe-guidelines",
        severity: "warn",
        title: "No se ve el contrato data.model / data.message.success",
        detail: "Revisá que el post siga el patrón Invoice/NWeb.",
        path: file.path
      });
    }
  }
  return out;
}

function beGuidelines(files: PrChangedFile[]): PrFinding[] {
  const out: PrFinding[] = [];
  const models = files.filter((f) => /\.cs$/i.test(f.path) && /model/i.test(f.path) && f.changeType !== "delete");
  for (const file of models) {
    const added = addedText(file.patch);
    if (/Sql|StoredProc|DataRow|readDB|impactDB/i.test(added) && !/currentStoredProc/.test(added)) {
      out.push({
        id: `be-sp-${file.path}`,
        check: "be-guidelines",
        severity: "warn",
        title: "Model sin currentStoredProc visible",
        detail: "En NWeb el SP va en el model: currentStoredProc + addSqlParameter + readDB/impactDB.",
        path: file.path
      });
    }
  }
  return out;
}

function addedLines(patch: string): string[] {
  return patch.split(/\r?\n/).filter((line) => line.startsWith("+") && !line.startsWith("+++")).map((line) => line.slice(1));
}

function addedText(patch: string): string {
  return addedLines(patch).join("\n");
}

function extractUiStrings(source: string): string[] {
  const out: string[] = [];
  const re = /(["'`])(?:\\.|(?!\1).)*\1/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    const raw = match[0].slice(1, -1);
    if (raw.includes("${")) continue;
    if (raw.length >= 3 && /[A-Za-zÁÉÍÓÚÑáéíóúñ]/.test(raw)) out.push(raw);
  }
  return out;
}

function isTestPath(path: string): boolean {
  return /(^|\/)(tests?|spec)\//i.test(path) || /\.(tests?|spec)\.cs$/i.test(path) || /Tests?\.cs$/i.test(path);
}

function tokenize(text: string): string[] {
  return [...new Set(
    String(text || "")
      .toLowerCase()
      .replace(/[^a-záéíóúñü0-9\s]/gi, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 5 && !STOP.has(w))
  )].slice(0, 16);
}

const STOP = new Set([
  "nweb", "ncslite", "https", "azure", "story", "tarea", "debe", "tiene", "hacer", "para", "como",
  "este", "esta", "estos", "estas", "desde", "hasta", "where", "select", "after", "before"
]);
