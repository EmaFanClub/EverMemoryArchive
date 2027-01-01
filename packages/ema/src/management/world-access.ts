import type { WorldClient } from "../world/world-client.js";
import { readRequestBytesBounded } from "@prism-shadow/ema-world/router.js";

// Mounted ONLY on the user-authenticated Studio router. Not registered on
// EmaRouter, /world/*, actor tools, chat, or the workbench agent bridge.
export async function worldAccessRoute(req: Request, service?: WorldClient["access"]): Promise<Response> {
  const reply = (status: number, data: unknown) =>
    Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
  const site = req.headers.get("sec-fetch-site");
  if (
    (site && site !== "same-origin" && site !== "none") ||
    req.headers.get("x-ema-workbench") !== "world-access"
  )
    return reply(403, { error: "请从 EMA 工坊管理权限。" });
  const unavailable = () => reply(503, { error: "世界权限服务未就绪。" });
  if (!service) return unavailable();
  if (req.method === "GET") {
    try { return reply(200, { requests: await service.list() }); }
    catch { return unavailable(); }
  }
  if (req.method !== "POST") return reply(405, { error: "仅支持读取和审批。" });
  if (req.headers.get("content-type") !== "application/json")
    return reply(415, { error: "请使用 JSON。" });
  try {
    const body = JSON.parse(new TextDecoder().decode(await readRequestBytesBounded(req, 2048)));
    if (typeof body.id !== "string" || Object.keys(body).some(k => !["id", "action", "duration"].includes(k)))
      throw Error();
    await service.decide(body.id, body.action, body.duration);
  } catch {
    return reply(409, { error: "申请已变化、来源未配置或此项不支持该期限。请刷新后重试。" });
  }
  // The decision is committed. Studio refreshes the list independently.
  return reply(200, {});
}
