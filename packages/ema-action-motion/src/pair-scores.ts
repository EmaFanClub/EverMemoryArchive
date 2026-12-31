/** Scores are choreography, not avatar capabilities or grants. All durations are seconds. */
export type PairMotive =
  | "greet"
  | "invite"
  | "affection"
  | "comfort"
  | "cling"
  | "celebrate"
  | "play"
  | "share"
  | "care"
  | "company"
  | "repair"
  | "bye";
export type PairEffect = "turn" | "mark" | "shelve" | "remove" | "give" | "switch";
export type PairProof = "pose" | "palm" | "shoulder" | "both-arms" | "forehead" | "seat" | "object";
type Score = {
  id: string;
  name: string;
  motives: readonly PairMotive[];
  enter: number;
  hold: number;
  exit: number;
  proof: PairProof;
  effect?: PairEffect;
};
// Prefer a small explicit vocabulary over a product of every motion and mood.
export const pairScores = [
  {
    id: "P01",
    name: "转身对视",
    motives: ["greet", "invite", "affection", "comfort", "share", "repair", "bye"],
    enter: 0.78,
    hold: 1.3,
    exit: 0.64,
    proof: "pose",
  },
  {
    id: "P03",
    name: "走近停步",
    motives: ["greet", "invite", "comfort", "care", "repair", "bye"],
    enter: 1.72,
    hold: 1,
    exit: 0.5,
    proof: "pose",
  },
  {
    id: "P05",
    name: "让出身边位置",
    motives: ["invite", "greet", "comfort", "care", "company", "repair"],
    enter: 1.4,
    hold: 1.1,
    exit: 0.58,
    proof: "pose",
  },
  {
    id: "P07",
    name: "摊手相邀",
    motives: ["invite", "greet", "affection", "repair"],
    enter: 0.92,
    hold: 1.66,
    exit: 0.84,
    proof: "pose",
  },
  {
    id: "P09",
    name: "牵手停留",
    motives: ["affection", "comfort", "cling", "care", "company", "repair", "bye"],
    enter: 1.35,
    hold: 2.2,
    exit: 1.04,
    proof: "palm",
  },
  {
    id: "P17",
    name: "靠肩",
    motives: ["company", "affection", "cling"],
    enter: 1.72,
    hold: 2.3,
    exit: 1.42,
    proof: "shoulder",
  },
  {
    id: "P19",
    name: "张臂等抱",
    motives: ["greet", "invite", "affection", "comfort", "cling", "celebrate", "repair", "bye"],
    enter: 1.05,
    hold: 2.4,
    exit: 0.92,
    proof: "pose",
  },
  {
    id: "P20",
    name: "正面环抱",
    motives: ["affection", "greet", "comfort", "cling", "celebrate", "repair", "bye"],
    enter: 1.63,
    hold: 2.25,
    exit: 1.42,
    proof: "both-arms",
  },
  {
    id: "P24",
    name: "半蹲迎抱",
    motives: ["comfort", "greet", "affection", "cling", "bye"],
    enter: 1.93,
    hold: 2.4,
    exit: 1.64,
    proof: "both-arms",
  },
  {
    id: "P25",
    name: "飞吻",
    motives: ["affection", "play", "bye"],
    enter: 1.32,
    hold: 0.7,
    exit: 0.88,
    proof: "pose",
  },
  {
    id: "P28",
    name: "亲额头",
    motives: ["affection", "comfort", "care", "bye"],
    enter: 1.82,
    hold: 0.78,
    exit: 1.42,
    proof: "forehead",
  },
  {
    id: "P31",
    name: "并肩坐下",
    motives: ["company", "invite", "comfort", "share", "repair"],
    enter: 1.54,
    hold: 2.3,
    exit: 1.46,
    proof: "seat",
  },
  {
    id: "W02",
    name: "翻页",
    motives: ["company", "share"],
    enter: 1.42,
    hold: 0.55,
    exit: 0.65,
    proof: "object",
    effect: "turn",
  },
  {
    id: "W03",
    name: "夹书签",
    motives: ["care", "company"],
    enter: 1.36,
    hold: 0.65,
    exit: 0.61,
    proof: "object",
    effect: "mark",
  },
  {
    id: "W04",
    name: "合书归架",
    motives: ["company", "care"],
    enter: 2.05,
    hold: 0.6,
    exit: 0.95,
    proof: "object",
    effect: "shelve",
  },
  {
    id: "W06",
    name: "摘耳机",
    motives: ["greet", "company"],
    enter: 1.5,
    hold: 0.67,
    exit: 0.76,
    proof: "object",
    effect: "remove",
  },
  {
    id: "W07",
    name: "递一边耳机",
    motives: ["share", "invite", "affection"],
    enter: 1.58,
    hold: 1.42,
    exit: 0.94,
    proof: "object",
    effect: "give",
  },
  {
    id: "W13",
    name: "开关灯",
    motives: ["care", "bye", "company"],
    enter: 0.98,
    hold: 0.58,
    exit: 0.85,
    proof: "object",
    effect: "switch",
  },
] as const satisfies readonly Score[];
export type PairAction = (typeof pairScores)[number]["id"];
export function pairScore(id: PairAction): Score & { id: PairAction } {
  const entry = pairScores.find((s) => s.id === id);
  if (!entry) throw new RangeError("unknown pair action");
  return entry;
}
for (const score of pairScores) {
  Object.freeze(score.motives);
  Object.freeze(score);
}
Object.freeze(pairScores);
