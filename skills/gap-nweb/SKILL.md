---
name: tl-gap-nweb
description: Compara pantallas NCSLite vs NWeb y genera historias FE/BE en NWEBSprint 1. Usar con /gap-nweb.
---

# /gap-nweb

## Entradas

- Repos locales: frontend NWeb, backend NWebCore, NCSLite (`repositories.ncslite.localPath`).
- Destino Azure: `gapMigration.iterationPath` (NWEBSprint 1 / team NCSL to NWEB). No usa el sprint Select 82.

## Procedimiento

1. `npx tsx src/cli/index.ts gap-scan`
2. Revisar faltantes en el dashboard `#/gap` o `gap --status missing`.
3. `npx tsx src/cli/index.ts gap-prepare` (o ids sueltos). Genera historia + subtareas BE/FE con el mismo formato que prepare-story.
4. Aprobar en dashboard o dejar review `approved`.
5. `npx tsx src/cli/index.ts gap-publish --confirm` con `writes.enabled`. Idempotente por tag `tlc-gap-…`.

Las pantallas que ya están en NWeb no se recrean. Frontend: menú accordion **NCSLite** (permiso `NCSL`) + submenu por pantalla + `api.post` + DTO (patrón Invoice). UI en **inglés** (títulos, filtros, botones, columnas) aunque NCSLite esté en español. La subtarea FE incluye un **HTML preview** de la pantalla (layout NCSLite + look NWeb) para usar de base. Backend: POST+DTO + SP de NCSLite en `currentStoredProc`.

## Límites de código

- Solo lectura en repos de producto. Escritura Azure: historias/tareas del gap, no código NWeb/NCSLite.
