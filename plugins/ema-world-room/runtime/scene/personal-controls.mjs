import { companionLabel } from "./visitor-name.mjs";
import { categories } from "./activity-model.mjs";
import { primaryAction } from "./vinyl.mjs";
import { stereo } from "./stereo.mjs";
import { tripCommands } from "./places.mjs";
const actors = ["我", companionLabel];
function line(tag, cls, text = "") {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  return el;
}
function button(parent, cmd, label, name, selected, disabled = false) {
  const b = line("button", "", label);
  b.dataset.sit = cmd;
  b.setAttribute("aria-label", name || label);
  if (selected != null) b.setAttribute("aria-pressed", String(selected));
  b.disabled = disabled;
  parent.append(b);
  return b;
}
const tray = (cls, aria) => {
  const row = line("div", cls);
  if (aria) {
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", aria);
  }
  return row;
};

export { actors, button, line, tray };
export function musicInput(key, a, deck) {
  const music = key === "music",
    listen = key.startsWith("listen:") && !a.listening;
  if (music || listen) {
    const action = primaryAction(deck);
    if (action && (music || action !== "pause")) {
      if (action !== "pause") stereo.unlock();
      tripCommands.push("vinyl:" + action);
    }
    if (music) return true;
  }
  return false;
}
export function pagesView(a, me, row, op, unfold) {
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
      unfold && !a.carrying,
      a.carrying,
    );
    page.className = "sofaHeading";
    op(r, "next", "›", null, a.page + 1 >= a.count || a.turning).setAttribute(
      "aria-label",
      me + " · 下一页",
    );
    op(r, "pin", a.pin === a.page ? "取下" : "夹签", a.pin === a.page, a.turning);
    if (a.pin != null && a.pin !== a.page) op(r, "ribbon", "回书签", null, a.turning);
    if (unfold && !a.carrying)
      book.append(line("div", "sofaProse", a.lines.map((rows) => rows.join("")).join("\n")));
  }
}
export function playerView(deck, row) {
  const action = primaryAction(deck);
  const music = row("sofaControls sofaAudio", categories.music);
  const label = line("div", "", "");
  label.append(
    line(
      "small",
      "",
      deck.phase === "playing"
        ? "正在播放"
        : !deck.power
          ? "音箱已关"
          : action === "pause"
            ? "正在放盘"
            : "唱机 · " + (deck.side ? "B" : "A") + " 面",
    ),
    line("strong", "", deck.track || "前往唱机选音乐"),
  );
  music.append(label);
  button(
    music,
    "music",
    action === "pause" ? "暂停" : deck.phase === "paused" ? "继续听" : "播放",
    null,
    null,
    !action,
  );
}
