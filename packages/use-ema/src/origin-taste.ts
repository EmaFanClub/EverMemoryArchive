// Shared by Studio's dry run and the companion's real shelf. No transcript inputs.
export const facets = ["home", "story", "sound", "wander"] as const;
export type Facet = (typeof facets)[number];
export type Taste = { facets: Facet[]; skipGags: boolean; seek: string[]; skip: string[] };
export type Edition = { revision: number; updated: number; taste: Taste | null };
export type OriginState = { id: string; revision: number; editions: Edition[] };

export const template = (): Taste => ({ facets: [...facets], skipGags: true, seek: [], skip: [] });
export const blank = (): Taste => ({ facets: [], skipGags: false, seek: [], skip: [] });
export const descriptions: Record<Facet, string> = {
  home: "会回到自己喜欢的作品里，不必把所有发现都分享出去。",
  story: "爱读书，会惦记故事里的人，愿意把同一本书慢慢读下去。",
  sound: "爱听歌，容易被旋律和气氛吸引，有自己的口味。",
  wander: "偶尔顺着一位作者、一件乐器，走到没去过的地方。",
};
const topics = (x: unknown): x is string[] =>
  Array.isArray(x) &&
  x.length <= 6 &&
  x.every((s) => typeof s === "string" && s === s.trim() && /^[\p{L}\p{N}· -]{1,16}$/u.test(s)) &&
  new Set(x).size === x.length;
export function validTaste(v: unknown): v is Taste {
  if (!v || typeof v !== "object") return false;
  const t = v as Taste;
  return (
    Object.keys(t).length === 4 &&
    Array.isArray(t.facets) &&
    t.facets.every((f) => facets.includes(f)) &&
    new Set(t.facets).size === t.facets.length &&
    typeof t.skipGags === "boolean" &&
    topics(t.seek) &&
    topics(t.skip) &&
    !t.seek.some((s) => t.skip.includes(s)) &&
    (t.facets.length > 0 || t.skipGags || t.seek.length > 0 || t.skip.length > 0)
  );
}
export function describe(t: Taste) {
  return [
    ...t.facets.map((f) => descriptions[f]),
    ...(t.seek.length ? ["也会留意：" + t.seek.join("、") + "。"] : []),
    ...(t.skipGags ? ["不主动找搞笑段子。可以有自己的幽默，不为逗人而找笑料。"] : []),
    ...(t.skip.length ? ["闲逛时略过：" + t.skip.join("、") + "。"] : []),
  ];
}
export type Headline = { title: string; excerpt?: string; tag?: string };
const fold = (s: string) => s.normalize("NFKC").toLowerCase();
export function affinity(x: Headline, t: Taste): "pass" | "draw" | "open" {
  const text = fold([x.title, x.tag, x.excerpt].join(" "));
  const hit = (s: string) => text.includes(fold(s));
  if (
    t.skip.some(hit) ||
    (t.skipGags && /搞笑|段子|爆笑|笑话合集|每日一笑|冷笑话|笑话大全/.test(text))
  )
    return "pass";
  if (t.seek.some(hit)) return "draw";
  if (
    t.facets.includes("story") &&
    /读书|阅读|读后感|书评|书摘|新书|随笔|小说|书单|散文|诗集|文学|短篇|长篇|书店|试读|作者访谈|故事集|作家|书信|连载|译本|有声书|书架/.test(
      text,
    )
  )
    return "draw";
  if (
    t.facets.includes("sound") &&
    /听歌|音乐|乐评|乐器|歌手|新歌|歌曲|作曲|乐队|吉他|钢琴|小提琴|弦乐|旋律|唱片|专辑|翻唱|演奏|独奏|演唱会|编曲|原声|歌单|配乐|乐团|单曲|现场版/.test(
      text,
    )
  )
    return "draw";
  return "open";
}
// Move a matching choice to the front. Keep source rotation and an open slot.
export function shortlist<T extends Headline>(cards: T[], t: Taste): T[] {
  const pool = cards.filter((x) => affinity(x, t) !== "pass");
  const first = pool.find((x) => affinity(x, t) === "draw") ?? pool[0];
  if (!first) return [];
  const rest = pool.filter((c) => c !== first);
  const other = t.facets.includes("wander")
    ? rest[0]
    : (rest.find((c) => affinity(c, t) === "draw") ?? rest[0]);
  return other ? [first, other] : [first];
}
