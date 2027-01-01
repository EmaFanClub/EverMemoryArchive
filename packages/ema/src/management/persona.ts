import type { CardFiles, ProfileEdit } from "@prism-shadow/ema-persona/card.js";
import { toErrorMessage } from "../shared.js";
import type { WorkbenchContext, WorkbenchRoutes } from "./workbench.js";
import {
  appendChapterLine, getPersona, listPersonaCards, listPersonas, resolveTargetPersonaId,
  trainPersona, updatePersona, updatePersonaAvatar, updatePersonaProfile,
} from "../personas/persona-store.js";
import { edit, profileChange } from "./studio-edits.js";

const missingId = "Missing required 'id' parameter.";
const problem = (error: unknown, status = 400) => ({ status, body: { error: toErrorMessage(error) } });

function saveProfile(ctx: WorkbenchContext) {
  const input = (ctx.body ?? {}) as ProfileEdit;
  if (!input.id) return problem(missingId);
  return edit(ctx, "persona", input.id, () => {
    if (ctx.studioEdit) {
      const fields = (["displayName", "owner"] as const).filter(key => input[key] !== undefined);
      if (Object.keys(input).some(key => !["id", "expected", "displayName", "owner"].includes(key)) ||
          fields.some(key => typeof input[key] !== "string") ||
          !fields.some(key => input[key] !== input.expected?.[key])) return problem("修改信息不完整。");
      if (fields.some(key => typeof input.expected?.[key] !== "string"))
        return problem("请先核对当前资料。", 409);
    }
    try {
      const result = updatePersonaProfile(input, ctx.personasDir, ctx.globalCfg);
      if (!result.success) return { status: 409, body: result };
      const { before, ...body } = result;
      return { status: 200, body, change: profileChange(before, body.persona.profile) };
    } catch (err) {
      return problem(err, toErrorMessage(err).includes("not found") ? 404 : 400);
    }
  });
}

function saveAvatar(ctx: WorkbenchContext) {
  const { id, dataUrl } = (ctx.body ?? {}) as { id?: string; dataUrl?: string };
  if (!id || !dataUrl) return problem("Missing required 'id' or 'dataUrl' parameter.");
  return edit(ctx, "persona", id, () => {
    try {
      const body = updatePersonaAvatar(id, dataUrl, ctx.personasDir);
      return { status: 200, body, change: { summary: "已修改头像" } };
    } catch (err) { return problem(err); }
  });
}

function appendLine({ body, personasDir }: WorkbenchContext) {
  const { id, chapterId, line } = (body ?? {}) as {
    id?: string; chapterId?: string; line?: Parameters<typeof appendChapterLine>[2];
  };
  if (!id || !line?.text) return problem("Missing required 'id' or 'line' parameters.");
  try { return { status: 200, body: appendChapterLine(id, chapterId || "", line, personasDir) }; }
  catch (err) { return problem(err); }
}

export const personaRoutes = {
  "GET /persona-cards": ({ personasDir, runtime }) => ({
    status: 200, body: { cards: listPersonaCards(personasDir, runtime.builtinPersonas) },
  }),
  "GET /personas": ({ personasDir }) => ({ status: 200, body: { personas: listPersonas(personasDir) } }),
  "GET /persona"({ query, personasDir, globalCfg }) {
    const id = resolveTargetPersonaId(query.id, personasDir);
    if (!id) return problem("No persona found. Import a character card or create one in Step 1.", 404);
    try {
      const persona = getPersona(id, personasDir, globalCfg);
      return persona ? { status: 200, body: { success: true, persona } } : problem(`Persona '${id}' not found.`, 404);
    } catch (err) { return problem(err); }
  },
  "POST /persona/profile": { edit: true, handle: saveProfile },
  "POST /persona/avatar": { edit: true, handle: saveAvatar },
  "POST /persona/append-line": appendLine,
  "POST /persona/story": appendLine,
  "POST /persona/update"({ body, personasDir }) {
    const data = (body ?? {}) as CardFiles & { id?: string };
    if (!data.id) return problem(missingId);
    try { return { status: 200, body: updatePersona(data.id, data, personasDir) }; }
    catch (err) { return problem(err); }
  },
  "POST /persona/train"({ body, personasDir, globalCfg }) {
    const id = resolveTargetPersonaId((body as { id?: string } | undefined)?.id, personasDir);
    if (!id) return problem(missingId);
    try { return { status: 200, body: trainPersona(id, personasDir, globalCfg) }; }
    catch (err) { return problem(err); }
  },
} satisfies WorkbenchRoutes;
