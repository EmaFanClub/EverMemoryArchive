import { companionLabel } from "./visitor-name.mjs";
import { teaNames, teaLabel, teaSnapshot } from "./tea.mjs";
import { tripCommands } from "./places.mjs";

export function installTea(parent, opts, near) {
  const el = document.createElement("section");
  el.className = "teaBar";
  const button = (cmd, text) =>
    '<button type="button" data-tea="' + cmd + '">' + text + "</button>";
  el.innerHTML =
    '<div class="teaHeading"><b>两杯热茶</b><span></span></div>' +
    '<div class="teaStart"><p>谁去厨房泡茶？另一位会在沙发等。</p>' +
    "<div>" +
    button("brew:1", companionLabel + " 泡茶") +
    button("brew:0", "我来泡茶") +
    "</div>" +
    '<label><input type="checkbox" checked> 等茶的人顺便看书</label></div>' +
    '<div class="teaProgress"><p></p><meter min="0" max="300" value="0" aria-label="壶中水量"></meter>' +
    '<div class="teaPair"><span></span><span></span></div>' +
    '<div class="sips">' +
    button("sip:0", "我喝一口") +
    button("sip:1", companionLabel + " 喝一口") +
    button("sip:both", "一起喝") +
    "</div>" +
    '<div class="teaTools">' +
    button("pause", "暂停并断热") +
    button("resume", "继续泡茶") +
    button("clear", "收起茶具") +
    "</div></div>" +
    '<small role="status"></small>';
  parent.append(el);
  const $ = (q) => el.querySelector(q);
  const label = (node, val) => {
    if (node.textContent !== val) node.textContent = val;
  };
  const byCmd = (k) => $('[data-tea="' + k + '"]');
  el.addEventListener(
    "click",
    (e) => {
      const button = e.target.closest("button[data-tea]");
      if (!button) return;
      let cmd = button.dataset.tea;
      if ($("input").checked) cmd = cmd.replace("brew:", "read:");
      near(false);
      tripCommands.push("tea:" + cmd);
    },
    opts,
  );
  return (s, on) => {
    el.hidden = !on;
    if (!on) return;
    const v = teaSnapshot(s);
    $(".teaStart").hidden = !!v;
    $(".teaProgress").hidden = !v;
    label($(".teaHeading span"), v ? (v.stopped ? "暂停中" : v.label) : "沙发小歇");
    label(
      $("small"),
      teaLabel(s) ||
        (v ? "把杯子放在手边，想喝的时候再拿。" : "已有的书会接着读。也可以取消勾选，只喝茶。"),
    );
    if (!v) return;
    const { kettle: k } = v,
      done = v.phase === "served";
    label(
      $(".teaProgress p"),
      (k.heating ? "加热中" : k.flow ? "正在接水" : "水壶") +
        " · " +
        k.ml +
        " ml" +
        (k.ml ? " · " + k.celsius + " °C" : ""),
    );
    if ($("meter").value !== k.ml) $("meter").value = k.ml;
    const pair = el.querySelectorAll(".teaPair span");
    for (const [i, c] of v.cups.entries()) {
      const who = c.owner == null ? ["薄荷杯", "杏色杯"][i] : teaNames[c.owner];
      label(pair[i], who + " · " + c.ml + " ml" + (c.ml ? "\n" + c.celsius + " °C" : "\n空杯"));
      if (done) byCmd("sip:" + c.owner).disabled = !c.ml;
    }
    $(".sips").hidden = !done;
    byCmd("sip:both").disabled = v.cups.some((c) => !c.ml);
    byCmd("pause").hidden =
      done || !!v.stopped || ["seat", "kitchen", "bench", "carry", "sit"].includes(v.phase);
    byCmd("resume").hidden = !v.stopped;
    label(byCmd("clear"), done ? "收起茶具" : "取消并收起");
  };
}
