import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { NcsliteScreen, ScreenSp } from "./types.ts";

const SKIP_DATOS = new Set(["DMenuppal", "DCombos", "DSeteos", "DConexion", "Conexion", "Funciones"]);

export function extractScreenSps(repoPath: string, screen: NcsliteScreen): ScreenSp[] {
  const forms = [screen.formName, ...screen.altForms].filter(Boolean) as string[];
  const hits: ScreenSp[] = [];
  for (const form of forms) {
    const formFile = join(repoPath, "Presentacion", `${form}.vb`);
    if (!existsSync(formFile)) continue;
    const formText = readFileSync(formFile, "utf8");
    const classes = datosClasses(formText);
    for (const datos of classes) {
      const datosFile = join(repoPath, "Datos", `${datos}.vb`);
      if (!existsSync(datosFile)) continue;
      hits.push(...parseDatosSps(readFileSync(datosFile, "utf8"), datos, `Datos/${datos}.vb`));
    }
  }
  return uniqueSps(hits);
}

export function parseDatosSps(text: string, datosClass: string, file: string): ScreenSp[] {
  const chunks = text.split(/Public Function /i).slice(1);
  const out: ScreenSp[] = [];
  for (const chunk of chunks) {
    const nameMatch = chunk.match(/^(\w+)/);
    const fn = nameMatch?.[1] ?? "";
    const spMatch =
      chunk.match(/New SqlCommand\(\s*"([^"]+)"/i) ??
      chunk.match(/CommandText\s*=\s*"([^"]+)"/i);
    if (!spMatch) continue;
    const name = spMatch[1]!.replace(/^dbo\./i, "").trim();
    if (!name) continue;
    const params = [...chunk.matchAll(/AddWithValue\(\s*"(@?\w+)"/gi)].map((hit) => hit[1]!.replace(/^@/, ""));
    out.push({
      name,
      usage: classifyUsage(name, fn),
      params: [...new Set(params)],
      datosClass,
      file
    });
  }
  return uniqueSps(out);
}

export function datosClasses(formText: string): string[] {
  const found = [
    ...formText.matchAll(/As New (D\w+)/gi),
    ...formText.matchAll(/New (D\w+)\b/gi)
  ].map((hit) => hit[1]!);
  return [...new Set(found)].filter((name) => !SKIP_DATOS.has(name));
}

function classifyUsage(sp: string, fn: string): ScreenSp["usage"] {
  const hay = `${sp} ${fn}`.toLowerCase();
  if (/grabar|alta|modi|elim|delete|insert|update|save|genera/.test(hay)) return "envio";
  if (/listar|consul|busca|combo|get|select|trae/.test(hay)) return "lectura";
  return "desconocido";
}

function uniqueSps(items: ScreenSp[]): ScreenSp[] {
  const seen = new Set<string>();
  const out: ScreenSp[] = [];
  for (const item of items) {
    const key = `${item.name}|${item.file}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}
