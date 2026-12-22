import { nightControls, nightBar } from "./night-bar.mjs";
import { companyBar, companyView } from "./shared-bar.mjs";
import { breakState, breakBar } from "./lifecycle-bar.mjs";
import {
  actors,
  button,
  line,
  tray,
  musicInput,
  pagesView,
  playerView,
} from "./personal-controls.mjs";
import { placeLabels, tasks } from "./activity-model.mjs";
import { primaryAction, vinylSnapshot } from "./vinyl.mjs";
import { tripCommands } from "./places.mjs";
import { personalSnapshot } from "./personal.mjs";

export function installPersonal(panel, opts) {
  const root = line("section", "sofaBar personalBar");
  root.setAttribute("aria-label", "随身活动");
  panel.append(root);
  let who = 0,
    prev = "",
    unfold = false,
    state,
    deck;
  function select(j) {
    if (j !== 0 && j !== 1) return;
    who = j;
    prev = "";
    unfold = false;
  }
  root.addEventListener(
    "click",
    (e) => {
      const key = e.target.closest("button")?.dataset.sit;
      if (!key || !state) return;
      if (key.startsWith("pick:")) return select(Number(key.slice(-1)));
      if (key === "text") {
        unfold = !unfold;
        return;
      }
      if (key.startsWith("prop:")) {
        tripCommands.push(key);
        return;
      }
      if (musicInput(key, state.people[who], deck)) return;
      tripCommands.push("activity:" + key);
    },
    opts,
  );
  function update(s) {
    globalThis[Symbol.for("HD0.personal.view")] = who;
    state = personalSnapshot(s);
    deck = vinylSnapshot(s);
    const { people, locked, top, note } = state,
      actor = people[who],
      me = actors[who];
    const action = primaryAction(deck);
    const life = breakState(s, who);
    const company = s.night ? null : companyView(s, who, false);
    const night = nightControls(s, who);
    const key = [
      JSON.stringify(company),
      JSON.stringify(night),
      JSON.stringify(life),
      who,
      unfold,
      top,
      note,
      locked,
      deck.phase,
      deck.track,
      deck.power,
      action,
      deck.notice,
      ...people.flatMap((p) => [
        p.seated,
        p.reader,
        p.index,
        p.page,
        p.pin,
        p.turning,
        p.place,
        p.phase,
        p.task,
        p.listening,
        ...p.focus,
      ]),
    ].join("/");
    if (key === prev) return;
    const frag = document.createDocumentFragment();
    function row(cls, name) {
      const r = tray(cls, name);
      frag.append(r);
      return r;
    }
    function op(r, k, text, pressed, off = false, value) {
      const cmd = [k, who, value].filter((x) => x != null).join(":");
      const ownPage =
        (company?.showPage || life.otherTrip) && ["prev", "next", "pin", "ribbon"].includes(k);
      return button(
        r,
        cmd,
        text,
        me + " · " + text,
        pressed,
        ((locked || company?.cancel != null) && !ownPage) || off,
      );
    }
    const persons = row("sofaPeople", "随身 · 选择人");
    people.forEach((p, j) => {
      const b = button(persons, "pick:" + j, "", "切换到" + actors[j], j === who);
      const status = [
        p.title ? (p.carrying ? "带着" : "") + "《" + p.title + "》" : null,
        p.listening
          ? deck.phase === "playing"
            ? "听歌"
            : deck.phase === "paused"
              ? "音乐暂停"
              : "等音乐"
          : null,
      ]
        .filter(Boolean)
        .join(" · ");
      b.append(
        line("strong", "", actors[j]),
        line("small", "", placeLabels[p.place]),
        line(
          "span",
          "",
          night.labels[j] ||
            status ||
            (company?.day && company.away !== j ? company.title : tasks[p.task]),
        ),
      );
    });
    const sharedHint = companyBar(row, company);
    nightBar(row, night, who);
    const inCompany = company?.together || company?.day || company?.cancel != null;
    const places = row("sofaControls", "换个地方");
    for (const [id, label] of [
      ["sofa", "沙发"],
      ["bed", "床上"],
      ["desk", "书桌"],
      ["up", "起身"],
    ]) {
      const here = actor.seated && id === actor.place;
      op(
        places,
        "go",
        label,
        id === "up" ? null : here,
        (here && !actor.moving) || (id === "up" && (!actor.seated || actor.moving)),
        id,
      );
    }
    const modes = row("sofaControls", "手里的事");
    const read = actor.task === "read",
      can = actor.focus.includes("read");
    if (!inCompany)
      op(
        modes,
        actor.reader ? "task" : read ? "put" : "take",
        read ? (actor.reader ? "合上阅读器" : "合书放回") : "读书",
        read,
        read ? actor.moving : !can || !top || !!actor.title,
        actor.reader ? "idle" : undefined,
      );
    if (!inCompany || (company?.id === "read" && company.together))
      op(
        modes,
        "listen",
        actor.listening ? "不听了" : "听歌",
        actor.listening,
        actor.task === "nap" || (!action && !actor.listening),
      );
    if (!inCompany && actor.focus.includes("game")) {
      const playing = actor.task === "game";
      op(modes, "task", playing ? "结束游戏" : "玩游戏", playing, false, playing ? "idle" : "game");
    }
    if (night.busy || !modes.childElementCount) modes.remove();
    if (night.busy || company?.day) places.remove();
    pagesView(actor, me, row, op, unfold);
    const pauseHint = night.busy
      ? ""
      : inCompany &&
          !(life.cupOwner === who && life.put) &&
          !(company?.mine && company.phase === "solo")
        ? sharedHint
        : breakBar(row, who, actor, life);
    playerView(deck, row);
    const hint = actor.reader
      ? "正在用阅读器看书，正文和书签不在房间里。"
      : actor.carrying
      ? "书拿在手里，坐稳后接着读。"
      : read
        ? "点书名展开。换地方会带上这本书，点「合书放回」可归还。"
        : actor.moving
          ? "等停下来再读书，路上也可以听歌。"
          : !can
            ? "先坐起来或腾出手，再开始阅读。"
            : top
              ? "茶几上有《" + top + "》，也可以去书架换一本。"
              : "先从书架放一本书到茶几上。";
    const info = line(
      "p",
      "sofaHint",
      note ||
        (deck.phase === "error" && deck.notice) ||
        pauseHint ||
        sharedHint ||
        (locked ? "先结束共同活动或取物。" : hint),
    );
    info.setAttribute("role", "status");
    if (!night.busy || note) frag.append(info);
    const active = root.contains(document.activeElement) && document.activeElement.dataset.sit;
    root.replaceChildren(frag);
    prev = key;
    if (active) root.querySelector('[data-sit="' + active + '"]')?.focus({ preventScroll: true });
  }
  return { section: root, select, update };
}
