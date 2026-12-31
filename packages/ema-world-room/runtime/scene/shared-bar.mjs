import { companyKinds, pair, sharedSnapshot } from "./shared-model.mjs";
import { invitation } from "./shared.mjs";
import { actors, button, line } from "./personal-controls.mjs";
import { placeLabels } from "./activity-model.mjs";
import { objectLabel } from "./objects.mjs";
import { capacity } from "./prop-layout.mjs";

// Both tabs dispatch the same actor commands. No click changes which actor
// is selected or silently authorizes screen sharing or audio.
export function companyView(s, who, sofaOnly = false) {
  const c = s.activities?.shared,
    info = c || invitation(s);
  if (!info || (sofaOnly && info.place !== "sofa")) return null;
  const { id, owner, place } = info,
    spec = companyKinds[id],
    people = s.activities.actors;
  const book = id === "read" ? people[owner].book : null;
  const title = book ? "《" + book.title + "》 · 第 " + (2 * book.page + 1) + " 页" : spec.label;
  const label = actors[owner];
  const block = !!(
    s.objects?.job ||
    s.objects?.owner >= 0 ||
    s.activities?.flow ||
    s.places?.active >= 0
  );
  if (!c) {
    if (block || !spec.join) return null;
    return {
      title,
      sub: label + " · " + placeLabels[place],
      invite: who === owner ? spec.link : spec.join,
      actor: 1 - owner,
      id,
    };
  }
  const snap = sharedSnapshot(s);
  const job = c.job;
  const together = pair(c),
    mine = who === c.away;
  const showPage = (who === owner && !together) || (together && id === "read");
  const v = {
    id,
    together,
    day: !!c.day,
    owner,
    title,
    actor: who,
    showPage,
    block,
    full: s.objects?.sips === capacity,
    away: c.away,
    mine,
    phase: snap.phase,
  };
  if (job) {
    const action = {
      joining: "正在过来",
      offering: "把书递过去",
      parting: "准备起身",
      leaving: "暂时离开",
      interlude: objectLabel(s),
    }[job.phase];
    v.sub = job.phase === "interlude" ? action : actors[job.actor] + " · " + action;
    v.cancel = job.actor;
  } else if (together) {
    v.sub = id === "read" ? "两人共读 · " + label + " 拿着书" : placeLabels[place] + " · 两个人";
  } else {
    v.sub =
      label +
      (book ? " 还在读" : " 还在" + placeLabels[place]) +
      " · " +
      actors[c.away] +
      " 暂时离开";
    v.block ||= !!people[c.away].book;
  }
  return v;
}
export function companyBar(row, v) {
  if (!v) return "";
  const card = row("sharedCard", v.invite ? "加入对方" : "共同活动");
  const title = line("div", "sharedTitle");
  title.append(line("strong", "", v.title), line("small", "", v.sub));
  card.append(title);
  const actions = line("div", "sharedOps");
  card.append(actions);
  function op(j, cmd, label, primary = false, disabled = false) {
    const tag = button(
      actions,
      cmd + ":" + j + (cmd === "join" ? ":" + v.id : ""),
      label,
      actors[j] + " · " + label,
      null,
      disabled,
    );
    if (primary) tag.dataset.variant = "go";
  }
  if (v.invite) {
    op(v.actor, "join", v.invite, true);
    return "";
  }
  if (v.cancel != null) {
    op(v.cancel, "cancel", "停下");
    return v.id === "read"
      ? "书只有一本。留下的人可以继续翻页。"
      : "只停下这次行程，不结束对方的活动。";
  }
  if (v.together) {
    op(v.actor, "leave", "暂时离开", false, v.block);
    op(v.actor, "break", "倒水再回来", true, v.block);
    if (!v.day) op(v.actor, "exit", v.id === "read" ? "退出共读" : "退出一起活动", false, v.block);
    return (
      (v.id === "read" ? "离开时书会留给对方，回来一起看当前页。" : "你可以先离开，对方继续。") +
      (v.full ? "杯子满了，倒水前会先喝一口。" : "")
    );
  }
  op(v.away, "rejoin", v.mine ? "重新加入" : v.away ? "请她回来" : "我回来了", true, v.block);
  if (!v.day) op(v.away, "exit", "结束同行", false, v.block);
  return v.mine
    ? "可以先做点别的，回来再加入。"
    : v.id === "read"
      ? "继续翻页，对方回来时会看到你读到的这一页。"
      : "不必等对方回来。";
}
