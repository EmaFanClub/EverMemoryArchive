import { companionLabel } from "./visitor-name.mjs";
import { companyBar, companyView } from "./shared-bar.mjs";
import { categories, activityDefinitions, tasks } from "./activity-model.mjs";
import { primaryAction, vinylSnapshot } from "./vinyl.mjs";
import {
  actors,
  button,
  line,
  tray,
  musicInput,
  pagesView,
  playerView,
} from "./personal-controls.mjs";
import { tripCommands } from "./places.mjs";
import { sofaSnapshot, colors, sides } from "./sofa.mjs";
export function installSofa(panel, opts, openPersonal) {
  const root = line("section", "sofaBar");
  root.setAttribute("aria-label", "沙发与抱枕");
  panel.append(root);
  let who = 0,
    prev = "",
    state,
    deck,
    unfold = false;
  function select(id) {
    if (id === 0 || id === 1) {
      const owner = state?.people.findIndex((a) => a.id === id);
      if (owner >= 0) who = owner;
      else if (state?.people.some((a) => a.slot === id && a.seated))
        who = state.people.findIndex((a) => a.slot === id);
    }
    prev = "";
  }
  root.addEventListener(
    "click",
    (e) => {
      const key = e.target.closest("button")?.dataset.sit;
      if (!key) return;
      if (key === "personal") return openPersonal(who);
      if (/^(join|rejoin|leave|exit|break|cancel):/.test(key)) {
        tripCommands.push("activity:" + key);
        return;
      }
      if (musicInput(key, state.people[who], deck)) return;
      if (key.startsWith("pillow:")) {
        who = 1 - Number(key.slice(-1));
        unfold = false;
        prev = "";
      }
      if (key.startsWith("pick:")) {
        who = Number(key.slice(-1));
        unfold = false;
        prev = "";
      } else if (key === "text") {
        unfold = !unfold;
        prev = "";
      } else tripCommands.push("sofa:" + key);
    },
    opts,
  );
  function render(s) {
    const v = sofaSnapshot(s);
    state = v;
    deck = vinylSnapshot(s);
    const action = primaryAction(deck),
      p = v.pillow;
    const ready = p?.phase === "resting",
      sleeping = p?.guest === who;
    const a = v.people[who],
      other = v.people[1 - who],
      me = actors[who],
      mate = who ? "我" : companionLabel;
    const company = companyView(s, who, true);
    const key = [
      JSON.stringify(company),
      who,
      unfold,
      v.near,
      p?.guest,
      p?.phase,
      p?.stroke,
      p?.next,
      action,
      deck.track,
      deck.phase,
      deck.power,
      deck.notice,
      v.both,
      v.top,
      v.note,
      v.locked,
      ...v.available,
      ...v.people.flatMap((p) => [
        p.seated,
        p.slot,
        p.going,
        p.id,
        p.at,
        p.busy,
        p.task,
        p.listening,
        p.cover,
        p.reader,
        p.index,
        p.page,
        p.pin,
        p.turning,
      ]),
    ].join("/");
    if (key === prev) return;
    const fragment = document.createDocumentFragment();
    const row = (type, label) => {
      const r = tray(type, label);
      fragment.append(r);
      return r;
    };
    const pair = row("sofaTogether", "两人的距离");
    button(pair, "pair", "各坐一边", "两人各坐一边", v.both && !v.near && !p, v.locked);
    button(pair, "lean", "靠在一起", "靠在一起", v.near, v.locked);
    const shared = a.cover && other.cover;
    button(
      pair,
      p ? "rise" : shared ? "fold" : "share",
      p ? "坐起来" : shared ? "收起搭毯" : "一起盖毯",
      null,
      p ? null : shared,
      (!p && !v.both) || v.locked,
    );
    const pillow = row("sofaControls sofaRoles", categories.company);
    pillow.append(line("strong", "sofaTag", activityDefinitions.pillow.label));
    for (const j of [1, 0])
      button(pillow, "pillow:" + j, j ? "她枕着我" : "我枕着她", null, p?.next === j, v.locked);
    if (p) {
      const hand = row("sofaControls sofaTouch", "膝枕 · 摸摸头");
      hand.append(
        line("strong", "sofaTag", ready ? "摸头" : p.phase === "rising" ? "起身" : "等候"),
      );
      if (ready) {
        for (const [mode, label] of [
          ["once", "一次"],
          ["still", "保持"],
          ["stay", "持续"],
          ["stop", "收手"],
        ]) {
          const who = p.guest ? "我摸她" : "她摸我";
          button(
            hand,
            "pat:" + p.guest + ":" + mode,
            label,
            who + " · " + label,
            mode === "stop" ? null : p.stroke === mode,
            v.locked || (mode === "stop" && !p.stroke),
          );
        }
      } else
        hand.append(
          line(
            "span",
            "",
            p.phase === "rising"
              ? "先收手，慢慢坐起"
              : p.phase === "waiting"
                ? "等两人坐好，给膝上留出位置"
                : "轻轻躺下，盖好搭毯",
          ),
        );
    }
    const people = row("sofaPeople", "选择要操作的人");
    v.people.forEach((p, i) => {
      const b = button(people, "pick:" + i, "", "切换到" + actors[i], i === who);
      b.append(
        line("strong", "", actors[i]),
        line(
          "small",
          "",
          p.seated
            ? v.pillow?.guest === i
              ? "枕在膝上"
              : sides[p.slot]
            : p.going
              ? "去" + sides[p.slot]
              : "未入座",
        ),
      );
      const status = p.seated
        ? [
            p.title
              ? "《" + p.title + "》"
              : p.at === "lap" && p.task === "idle"
                ? ""
                : tasks[p.task],
            p.pad,
            p.listening && deck.phase === "playing" ? "听歌" : "",
          ]
            .filter(Boolean)
            .join(" · ")
        : p.going
          ? "正在过去…"
          : "单独选座";
      b.append(line("span", "", status));
    });
    const sharedHint = companyBar(row, company);
    function op(r, k, text, pressed, off = false, data) {
      const event = [k, who, data].filter((x) => x != null).join(":");
      const turn = company?.showPage && ["prev", "next", "pin", "ribbon"].includes(k);
      return button(
        r,
        event,
        text,
        me + " · " + text,
        pressed,
        ((v.locked || company?.cancel != null) && !turn) || off,
      );
    }
    let hint = "";
    if (!a.seated) {
      const choice = row("sofaControls", "给" + me + "选一个位置");
      if (a.going) op(choice, "up", "取消入座");
      else
        for (const id of [0, 1]) {
          const occupied = other.going && other.slot === id;
          op(choice, "seat", sides[id] + (occupied ? " · " + mate : "坐下"), null, occupied, id);
        }
      hint = "选一侧自己坐，或点上方的「靠在一起」等两人坐好。";
    } else if (sleeping) {
      const opts = row("sofaControls", "休息");

      op(opts, "up", "离开沙发");
      hint = "可以切到" + mate + "，一手拿书，一手摸头。";
    } else {
      const modes = row("sofaControls", me + "的活动");
      for (const [id, label] of Object.entries(tasks)) {
        if (company?.together || company?.day || id === "game" || (p && !a.focus.includes(id)))
          continue;
        const reading = id === "read" && a.task === "read";
        const text = reading ? (a.reader ? "合上阅读器" : "合书") : label;
        const block = id === "read" && !reading && (!v.top || a.at === "lap");
        const tag = op(modes, "task", text, id === a.task, a.busy || block, reading ? "idle" : id);
        tag.dataset.category = activityDefinitions[id].category;
      }
      if (a.task !== "nap" && !company?.day && !(company?.together && company.id === "listen"))
        op(
          modes,
          "listen",
          activityDefinitions.listen.label,
          a.listening,
          !a.listening && !action,
        ).dataset.category = activityDefinitions.listen.category;
      if (!modes.childElementCount) modes.remove();
      if (a.title) {
        const book = row("sofaPages", a.title);
        const r = tray("sofaPageNav");
        book.append(r);
        op(r, "prev", "‹", null, !a.page || a.turning).setAttribute("aria-label", me + " · 上一页");
        const page = button(
          r,
          "text",
          a.title + " · " + (a.page * 2 + 1) + " 页",
          unfold ? "收起书页" : "展开书页",
          unfold,
        );
        page.className = "sofaHeading";
        op(r, "next", "›", null, a.page + 1 >= a.count || a.turning).setAttribute(
          "aria-label",
          me + " · 下一页",
        );
        op(r, "pin", a.pin === a.page ? "取下" : "夹签", a.pin === a.page, a.turning);
        if (a.pin != null && a.pin !== a.page) op(r, "ribbon", "回书签", null, a.turning);
        if (unfold)
          book.append(line("div", "sofaProse", a.lines.map((rows) => rows.join("")).join("\n")));
      }
      if (!p) {
        const pads = row("sofaControls sofaPads", "抱枕");
        if (a.id == null) {
          for (const id of [0, 1]) {
            const at = a.title ? "垫背" : "抱住";
            const b = op(
              pads,
              a.title ? "back" : "lap",
              at + " · " + colors[id],
              null,
              !v.available[id] || a.busy,
              id,
            );
            b.dataset.pad = id;
          }
        } else {
          op(pads, "lap", "抱在怀里", a.at === "lap", !!a.title || a.busy, a.id);
          op(pads, "back", "垫背", a.at === "back", a.busy, a.id);
          op(
            pads,
            "give",
            other.title ? "替对方垫背" : who ? "递给我" : "递给她",
            null,
            a.busy || other.busy || other.id != null || !other.seated,
          );
          op(pads, "put", "放回", null, a.busy);
        }
      }
      const last = row("sofaSmall", "座位");
      if (!p) op(last, "cover", a.cover ? "掀开这边" : "盖在腿上", a.cover);
      else
        last.append(line("span", "sofaLapNote", ready ? "搭毯盖在" + mate + "身上" : "等对方躺稳"));
      button(last, "personal", a.title ? "带书换地方" : "随身活动", null, null, v.locked);
      op(last, "up", "起身");
      if (a.reader) hint = "正在用阅读器看书，正文和书签不在房间里。";
      else if (a.title) hint = "点书名展开这两页。合书后书会放回茶几。";
      else if (a.at === "lap") hint = "想读书时，把抱枕垫到背后就能腾出双手。";
      else
        hint = v.top
          ? "茶几最上面是《" + v.top + "》，也可以从书架换一本。"
          : "先从书架放一本书到茶几上。";
    }
    playerView(deck, row);
    if (p && a.seated && !sleeping)
      hint = a.title
        ? "点书名展开。听歌和摸头不会打断阅读。"
        : "可以读书或听歌，想换人直接点另一种膝枕。";
    if (deck.phase === "error" && deck.notice) hint = deck.notice;
    const info = line(
      "p",
      "sofaHint",
      v.note || sharedHint || (v.locked ? "先结束手里的共同活动或取物。" : hint),
    );
    info.setAttribute("role", "status");
    fragment.append(info);
    const active = root.contains(document.activeElement)
      ? document.activeElement.dataset.sit
      : null;
    root.replaceChildren(fragment);
    prev = key;
    if (active) root.querySelector('[data-sit="' + active + '"]')?.focus({ preventScroll: true });
  }
  return { section: root, select, update: render };
}
