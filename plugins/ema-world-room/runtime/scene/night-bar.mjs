import { nightRole, nightLabel, nightKind, personalNight } from "./night-model.mjs";
import { residentJob } from "./household-state.mjs";
import { actors, button, line } from "./personal-controls.mjs";

export function nightControls(s, j) {
  const me = nightRole(s, j),
    partner = nightRole(s, 1 - j);
  const actor = s.activities.actors[j];
  const labels = [0, 1].map((k) => nightLabel(nightRole(s, k)));
  const c = s.activities.shared;
  const blocked = !!(
    s.activities.flow ||
    (c && (c.day || c.job || c.away !== j)) ||
    s.reading ||
    s.wantBook ||
    s.library?.job ||
    s.hug ||
    s.nearPair ||
    s.sofa?.pillow ||
    (s.daily && !nightKind(s.daily.id))
  );
  const items = [],
    other = actors[1 - j],
    asleep = partner?.id === "sleep" && ["doing", "settling"].includes(partner.phase);
  const washing = partner?.id === "wash" && ["doing", "settling"].includes(partner.phase);
  const add = (key, label, main = false, disabled = false) =>
    items.push({ key, label, main, disabled });
  const base = { labels, busy: !!me, items };
  if (blocked || (!me && (actor.book || s.objects?.owner === j || s.objects?.job?.actor === j)))
    return base;
  const joinSleep = "join:" + j + ":sleep";
  const beside = j === 0 && personalNight(s) && residentJob(s)?.[0] === "sleep";
  const hint = asleep || beside
    ? other + " 已经在床上，轻一点就好。"
    : washing
      ? other + " 正在洗澡。"
      : "只安排自己的事，不会拉上另一个人。";
  if (!me) {
    add(asleep ? joinSleep : "task:" + j + ":sleep", beside ? "在她身边睡" : asleep ? "一起睡" : "去睡觉");
    if (asleep) add(joinSleep + ":hug", "抱着睡", true);
    add(washing ? "join:" + j + ":wash" : "task:" + j + ":wash", washing ? "一起洗澡" : "去洗澡");
    add("groom:" + j + ":morning", "早起洗漱");
    add("groom:" + j + ":bedtime", "洗漱后睡觉");
    return {
      ...base,
      title: actors[j] + "的安排",
      hint: partner?.groom ? "洗手台有人，选好后会等对方让开。" : hint,
    };
  }
  let text = hint;
  if (me.groom) {
    text =
      me.phase === "waiting"
        ? "轮到自己再出发。"
        : me.after === "sleep"
          ? "收好东西再上床。"
          : "洗漱完留在洗手台旁。";
    if (me.phase !== "out" && me.phase !== "leaving") {
      if (me.after === "sleep") add("unqueue:" + j, "洗完先不睡");
      add("stopGroom:" + j, me.phase === "waiting" ? "不等了" : "停止洗漱");
    }
  } else if (me.phase === "water") {
    text = "放回杯子再上床。中途停下不会自动回来。";
    add("cancel:" + j, "取消回床");
  } else if (["out", "leaving"].includes(me.phase)) {
    text = "只让这一个人起身。";
  } else if (me.id === "wash") {
    if (me.after === "sleep") {
      add("unqueue:" + j, "取消安排");
      text = me.snug ? "洗完再过去，等躺好才拥抱。" : "洗完后自己上床。";
    } else if (me.phase !== "going" || s.night) {
      add("task:" + j + ":sleep", "洗完去睡");
      if (asleep) add(joinSleep + ":hug", "洗完抱着睡", true);
    }
    add("leave:" + j, me.phase === "going" ? "停下" : "洗好了");
  } else if (me.phase === "doing") {
    if (asleep && !s.daily?.embrace) add(joinSleep + ":hug", "抱着睡", true);
    add(
      "break:" + j,
      "倒水再回来",
      true,
      !!(s.objects?.job || s.objects?.owner >= 0 || partner?.after === "water"),
    );
    add("leave:" + j, "轻轻起床");
    if (me.after === "morning") add("unqueue:" + j, "取消排队");
    else add("groom:" + j + ":morning", "起床洗漱", true);
    add("task:" + j + ":wash", "起床去洗澡");
    text =
      me.after === "morning"
        ? "等洗手台空了再起床。"
        : beside
          ? "轻轻起身，不打扰她。"
          : asleep
            ? "先松开手再起身，对方会继续睡。"
            : "可以自己起床，也可以等对方一起睡。";
  } else add("leave:" + j, "停下");
  return { ...base, title: actors[j] + " · " + labels[j], hint: text };
}

export function nightBar(row, v, j) {
  if (!v.title) return;
  const card = row("sharedCard", "睡觉与洗漱");
  const head = line("div", "sharedTitle");
  head.append(line("strong", "", v.title), line("small", "", v.hint));
  card.append(head);
  if (v.items.length) {
    const ops = line("div", "sharedOps");
    for (const { key, label, main, disabled } of v.items) {
      const b = button(ops, key, label, actors[j] + " · " + label, null, disabled);
      if (main) b.dataset.variant = "go";
    }
    card.append(ops);
  }
}
