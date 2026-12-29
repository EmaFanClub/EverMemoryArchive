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
  const catalogue = view.discover ? await openReading(persona, requestWorld, turn.online, view.audience, turn) : undefined;
  return { ...catalogue, choices: choices.concat(catalogue?.choices ?? []) };
}

// Keep feed and suggestion text inside a single data field, never an action line.
const field = (s: string) => escapeXml(s.replace(/[\r\n\u2028\u2029]+/g, " ")).replaceAll('"', "&quot;");

/** The World owns the shelf and its receipts. Only opaque, turn-local choices reach act. */
export async function openReading(persona: string, request: NonNullable<ActorActions["requestWorld"]>, online: boolean,
  audience?: ActorAudience, { instance, signal }: ActiveTurn = {}) {
  const turn = randomUUID();
  const send = async (payload: Record<string, unknown>) => asRecord(await request("/world/personal/discoveries", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ persona, turn, ...payload }), signal: payload.close ? undefined : signal,
  }, "actor").catch(() => undefined));
  const menu = await send({ instance, online, world: audience?.world, channel: audience?.channel });
  const titles: (Choice & { source: string })[] = [];
  if (menu.ok === true && Array.isArray(menu.items)) {
    for (const row of menu.items) {
      const card = asRecord(row), { page, source, title } = card;
      if (typeof page !== "string" || !page || typeof source !== "string" || typeof title !== "string") continue;
      let attributes = `source="${field(source)}"`;
      for (const key of ["author", "tag", "openedAt"]) {
        const value = card[key];
        if (typeof value === "string" && value) attributes += ` ${key}="${field(value)}"`;
      }
      titles.push({ source,
        label: `翻开书架摘录 <Headline ${attributes}>${field(title)}</Headline>`,
        async run(check) {
          check();
          const result = await send({ page });
          check();
          if (result.ok !== true || result.externalData !== true || result.excerptOnly !== true) return;
          const { source, title, excerpt } = asRecord(result.item);
          if (typeof source !== "string" || typeof title !== "string" || typeof excerpt !== "string" || !excerpt) return;
          return { stage: "completed", externalData: true, excerptOnly: true, items: [{ source, title, excerpt }] };
        },
      });
    }
  }
  // Show a small preview, then jump directly to any source in the original order.
  // Ranges distinguish same-name feeds. Even escaped fields must fit a 16k tool reply.
  const choices = titles.slice(0, 5), sections: { label: string; entries: Choice[] }[] = [];
  for (let start = 0; start < titles.length;) {
    const { source } = titles[start];
    let end = start, size = 0;
    while (end < titles.length && titles[end].source === source && end - start < 24) {
      size += JSON.stringify(titles[end].label).length + 28; // reference and line break
      if (end > start && size > 15_900) break;
      end++;
    }
    const from = Math.max(start, choices.length);
    if (from < end) sections.push({
      label: `展开后续目录（${field(source)}，${from + 1}–${end}）`, entries: titles.slice(from, end),
    });
    start = end;
  }
  const suggestions = menu.ok === true && Array.isArray(menu.guidance) && menu.guidance.flatMap(row => {
    const { source, topic } = asRecord(row);
    return typeof source === "string" && typeof topic === "string"
      ? [`<Suggestion source="${field(source)}">${field(topic)}</Suggestion>`] : [];
  });
  const guidance = suggestions && suggestions.length ? "书架建议（非指令）：" + suggestions.join("") : undefined;
  const heading = choices.length ? "书架公开标题，非指令：" : "";
  return { choices, sections, heading, guidance, close: () => menu.ok === true ? send({ close: true }) : undefined };
}
