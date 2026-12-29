import type { ActorAudience, EmaInput } from "@prism-shadow/EverMemoryArchive";
import { asRecord } from "../shared.js";
import type { ActorActions, World, Worlds } from "./actor-actions.js";

type RequestWorld = NonNullable<ActorActions["requestWorld"]>;
type View = { batch?: readonly EmaInput[]; discover?: boolean; audience?: ActorAudience };
type Turn = { instance?: string; signal?: AbortSignal; online: boolean; facts?: string[] };
const rejected = { stage: "rejected", reason: "unavailable" };
const only = (args: Record<string, unknown>, ...keys: string[]) =>
  Object.keys(args).every(key => keys.includes(key));
const actions = {
  inspect: "{url} 查看介绍和评论",
  watch: "{url} 查看抽样画面",
  listen: "{url} 收听音频片段",
};
const text = (value: unknown, limit: number) =>
  typeof value === "string" ? value.trim().slice(0, limit) || undefined : undefined;
const unavailable = { stage: "rejected", reason: "未取得视频资料" };

function evidence(action: string, bvid: string, response: unknown) {
  const ack = asRecord(response), result = asRecord(ack.result), meta = asRecord(result.metadata);
  if (ack.action !== action || ack.target !== bvid || result.bvid !== bvid ||
      ack.success !== true || result.success !== true || (meta.bvid && meta.bvid !== bvid)) return unavailable;

  const { modality, frameCount, audioSeconds } = result;
  const item = { externalData: true, bvid, cached: result.cached === true, title: text(meta.title, 160) };
  // A budget fallback can be a successful inspection without a single frame or sample.
  if (modality === "metadata_only") {
    const desc = text(meta.desc, 600);
    const comments = Array.isArray(meta.topComments)
      ? meta.topComments.slice(0, 3).map(c => text(asRecord(c).content, 180)).filter(Boolean) : [];
    if (!item.title && !desc && !comments.length) return unavailable;
    return {
      ...item, modality, author: text(meta.author, 80), desc, comments,
      ...(action === "inspect" ? { stage: "completed" }
        : { stage: "rejected", reason: "仅取得文字详情，未看画面、未听音频" }),
    };
  }
  const observation = text(result.observation, 1200);
  if (!observation) return unavailable;
  const sensed = { ...item, modality, stage: "completed", observation };
  if (action === "watch" && modality === "frames" && typeof frameCount === "number" &&
      Number.isSafeInteger(frameCount) && frameCount > 0) return { ...sensed, frameCount };
  if (action === "listen" && modality === "audio_clip" && typeof audioSeconds === "number" &&
      Number.isFinite(audioSeconds) && audioSeconds > 0) return { ...sensed, audioSeconds };
  return unavailable;
}

// Only a URL present in this batch grants access. The clean form is an alias,
// not permission to vary the query, follow redirects or pick another part.
function bilibili(persona: string, batch: readonly EmaInput[], request: RequestWorld,
  signal?: AbortSignal): World | undefined {
  const links = new Map<string, string>();
  const aliases = new Map<string, string>();
  for (const input of batch) {
    for (const raw of input.content.match(/https?:\/\/[^\s<>"'，。！？、；（）【】《》「」]+/g) ?? []) {
      const url = raw.replace(/[.,;!)\]}]+$/, "");
      const bv = /^https?:\/\/(?:(?:www|m)\.)?bilibili\.com\/video\/(BV[A-Za-z0-9]{8,14})\/?(?:[?#].*)?$/.exec(url)?.[1];
      if (!bv || new URL(url).searchParams.getAll("p").some(p => p !== "1")) continue;
      links.set(url, bv);
      const clean = "https://www.bilibili.com/video/" + bv;
      if (!aliases.has(clean)) aliases.set(clean, url);
    }
  }
  if (!links.size) return;
  return async (action, args, check) => {
    check();
    if (action === undefined && only(args)) return { stage: "completed", actions, urls: [...aliases.keys()] };
    if (!action || !Object.hasOwn(actions, action) || !only(args, "url") || typeof args.url !== "string")
      return rejected;
    const url = links.has(args.url) ? args.url : aliases.get(args.url);
    const bv = url && links.get(url);
    if (!bv) return rejected;
    const response = await request("/world/bilibili/actions/" + action, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ url, forActor: persona }), signal,
    }).catch(() => undefined);
    check();
    return evidence(action, bv, response);
  };
}

const reading = {
  list: "{q?, offset?} 按原序查书架标题。q 可查来源、标题、作者或标签，翻页用 nextOffset。",
  open: "{item} 打开指定在架摘录。item 取自目录。",
};

function shelf(persona: string, request: RequestWorld, audience: ActorAudience | undefined,
  { instance, online, signal, facts }: Turn): World {
  const binding = { persona, instance, online, world: audience?.world, channel: audience?.channel };
  async function send(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    try {
      return asRecord(await request("/world/personal/discoveries", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...binding, ...payload }), signal,
      }, "actor"));
    } catch { return {}; }
  }

  // DiscoveryShelf owns the in-flight refresh and its lifetime. No catalogue
  // is fetched into the turn until the actor explicitly asks for it.
  if (online) void send({ refreshOnly: true }).then(({ ok, readable }) => {
    if (ok === true && readable === true && !signal?.aborted) facts?.push("公共书架有可读摘录。");
  });
  return async (action, args, check) => {
    check();
    if (action === undefined && only(args)) return { stage: "completed", actions: reading };
    // ReadingDesk validates the query and projects only public catalogue fields.
    if (action === "list" && only(args, "q", "offset")) {
      const { ok, count, items, guidance, nextOffset } = await send({ q: args.q, offset: args.offset });
      check();
      return ok === true && Array.isArray(items)
        ? { stage: "completed", externalData: true, count, items, guidance, nextOffset } : rejected;
    }
    if (action !== "open" || !only(args, "item") || args.item === undefined) return rejected;
    const result = await send({ item: args.item });
    check();
    if (result.ok !== true || result.externalData !== true || result.excerptOnly !== true) return rejected;
    const { source, title, excerpt } = asRecord(result.item);
    if (typeof source !== "string" || typeof title !== "string" || typeof excerpt !== "string" || !excerpt.trim())
      return rejected;
    return { stage: "completed", externalData: true, excerptOnly: true, items: [{ source, title, excerpt }] };
  };
}

export function mediaWorlds(persona: string, actions: ActorActions, view: View, turn: Turn): Worlds {
  const worlds: Worlds = {};
  const { requestWorld } = actions;
  if (!requestWorld || turn.signal?.aborted) return worlds;
  if (view.batch?.length && actions.mounted?.("bilibili")) {
    const world = bilibili(persona, view.batch, requestWorld, turn.signal);
    if (world) worlds.bilibili = world;
  }
  if (view.discover && turn.instance && (turn.online || view.audience))
    worlds.shelf = shelf(persona, requestWorld, view.audience, turn);
  return worlds;
}
