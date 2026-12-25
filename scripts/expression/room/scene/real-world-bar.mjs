import { indoorBar } from "./indoor-bar.mjs";
import { previewBar } from "./window-preview-bar.mjs";
import { windowOutlook } from "./outlook.mjs";
import { realWorldSnapshot } from "./real-world.mjs";
const fields = { time: "时间", weather: "天气", outdoor: "室外温湿度" };
const labels = {
  pending: "等待审批",
  granted: "已授权",
  denied: "已拒绝",
  revoked: "已撤销",
  expired: "已到期",
};
const source = (v) => (v?.source === "manual" ? "手动" : "模型");
export function installReality(root, opts, look = () => "reality") {
  const el = document.createElement("section");
  el.className = "reality";
  el.hidden = true;
  el.setAttribute("aria-label", "现实世界访问");
  el.innerHTML =
    '<div class="outside"><small data-origin></small><strong></strong><span></span><small></small></div><div class="rwRows"></div><div class="rwSend"><button data-send>请求访问</button><button data-refresh>刷新</button></div><p role="status"></p><small>仅读取已允许的项目。昼夜光照按时段估算，调试倍速不改变现实时间。</small>';
  const preview = previewBar(el, opts);
  const inside = indoorBar(el, opts, look);
  root.append(el);
  const q = (k) => el.querySelector(k);
  const rows = Object.entries(fields).map(([key, name]) => {
    const label = document.createElement("label");
    label.innerHTML = '<input type="checkbox"><b></b><span></span>';
    label.querySelector("b").textContent = name;
    q(".rwRows").append(label);
    return { key, input: label.querySelector("input"), status: label.querySelector("span") };
  });
  let s;
  const link = () => globalThis[Symbol.for("HD0.realWorld")];
  function text(el, t) {
    if (el.textContent !== t) el.textContent = t;
  }
  function update(state, open) {
    s = state;
    preview(state, open);
    inside(state, open);
    el.hidden = !open;
    if (!open) return;
    const snap = realWorldSnapshot(s),
      { time, weather, outdoor } = snap.data;
    const sky = windowOutlook(snap.data);
    const line = [time?.date, sky.caption].filter(Boolean).join("  ·  ");
    text(q("strong"), line || (outdoor ? "天气与光照 · 房间模拟" : "窗外 · 房间模拟"));
    el.dataset.light = !time
      ? "sim"
      : sky.twilight > 0.36
        ? sky.half < 0
          ? "dawn"
          : "dusk"
        : sky.day > 0.5
          ? "day"
          : "night";
    text(
      q("[data-origin]"),
      [
        time ? "现实时间" : "模拟夜景",
        weather
          ? weather.source === "model"
            ? "城市天气"
            : "手动天气"
          : time
            ? "天气未同步"
            : "模拟夜雨",
      ].join(" · "),
    );
    text(
      q(".outside span"),
      outdoor
        ? "室外 " + outdoor.temperature + " °C   /   " + outdoor.humidity + "%"
        : "室外温湿度未同步",
    );
    text(
      q(".outside small:last-child"),
      ((weather || outdoor)?.source === "model" ? "Open-Meteo · " : "") +
        "室温模拟 " +
        (s.climate?.temperature ?? 28.5).toFixed(1) +
        " °C",
    );
    let pending = false;
    for (const { key, input, status } of rows) {
      const tag = snap.permissions[key];
      const val = snap.data[key];
      pending ||= tag === "pending";
      input.disabled = !snap.connected || !!s.rehearsal || (!!tag && tag !== "expired");
      if (input.disabled) input.checked = false;
      text(
        status,
        tag === "granted" && !val
          ? "已授权 · 暂无数据"
          : (labels[tag] || "未申请") + (val?.source ? " · " + source(val) : ""),
      );
    }
    const selected = rows.some((r) => !r.input.disabled && r.input.checked);
    q("[data-send]").disabled = !selected;
    q("[data-refresh]").disabled = !link() || !!s.rehearsal;
    text(
      q("p"),
      s.rehearsal
        ? "演练使用独立环境，退出后恢复。"
        : !link()
          ? "请从工坊打开已配对、启用现实世界的房间。"
          : !snap.connected
            ? "接口未连接。未安装或未启用时沿用模拟环境。"
            : pending
              ? "请在 EMA 工坊 → 世界 → 访问权限 审批。时间和天气可选「始终允许」。"
              : selected
                ? "仅申请选中项目，由你在 EMA 工坊审批。"
                : "勾选需要的项目。拒绝或撤销后，需在 EMA 工坊允许重新申请。",
    );
  }
  el.addEventListener("change", () => update(s, true), opts);
  el.addEventListener(
    "click",
    (e) => {
      const b = e.target.closest("button");
      if (!b?.matches("[data-send],[data-refresh]") || !s || s.rehearsal || !link()) return;
      e.stopPropagation();
      if (b.hasAttribute("data-refresh")) link().start();
      else {
        const fields = rows.filter((v) => v.input.checked && !v.input.disabled).map((v) => v.key);
        if (fields.length) {
          link().request(fields);
          rows.forEach((v) => (v.input.checked = false));
        }
      }
      update(s, true);
    },
    opts,
  );
  return update;
}
