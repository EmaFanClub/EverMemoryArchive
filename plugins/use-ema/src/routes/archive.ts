import { SAFE_SEGMENT_RE } from "@prism-shadow/ema-core/config.js";
import { readArtifact } from "@prism-shadow/ema-persona/card.js";
import { currentOrigin, setOrigin } from "@prism-shadow/ema-persona/origin-store.js";
import { exportSnapshot, readPersonaArchive, restoreSnapshot } from "@prism-shadow/ema-persona/snapshot.js";
import { findPersonaDirectory } from "@prism-shadow/ema-persona/store.js";
import { getTrajectory } from "@prism-shadow/ema-cognition/weekly-trail.js";
import { edit } from "./edits.js";
import { archivePersona, error, noStore, text } from "./memory.js";
import type { OperationContext, Routes } from "./types.js";

function archive({ globalCfg, query }: OperationContext) {
  const target = archivePersona(globalCfg.personasDir, text(query.id));
  if ("status" in target) return target;
  return {
    status: 200, headers: noStore,
    body: { ok: true, personaId: target.id, ...readPersonaArchive(globalCfg, target) },
  };
}

function trajectory({ query, globalCfg }: OperationContext) {
  const target = archivePersona(globalCfg.personasDir, text(query.id));
  if ("status" in target) return target;
  const { id, dir } = target, weeks = Number(query.weeks ?? 4);
  if (![4, 8, 12].includes(weeks)) return error(400, "Choose 4, 8 or 12 weeks.");
  return { status: 200, headers: noStore, body: getTrajectory(dir, id, globalCfg.activities?.personas[id], weeks) };
}

function artifact({ query, globalCfg: { personasDir } }: OperationContext) {
  const id = text(query.id);
  if (id && !SAFE_SEGMENT_RE.test(id)) return error(400, "Invalid persona id.");
  const target = findPersonaDirectory(id, personasDir);
  if (!target) return error(404, id ? `Persona '${id}' not found.` : "No persona found.");
  const value = readArtifact(target.dir, target.id, (query.file || "persona.toml").trim());
  if ("missing" in value && value.missing) return error(404, value.missing);
  if ("unsupported" in value && value.unsupported) return error(400, value.unsupported);
  return { status: 200, headers: noStore, body: { success: true, ...value } };
}

function origin(ctx: OperationContext) {
  const { globalCfg: { personasDir }, method, query, body } = ctx;
  const id = text(query.id);
  if (!SAFE_SEGMENT_RE.test(id)) return error(400, "需要有效的角色。");
  if (ctx.studioEdit && (method !== "POST" || body.confirm !== true || query.id !== id || id !== body.id || typeof body.revision !== "number"))
    return error(400, "修改信息不完整。");
  return edit(ctx, "origin", id, () => {
    const target = findPersonaDirectory(id, personasDir);
    if (!target?.published) return error(404, "角色不存在。");
    if (method !== "GET" && method !== "POST") return error(405, "仅支持读取和确认应用。");
    const unavailable = error(409, "无法安全读写出场设定，原有内容未覆盖。");
    try {
      const result = method === "GET" ? { state: currentOrigin(target.dir), changed: false } : setOrigin(target.dir, body);
      if (result === "invalid") return error(400, "请核对角色、设定和确认状态。");
      if (result === "stale") return error(409, "另一处已更新设定，请重新加载后核对。");
      if (!result.state) return unavailable;
      return {
        status: 200, headers: noStore, body: result.state,
        change: result.changed ? { summary: "已更新出场设定" } : undefined,
      };
    } catch { return unavailable; }
  });
}

function exportBackup({ query, globalCfg }: OperationContext) {
  const id = text(query.id || query.persona);
  if (!id) return error(400, "id query parameter is required.");
  if (!SAFE_SEGMENT_RE.test(id)) return error(400, `Invalid persona id: '${id}'`);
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
  const { body } = ctx;
  const id = text(body.targetPersonaId);
  if (!id || (ctx.studioEdit && id !== body.targetPersonaId)) return error(400, "targetPersonaId is required.");
  if (!SAFE_SEGMENT_RE.test(id)) return error(400, `Invalid targetPersonaId: '${id}'`);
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
  "GET /persona/backup": exportBackup,
  "POST /persona/backup/restore": { edit: true, handle: restoreBackup },
  "* /persona/origin-taste": { edit: true, json: true, handle: origin },
  "GET /persona/archive": archive,
  "GET /persona/trajectory": trajectory,
  "GET /persona/artifact": artifact,
} satisfies Routes;
