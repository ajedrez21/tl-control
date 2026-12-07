import { existsSync } from "node:fs";
import type { AppConfig, GapMigrationConfig } from "../../config/types.ts";
import { inspectRepo, type RepoSnapshot } from "../../adapters/git/repos.ts";

export interface GapContext {
  gap: GapMigrationConfig;
  ncslite: RepoSnapshot & { localPath: string };
  frontend: RepoSnapshot & { localPath: string };
  backend: RepoSnapshot & { localPath: string };
  warning: string | null;
}

export function resolveGapContext(config: AppConfig): GapContext {
  const gap = config.gapMigration;
  if (!gap?.iterationPath) {
    throw new Error("Falta gapMigration.iterationPath. Agregá el sprint NCSL to NWEB en config/tl-control.json.");
  }
  const ncsliteCfg = config.repositories.find((repo) => repo.repoId === (gap.sourceRepoId || "ncslite") || repo.role === "legacy");
  const frontendCfg = config.repositories.find((repo) => repo.role === "frontend" || repo.repoId === "frontend");
  const backendCfg = config.repositories.find((repo) => repo.role === "backend" || repo.repoId === "backend");
  if (!ncsliteCfg) {
    throw new Error("Falta repositories.ncslite (role legacy). Cargá localPath del repo NCSLite.");
  }
  if (!ncsliteCfg.localPath) {
    throw new Error("Falta repositories.ncslite.localPath. Sin eso no puedo leer el menú de NCSLite.");
  }
  if (!existsSync(ncsliteCfg.localPath)) {
    throw new Error(`NCSLite no es accesible en ${ncsliteCfg.localPath}.`);
  }
  if (!frontendCfg?.localPath) {
    throw new Error("Falta repositories.frontend.localPath. Sin eso no puedo comparar pantallas de NWeb.");
  }
  if (!backendCfg?.localPath) {
    throw new Error("Falta repositories.backend.localPath.");
  }
  const warnings: string[] = [];
  if (!existsSync(frontendCfg.localPath)) warnings.push("Frontend NWeb inaccesible.");
  if (!existsSync(backendCfg.localPath)) warnings.push("Backend NWeb inaccesible.");
  return {
    gap,
    ncslite: { ...inspectRepo(ncsliteCfg.repoId, ncsliteCfg.localPath, ncsliteCfg.baseRef), localPath: ncsliteCfg.localPath },
    frontend: { ...inspectRepo(frontendCfg.repoId, frontendCfg.localPath, frontendCfg.baseRef), localPath: frontendCfg.localPath },
    backend: { ...inspectRepo(backendCfg.repoId, backendCfg.localPath, backendCfg.baseRef), localPath: backendCfg.localPath },
    warning: warnings.length ? warnings.join(" ") : null
  };
}
