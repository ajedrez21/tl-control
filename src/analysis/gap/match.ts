import { aliasHits } from "./aliases.ts";
import { jaccard, normalizeLabel, tokensOf } from "./normalize.ts";
import type { NcsliteScreen, NwebScreen, ScreenMatch } from "./types.ts";

const DONE_SCORE = 80;

export function matchScreen(ncslite: NcsliteScreen, nwebScreens: NwebScreen[]): ScreenMatch[] {
  const scored = nwebScreens
    .map((nweb) => scorePair(ncslite, nweb))
    .filter((row) => row.score >= 55)
    .sort((a, b) => b.score - a.score);
  const best = scored[0]?.score ?? 0;
  return scored.filter((row) => row.score >= Math.max(DONE_SCORE, best - 5) || row.score >= DONE_SCORE).slice(0, 4);
}

export function isDone(matches: ScreenMatch[]): boolean {
  return matches.some((row) => row.score >= DONE_SCORE);
}

function scorePair(ncslite: NcsliteScreen, nweb: NwebScreen): ScreenMatch {
  const left = normalizeLabel(ncslite.screen);
  const right = normalizeLabel(nweb.screen);
  const leftPath = normalizeLabel(ncslite.menuPath);
  const rightPath = normalizeLabel(`${nweb.module} ${nweb.path}`);
  const aliases = aliasHits(ncslite, nweb);
  let score = 0;
  let reason = "sin coincidencia fuerte";
  if (left && left === right) {
    score = 100;
    reason = "mismo nombre de pantalla";
  } else if (aliases.length) {
    score = 92;
    reason = `alias ${aliases.join(", ")}`;
  } else {
    const leftTokens = tokensOf(`${ncslite.screen} ${ncslite.formName ?? ""}`);
    const rightTokens = tokensOf(`${nweb.screen} ${nweb.module} ${nweb.path}`);
    const overlap = jaccard(leftTokens, rightTokens);
    if (overlap >= 0.72) {
      score = 84;
      reason = "tokens equivalentes";
    } else if (rightPath.includes(left) && left.length >= 6) {
      score = 78;
      reason = "nombre contenido en ruta NWeb";
    } else if (leftPath.includes(right) && right.length >= 6) {
      score = 74;
      reason = "nombre NWeb contenido en menú NCSLite";
    } else if (overlap >= 0.5) {
      score = 62;
      reason = "solapamiento parcial";
    }
  }
  return { nweb, score, reason };
}
