import type { World } from "@prism-shadow/ema-action";

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const rejected = { stage: "rejected", reason: "unavailable" };
const only = (args: Record<string, unknown>, ...keys: string[]) =>
  Object.keys(args).every(key => keys.includes(key));
const videoActions = {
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
export function media(urls: readonly string[], run: (action: string, url: string) => Promise<unknown>): World | undefined {
  const links = new Map<string, string>();
  const aliases = new Map<string, string>();
  for (const url of urls) {
    const bv = /^https?:\/\/(?:(?:www|m)\.)?bilibili\.com\/video\/(BV[A-Za-z0-9]{8,14})\/?(?:[?#].*)?$/.exec(url)?.[1];
    if (!bv || new URL(url).searchParams.getAll("p").some(p => p !== "1")) continue;
    links.set(url, bv);
    const clean = "https://www.bilibili.com/video/" + bv;
    if (!aliases.has(clean)) aliases.set(clean, url);
  }
  if (!links.size) return;
  return async (action, args, check) => {
    check();
    if (action === undefined && only(args)) return { stage: "completed", actions: videoActions, urls: [...aliases.keys()] };
    if (!action || !Object.hasOwn(videoActions, action) || !only(args, "url") || typeof args.url !== "string")
      return rejected;
    const url = links.has(args.url) ? args.url : aliases.get(args.url);
    const bv = url && links.get(url);
    if (!url || !bv) return rejected;
    const response = await run(action, url).catch(() => undefined);
    check();
    return evidence(action, bv, response);
  };
}
