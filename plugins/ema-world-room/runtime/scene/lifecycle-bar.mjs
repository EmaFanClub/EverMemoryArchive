import { button, line, actors } from "./personal-controls.mjs";
import { tasks } from "./activity-model.mjs";
import { objectSnapshot, objectLabel } from "./objects.mjs";
import { capacity } from "./prop-layout.mjs";
import { lifecycleSnapshot } from "./lifecycle.mjs";

export function breakState(s, who) {
  const life = lifecycleSnapshot(s, who);
  const cup = objectSnapshot(s);
  return {
    ...life,
    otherTrip: life.busy
      ? life.actor !== who
      : !!s.objects?.job?.serial && s.objects.job.actor !== who,
    full: cup.sips === capacity,
    water: cup.actions.includes("prop:water:" + who),
    cupOwner: cup.owner,
    nightFull: !!s.library?.bins.night.length,
    cupMessage: objectLabel(s),
    cupBusy: cup.action != null,
    cancelCup: cup.actions.includes("prop:cancel"),
    put: cup.actions.includes("prop:put"),
  };
}
export function breakBar(row, who, person, v) {
  const me = actors[who];
  function action(el, key, label, disabled = false, variant = "") {
    const b = button(el, key, label, me + " · " + label, null, disabled);
    if (variant) b.dataset.variant = variant;
    return b;
  }
  const active = person.task !== "idle" ? person.task : "listen";
  const reading = active === "read";
  const pause = v.canPause && !(v.paused.length && person.task === "idle");
  if (v.contact === "moving" || v.contact === "held") {
    const r = row("sofaControls lifeNow", "手里的动作");
    const hold = v.contact === "moving";
    action(r, (hold ? "hold:" : "continue:") + who, hold ? "停在这里" : "接着做");
    action(r, "cancel:" + who, "收手");
  } else if (v.busy || v.cupBusy) {
    const r = row("sofaControls lifeNow", "进行中");
    const msg = line("span", "", v.message || v.cupMessage || "稍等一下");
    msg.setAttribute("role", "status");
    r.append(msg);
    if (v.busy || v.cancelCup) {
      const stop = action(r, v.busy ? "cancel:" + v.actor : "prop:cancel", "停下");
      if (v.busy) stop.setAttribute("aria-label", actors[v.actor] + " · 停下");
    }
  } else {
    const r = row("sofaControls lifeActions", "暂时离开");
    if (pause) {
      if (reading) {
        action(r, "pause:" + who + ":night", v.nightFull ? "床头已满" : "放床头柜", v.nightFull);
        action(r, "pause:" + who + ":table", "放茶几");
      } else action(r, "pause:" + who, "暂停" + (tasks[active] || "听歌"));
      const site = reading && (person.place !== "bed" || v.nightFull) ? ":table" : "";
      action(r, "break:" + who + site, "倒水再回来", false, "go");
    } else if (v.water && !person.moving && person.task === "idle")
      action(r, "prop:water:" + who, v.full ? "喝一口，去厨房倒满" : "去厨房倒水", false, "go");
    else if (v.cupOwner === who && v.put) action(r, "prop:put", "放回水杯");
    if (!r.childElementCount) r.remove();
  }
  for (const item of v.paused) {
    const card = row("sofaControls lifeMemo", "已暂停 · " + item.label);
    const top = line("div", "lifeText");
    top.append(
      line("strong", "", item.label),
      line("small", "", ["已暂停", item.at].filter(Boolean).join(" · ")),
    );
    card.append(top);
    const resume =
      item.id === "listen" ? "继续听歌" : item.id === "read" ? "取回续读" : "继续" + tasks[item.id];
    action(card, "resume:" + who + ":" + item.id, resume, !item.canResume, "go").title = item.to
      ? "回到" + item.to
      : resume;
    action(card, "finish:" + who + ":" + item.id, "结束", v.busy).setAttribute(
      "aria-label",
      me + " · 结束暂停的" + (tasks[item.id] || "听歌"),
    );
  }
  if (v.busy || v.cupBusy)
    return v.busy ? "可以随时停下，不会自动重试。" : "拿好水杯，倒完会放回床头柜。";
  if (v.cupOwner >= 0) return actors[v.cupOwner] + "正拿着杯子，先放回水杯。";
  if (pause) {
    const parking = reading
      ? person.place === "bed" && !v.nightFull
        ? "书放床头柜。"
        : "书放茶几。"
      : "";
    return (
      "倒水再回来：" +
      parking +
      (v.full ? "杯子满了，会先喝一口。" : "") +
      "回来接着" +
      (tasks[active] || "听歌") +
      "。"
    );
  }
  if (v.paused.length) return "点「结束」只移除暂停记录，不会移动物品。";
  return "";
}
