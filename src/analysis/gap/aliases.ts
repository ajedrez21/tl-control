import { normalizeLabel } from "./normalize.ts";
import type { NcsliteScreen, NwebScreen } from "./types.ts";

interface AliasRule {
  id: string;
  ncslite: RegExp;
  nweb: RegExp;
}

const RULES: AliasRule[] = [
  { id: "consultas-emisiones", ncslite: /consultas emisiones$/, nweb: /(scheduling\/daily|programaciondiaria|\/daily$)/ },
  { id: "movimientos-emisiones", ncslite: /movimientos programacion emisiones$/, nweb: /(scheduling\/daily|programaciondiaria|\/daily$)/ },
  { id: "consultas-programacion", ncslite: /consultas programacion$/, nweb: /(scheduling\/weekly|programacionsemanal|\/weekly$)/ },
  { id: "unidades", ncslite: /consultas (unidades|rutina)$/, nweb: /reports\/units|\/units$/ },
  { id: "invoice", ncslite: /invoice detail/, nweb: /reports\/invoice|\/invoice$/ },
  { id: "ingest", ncslite: /ingesta de materiales/, nweb: /mediatracker\/ingest|\/ingest$/ },
  { id: "features", ncslite: /tablas features$/, nweb: /reconciliation\/features|\/features$/ },
  { id: "marcas", ncslite: /tablas marcas$/, nweb: /brandlogos/ },
  { id: "certificaciones", ncslite: /(consultas|reportes) certificaciones$/, nweb: /programmingmcr|certific/ },
  { id: "reporte-emision", ncslite: /reporte bookeado|reporte de emision/, nweb: /advancescheduling/ }
];

export function aliasHits(ncslite: NcsliteScreen, nweb: NwebScreen): string[] {
  const left = normalizeLabel(ncslite.menuPath);
  const right = `${normalizeLabel(nweb.module)} ${normalizeLabel(nweb.screen)} ${nweb.path.toLowerCase()}`;
  return RULES.filter((rule) => rule.ncslite.test(left) && rule.nweb.test(right)).map((rule) => rule.id);
}
