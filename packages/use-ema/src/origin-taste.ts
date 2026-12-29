// Studio previews the same preferences the actor receives.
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
    ...(t.skip.length ? ["闲逛时倾向略过：" + t.skip.join("、") + "。"] : []),
  ];
}
