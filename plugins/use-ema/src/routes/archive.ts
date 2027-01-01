import { readArtifact } from "@prism-shadow/ema-persona/card.js";
import { exportSnapshot, readPersonaArchive, restoreSnapshot } from "@prism-shadow/ema-persona/snapshot.js";
import { getTrajectory } from "@prism-shadow/ema-cognition/weekly-trail.js";
import { edit } from "./edits.js";
import { archivePersona, error, noStore } from "./memory.js";
import type { OperationContext, Routes } from "./types.js";

function archive(ctx: OperationContext) {
  const target = archivePersona(ctx);
  if ("status" in target) return target;
  return {
    status: 200, headers: noStore,
    body: { ok: true, personaId: target.id, ...readPersonaArchive(ctx.globalCfg, target) },
  };
}

function trajectory(ctx: OperationContext) {
  const target = archivePersona(ctx);
  if ("status" in target) return target;
  const { id, dir } = target, weeks = Number(ctx.query.weeks ?? 4);
  if (![4, 8, 12].includes(weeks)) return error(400, "Choose 4, 8 or 12 weeks.");
  return { status: 200, headers: noStore, body: getTrajectory(dir, id, ctx.globalCfg.activities?.personas[id], weeks) };
}

function artifact(ctx: OperationContext) {
  const target = archivePersona(ctx);
  if ("status" in target) return target;
  const value = readArtifact(target.dir, target.id, ctx.params.file);
  if ("missing" in value && value.missing) return error(404, value.missing);
  if ("unsupported" in value && value.unsupported) return error(400, value.unsupported);
  return { status: 200, headers: noStore, body: { success: true, ...value } };
}

function exportBackup({ params: { id }, query, globalCfg }: OperationContext) {
  try {
    const body = exportSnapshot(globalCfg, id, query.includeColdArchive === "1" || query.includeColdArchive === "true");
    if (!body) return error(404, `Persona "${id}" not found.`);
    const filename = `ema-snapshot-${id}-${body.exportedAt.slice(0, 10)}.json`;
    return { status: 200, headers: { ...noStore, "content-disposition": `attachment; filename="${filename}"` }, body };
  } catch (e) {
    return e instanceof RangeError
      ? error(413, "Cognitive state or cold archive exceeds the portable snapshot limit.")
      : error(500, "Cannot export a consistent cognitive state and cold archive.");
  }
}

function restoreBackup(ctx: OperationContext) {
  const { body, params: { id } } = ctx;
  if (!("backup" in body) || Object.keys(body).length !== 1) return error(400, "Expected a backup only.");
  // Replays must reach the existing receipt, not fail the new-ID check a second time.
  return edit(ctx, "import", "", () => {
    try {
      const result = restoreSnapshot(ctx.globalCfg, id, body.backup);
      if ("error" in result) return error(400, result.error);
      if ("conflict" in result) return error(409, result.conflict);
      return { status: 201, headers: noStore, body: result, change: { summary: "已从备份导入伙伴", id } };
    } catch { return error(500, "Failed to restore companion backup."); }
  });
}

export const archiveRoutes = {
  "GET /personas/:id/backup": exportBackup,
  "POST /personas/:id/backup": { edit: true, handle: restoreBackup },
  "GET /personas/:id/archive": archive,
  "GET /personas/:id/trajectory": trajectory,
  "GET /personas/:id/artifacts/:file": artifact,
} satisfies Routes;
