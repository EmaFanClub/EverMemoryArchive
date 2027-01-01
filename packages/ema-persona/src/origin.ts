// Studio previews the same preferences the actor receives.
export const facets = ["home", "story", "sound", "wander"] as const;
export type Facet = (typeof facets)[number];
export type Taste = { facets: Facet[]; skipGags: boolean; seek: string[]; skip: string[] };
export type Edition = { revision: number; updated: number; taste: Taste | null };
export type OriginState = { id: string; revision: number; editions: Edition[] };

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

export function presentOrigin(doc: OriginState | undefined, prompt: string): string {
  if (!doc) return prompt;
  const edition = doc.editions[0];
  if (!edition) return prompt;
  const lines = edition.taste
    ? [
        "这是创作者对角色倾向的说明，以本版为准。不是来信、任务或对方的喜好，也不说明从何时开始。保留真实经历，不为设定补写过去或编造转变。",
        ...describe(edition.taste),
        "喜欢不代表已经读过或听过。只根据真实经历说起具体作品，可以搁下、改观、独自享受。不替对方决定品味，不必每次都谈爱好。",
        "普通对话可以改变相处方式，不是对这些初始偏好的改写。",
      ]
    : ["此前的出场补充不再适用。沿用原有角色和真实经历。"];
  return (
    '<OriginTaste source="author" kind="disposition" revision="' +
    doc.revision +
    '">\n' +
    lines.join("\n") +
    "\n</OriginTaste>\n" +
    prompt
  );
}
