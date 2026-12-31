import { companionLabel } from "./visitor-name.mjs";
import { mealSnapshot, mealLabel } from "./meal.mjs";
import { tripCommands } from "./places.mjs";

export function installMeal(parent, opts, near) {
  const el = document.createElement("section");
  el.className = "mealBar";
  const btn = (id, t) => '<button type="button" data-meal="' + id + '">' + t + "</button>";
  const portion = (who) =>
    '<div class="portion"><span>' +
    who +
    '</span><meter min="0" max="4" value="0" aria-label="' +
    who +
    '的饭量"></meter><span></span></div>';
  el.innerHTML =
    '<div class="mealHeading"><b>番茄烩饭</b><span>两人份</span></div>' +
    '<div class="mealStart"><p>三片番茄和一份备好的米饭、汤底。谁下厨？</p>' +
    '<div class="mealRow">' +
    btn("cook:1", companionLabel + " 做饭") +
    btn("cook:0", "我来做饭") +
    "</div>" +
    '<label><input type="checkbox" checked> 坐好后一起吃</label>' +
    "<small>另一位可以接着看书，等饭端来再合上。取消勾选就能自己决定什么时候吃下一口。</small></div>" +
    '<div class="mealLive"><p></p>' +
    portion("我") +
    portion(companionLabel) +
    '<div class="mealRow bites">' +
    btn("bite:0", "我吃一口") +
    btn("bite:1", companionLabel + " 吃一口") +
    btn("bite:both", "一起吃一口") +
    "</div>" +
    '<div class="mealRow">' +
    btn("slow", "改为一口口吃") +
    btn("auto", "一起吃完") +
    btn("pause", "暂停") +
    btn("resume", "继续") +
    btn("read", "接着看书") +
    btn("clear", "重置") +
    '</div><div class="washStart"><label><input type="checkbox"> 一起收拾，另一位擦桌</label>' +
    '<div class="mealRow">' +
    btn("wash:0", "我洗碗") +
    btn("wash:1", companionLabel + " 洗碗") +
    '</div></div><div class="washStatus"><span></span><span></span></div></div>' +
    '<small role="status"></small>';
  parent.append(el);
  const $ = (q) => el.querySelector(q),
    get = (id) => $('[data-meal="' + id + '"]');
  const write = (node, text) => {
    if (node.textContent !== text) node.textContent = text;
  };
  el.addEventListener(
    "click",
    (e) => {
      const b = e.target.closest("button[data-meal]");
      if (!b) return;
      let id = b.dataset.meal;
      if ($(".washStart input").checked) id = id.replace("wash:", "team:");
      if (!$(".mealStart input").checked) id = id.replace("cook:", "manual:");
      near(false);
      tripCommands.push("meal:" + id);
    },
    opts,
  );
  return (s, on) => {
    el.hidden = !on;
    if (!on) return;
    const v = mealSnapshot(s);
    const c = v?.cleanup,
      done = v?.phase === "done",
      clean = c?.phase === "clean",
      waiting = done && !c;
    const user = (j) => (j ? companionLabel + " " : "我");
    $(".mealStart").hidden = !!v && !clean;
    $(".mealLive").hidden = !v;
    $(".washStart").hidden = !waiting;
    $(".washStatus").hidden = !c;
    write($(".mealHeading b"), done ? "餐后清理" : "番茄烩饭");
    write(
      $(".mealStart p"),
      clean ? "下一顿再开火。谁来做饭？" : "三片番茄和一份备好的米饭、汤底。谁下厨？",
    );
    write($(".mealHeading span"), v?.label ?? "两人份");
    if (c) {
      const count = v.bowls.filter((b) => b.at === "rack").length;
      write($(".washStatus span:first-child"), "沥水架　" + count + " / 2");
      write($(".washStatus span:last-child"), "餐托　" + c.wiped.filter(Boolean).length + " / 2");
    }
    const tip = clean
      ? "两副碗勺在沥水架上，水已关，餐托擦好了。"
      : c?.stopped
        ? "水已关。继续会从刚才的动作接上；重置会清除整顿饭。"
        : c
          ? c.helper == null
            ? "一个人洗好再擦桌，另一位可以看书。"
            : "一人洗碗，一人擦桌。两边都收拾好才算完成。"
          : waiting
            ? (v.book ? "书留在茶几上，页码已记好。" : "") + "不勾选时，洗碗的人也会擦桌。"
            : v?.phase === "eat"
              ? v.auto
                ? "两人各自按节奏吃。"
                : "一口一口吃，随时可以切回一起吃完。"
              : "";
    const notice = s.mealNotice?.until > s.now ? mealLabel(s) : "";
    write($("small[role]"), notice || tip);
    if (!v) return;
    const p = v.phase,
      stopped = c?.stopped || v.stopped,
      eat = p === "eat" && !v.stopped;
    write(
      $(".mealLive p"),
      clean
        ? "碗勺已洗净"
        : c
          ? user(c.maker) +
            "洗碗　·　" +
            (c.helper != null ? user(c.helper) + "擦桌" : "洗完再擦桌") +
            (c.flow ? "　·　冲洗中" : "")
          : waiting
            ? "吃完了，谁来收碗？"
            : (v.maker ? companionLabel + " 下厨" : "我下厨") +
              "　·　" +
              ["关火", "小火", "中火"][v.heat] +
              "　·　" +
              (v.cooked
                ? v.pot
                  ? v.pot === 8
                    ? "准备盛饭"
                    : "已盛出一碗"
                  : done
                    ? "已吃完"
                    : "两碗已盛好"
                : "番茄下锅 " + v.tomatoes + " / 3"),
    );
    for (const [j, row] of [...el.querySelectorAll(".portion")].entries()) {
      const b = v.bowls.find((b) => b.owner === j) ?? v.bowls[j];
      const location = {
        tray: "待收",
        carried: "端回厨房",
        rest: "等着洗",
        sink: b.dirty ? "清洗中" : "已冲净",
        rack: "沥水中",
      };
      write(
        row.lastChild,
        done ? location[b.at] : b.left ? "剩 " + b.left + " 口" : b.dirty ? "待洗" : "等盛饭",
      );
      const meter = row.querySelector("meter");
      const value = done ? ({ tray: 0, carried: 1, rest: 2, sink: 3, rack: 4 }[b.at] ?? 0) : b.left;
      if (meter.value !== value) meter.value = value;
      const label = done ? "的餐具清理进度" : "的饭量";
      if (meter.getAttribute("aria-label") !== user(j) + label)
        meter.setAttribute("aria-label", user(j) + label);
      meter.classList.toggle("washing", done);
      get("bite:" + j).disabled = !b.left || b.bite != null;
    }
    $(".bites").hidden = !eat || v.auto;
    get("bite:both").disabled = v.bowls.some((b) => !b.left || b.bite != null);
    get("slow").hidden = !eat || !v.auto;
    get("auto").hidden = !eat || v.auto;
    get("pause").hidden =
      !!stopped || waiting || clean || ["seat", "kitchen", "carry", "sit"].includes(p);
    write(get("pause"), c?.flow ? "暂停并关水" : v.heating ? "暂停并关火" : "暂停");
    get("resume").hidden = !stopped;
    get("read").hidden =
      !done || !v.book || (!!c && !clean && (c.helper != null || v.guest === c.maker));
    get("clear").hidden = done && !c?.stopped;
    write(get("clear"), c?.stopped ? "重置整顿饭" : "取消并复原");
  };
}
