import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import type { AppConfig } from "../../config/types.ts";

export interface PrChangedFile {
  path: string;
  changeType: "add" | "edit" | "delete";
  patch: string;
}

export interface PrDiffResult {
  repoId: string;
  localPath: string;
  baseRef: string;
  ref: string;
  files: PrChangedFile[];
  error?: string;
}

export function collectPrDiff(
  config: AppConfig,
  azurePrId: number,
  azureRepoId?: string | null,
  azureRepoName?: string | null
): PrDiffResult {
  const repo = matchLocalRepo(config, azureRepoId, azureRepoName, azurePrId);
  if (!repo) {
    return {
      repoId: azureRepoName || azureRepoId || "unknown",
      localPath: "",
      baseRef: "",
      ref: "",
      files: [],
      error: "No hay repo local que coincida. Revisá repositories[].localPath."
    };
  }
  if (!repo.localPath || !existsSync(repo.localPath)) {
    return {
      repoId: repo.repoId,
      localPath: repo.localPath,
      baseRef: repo.baseRef,
      ref: "",
      files: [],
      error: `Repo ${repo.repoId} inaccesible en ${repo.localPath || "(vacío)"}.`
    };
  }
  const localRef = `refs/tl-control/pr-${azurePrId}`;
  try {
    const remoteRef = findPullRef(repo.localPath, azurePrId);
    git(repo.localPath, ["fetch", "origin", `${remoteRef}:${localRef}`, "--force"]);
    const base = resolveBase(repo.localPath, repo.baseRef);
    const names = git(repo.localPath, ["diff", "--name-status", "-M", `${base}...${localRef}`])
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 80);
    const files: PrChangedFile[] = [];
    for (const line of names) {
      const [code, ...rest] = line.split(/\t/);
      const path = rest.at(-1) || "";
      if (!path || !isReviewable(path)) continue;
      const changeType = code.startsWith("A") ? "add" : code.startsWith("D") ? "delete" : "edit";
      let patch = "";
      if (changeType !== "delete") {
        patch = git(repo.localPath, ["diff", "-U3", `${base}...${localRef}`, "--", path]).slice(0, 20_000);
      }
      files.push({ path: path.replaceAll("\\", "/"), changeType, patch });
    }
    return { repoId: repo.repoId, localPath: repo.localPath, baseRef: repo.baseRef, ref: localRef, files };
  } catch (error) {
    return {
      repoId: repo.repoId,
      localPath: repo.localPath,
      baseRef: repo.baseRef,
      ref: localRef,
      files: [],
      error: String(error instanceof Error ? error.message : error).slice(0, 400)
    };
  }
}

export function matchLocalRepo(
  config: AppConfig,
  azureRepoId?: string | null,
  azureRepoName?: string | null,
  azurePrId?: number
): AppConfig["repositories"][0] | undefined {
  const needle = [azureRepoName, azureRepoId].filter(Boolean).map((v) => String(v).toLowerCase());
  const named = config.repositories.find((repo) => {
    const folder = repo.localPath.replace(/\\/g, "/").split("/").pop()?.toLowerCase() || "";
    return needle.some((n) => n && (repo.repoId.toLowerCase() === n || folder === n || folder.includes(n)));
  });
  if (named) return named;
  if (Number.isFinite(azurePrId)) {
    for (const repo of config.repositories) {
      if (repo.role === "legacy" || !repo.localPath || !existsSync(repo.localPath)) continue;
      try {
        if (git(repo.localPath, ["ls-remote", "origin", `refs/pull/${azurePrId}/head`])) return repo;
      } catch {
        /* repo sin ese PR */
      }
    }
  }
  for (const repo of config.repositories) {
    if (repo.role === "legacy" || !repo.localPath || !existsSync(repo.localPath)) continue;
    const remote = gitRemote(repo.localPath).toLowerCase();
    if (needle.some((n) => n.length > 8 && remote.includes(n))) return repo;
  }
  return undefined;
}

function findPullRef(cwd: string, azurePrId: number): string {
  const head = git(cwd, ["ls-remote", "origin", `refs/pull/${azurePrId}/head`]);
  if (head) return `refs/pull/${azurePrId}/head`;
  const merge = git(cwd, ["ls-remote", "origin", `refs/pull/${azurePrId}/merge`]);
  if (merge) return `refs/pull/${azurePrId}/merge`;
  throw new Error(`No está el ref refs/pull/${azurePrId}/head en origin.`);
}

function resolveBase(cwd: string, baseRef: string): string {
  const candidates = [`origin/${baseRef}`, baseRef];
  for (const ref of candidates) {
    try {
      git(cwd, ["rev-parse", "--verify", ref]);
      return ref;
    } catch {
      /* siguiente */
    }
  }
  return baseRef;
}

function isReviewable(path: string): boolean {
  return /\.(js|jsx|ts|tsx|cs|vb|vue|html|css|json)$/i.test(path) && !/node_modules|dist\/|bin\/|obj\//i.test(path);
}

function gitRemote(cwd: string): string {
  try {
    return git(cwd, ["remote", "get-url", "origin"]);
  } catch {
    return "";
  }
}

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    timeout: 45_000,
    maxBuffer: 8_000_000,
    windowsHide: true
  }).trim();
}
