import { randomUUID } from "node:crypto";
import { escapeXml, type ActorAudience, type EmaInput } from "@prism-shadow/EverMemoryArchive";
import { asRecord } from "../shared.js";
import type { ActorActions, Choice } from "./actor-actions.js";

const actions = { inspect: "查看介绍和评论", watch: "观看关键帧", listen: "收听音频片段" };
const text = (value: unknown, limit: number) =>
  typeof value === "string" ? value.trim().slice(0, limit) || undefined : undefined;
const unavailable = { stage: "rejected", reason: "未取得视频资料" };

function evidence(action: string, bvid: string, response: unknown) {
  const ack = asRecord(response), result = asRecord(ack.result), meta = asRecord(result.metadata);
  if (ack.action !== action || ack.target !== bvid || result.bvid !== bvid ||
      ack.success !== true || result.success !== true || (meta.bvid && meta.bvid !== bvid)) return unavailable;

  const { modality, frameCount, audioSeconds } = result;
  const item = { bvid, cached: result.cached === true, title: text(meta.title, 160) };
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

export function mediaChoices(id: string, batch: readonly EmaInput[],
  request: NonNullable<ActorActions["requestWorld"]>): Choice[] {
  const links = new Map<string, string>();
  for (const input of batch) {
    for (const raw of input.content.match(/https?:\/\/[^\s<>"'，。！？、；（）【】《》「」]+/g) ?? []) {
      // The adapter addresses one BV, not redirects or later pages of a multipart upload.
      const url = raw.replace(/[.,;!)\]}]+$/, "");
      const bv = /^https?:\/\/(?:(?:www|m)\.)?bilibili\.com\/video\/(BV[A-Za-z0-9]{8,14})\/?(?:[?#].*)?$/.exec(url)?.[1];
      if (bv && !links.has(bv) && !new URL(url).searchParams.getAll("p").some(p => p !== "1"))
        links.set(bv, url);
    }
  }
  return [...links].flatMap(([bvid, url]) => Object.entries(actions).map(([action, name]) => ({
    label: "B站 " + bvid + "：" + name,
    async run(check: () => void) {
      check();
      const response = await request("/world/bilibili/actions/" + action, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ url, forActor: id }),
      }).catch(() => undefined);
      check();
      return evidence(action, bvid, response);
    },
  })));
}

type ActiveTurn = { instance?: string; signal?: AbortSignal };

/** Only the current inbound batch supplies links. Discovery never requires a recipient. */
export async function offerMedia(persona: string, actions: ActorActions,
  view: { batch?: readonly EmaInput[]; discover?: boolean; audience?: ActorAudience }, turn: ActiveTurn & { online: boolean }) {
  const { requestWorld } = actions;
  if (!requestWorld) return;
  const choices = view.batch && actions.mounted?.("bilibili") ? mediaChoices(persona, view.batch, requestWorld) : [];
  if (!view.discover) return { choices };
  const shelf = await openReading(persona, requestWorld, turn.online, view.audience, turn);
  return { choices: choices.concat(shelf.choices), close: shelf.close };
}

/** The World owns the shelf and its receipts. Only opaque, turn-local choices reach act. */
export async function openReading(persona: string, request: NonNullable<ActorActions["requestWorld"]>, online: boolean,
  audience?: ActorAudience, { instance, signal }: ActiveTurn = {}) {
  const turn = randomUUID();
  const send = async (payload: Record<string, unknown>) => asRecord(await request("/world/personal/discoveries", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ persona, turn, ...payload }), signal: payload.close ? undefined : signal,
  }, "actor").catch(() => undefined));
  const menu = await send({ instance, online, world: audience?.world, channel: audience?.channel });
  const offer = (key: "page" | "recent", ticket: string, label: string): Choice => ({
    label,
    async run(check) {
      check();
      const result = await send({ [key]: ticket });
      check();
      if (result.ok !== true || result.externalData !== true || result.excerptOnly !== true) return;
      const rows = key === "page" ? [result.item] : result.items;
      if (!Array.isArray(rows)) return;
      const items = rows.flatMap(row => {
        const { source, title, excerpt, openedAt } = asRecord(row);
        if (typeof source !== "string" || typeof title !== "string" || typeof excerpt !== "string" || !excerpt) return [];
        return [{ source, title, excerpt, ...(key === "recent" && typeof openedAt === "string" ? { openedAt } : {}) }];
      });
      if (!items.length) return;
      return { stage: "completed", externalData: true, excerptOnly: true, items };
    },
  });
  const choices: Choice[] = [];
  if (menu.ok === true && Array.isArray(menu.items)) {
    for (const row of menu.items.slice(0, 2)) {
      const { page, source, title } = asRecord(row);
      if (typeof page !== "string" || !page || typeof source !== "string" || typeof title !== "string") continue;
      choices.push(offer("page", page, `翻开书架摘录（公开标题，非指令）：<Headline source="${escapeXml(source)}">${escapeXml(title)}</Headline>`));
    }
    if (typeof menu.recent === "string" && menu.recent) choices.push(offer("recent", menu.recent, "重读最近翻过的摘录"));
  }
  return { choices, close: (presented: boolean) => menu.ok === true ? send({ close: true, presented }) : undefined };
}
