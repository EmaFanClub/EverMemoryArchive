const $ = (id) => document.getElementById(id);
const local = /^\/[a-f0-9]{48}\/(?:index.html)?$/.test(location.pathname);
const index = location.pathname.indexOf("/projects/");
const endpoint = local
  ? "./api/"
  : (index > 0 ? location.pathname.slice(0, index).replace(/\/$/, "") : "/api") +
    "/plugins/@penguinharness/ema-real-world/";
const fields = { time: "日期与时间", weather: "天气状况", outdoor: "室外温湿度" };
const decisions = {
  pending: "待审批",
  granted: "已授权",
  revoked: "已撤销",
  expired: "已到期",
  denied: "已拒绝",
};
let choices = [],
  initialized = false,
  busy = false,
  stamp = "",
  clockZone;
const element = (name, text) => {
  const el = document.createElement(name);
  el.textContent = text;
  return el;
};
const query = async (name, payload) => {
  const r = await fetch(endpoint + name, {
    method: payload ? "POST" : "GET",
    headers: {
      "X-EMA-Reality": "owner",
      ...(payload ? { "Content-Type": "application/json" } : {}),
    },
    body: payload ? JSON.stringify(payload) : undefined,
    cache: "no-store",
    credentials: "same-origin",
  });
  const v = await r.json();
  if (!r.ok) throw Error(v.error || "无法读取接口。");
  return v;
};
function showCities(list) {
  choices = list;
  $("city").replaceChildren(...list.map((c, i) => new Option(c.label, String(i))));
}
function modes() {
  $("model").hidden = $("mode").value !== "model";
  $("manual").hidden = $("mode").value !== "manual";
  for (const id of ["humidity", "temp"]) $(id).disabled = $("manual").hidden;
}
function time() {
  if (!clockZone) return;
  $("time").textContent = new Intl.DateTimeFormat("zh-CN", {
    timeZone: clockZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date());
  $("zone").textContent =
    new Intl.DateTimeFormat("zh-CN", {
      timeZone: clockZone,
      month: "long",
      day: "numeric",
      weekday: "short",
    }).format(new Date()) +
    "  ·  " +
    clockZone;
}
function show({ config: c, requests: rs, managed }) {
  if (managed && $("requests")) {
    const section = $("requests").closest("section");
    if (!section.dataset.managed) {
      section.dataset.managed = "1";
      section.replaceChildren(
        element("h2", "世界权限"),
        element(
          "p",
          "请到 EMA 工坊 → 世界 → 访问权限，集中查看申请、授权和撤销。这里仅设置环境来源。",
        ),
        $("warning"),
      );
    }
  }
  if (!initialized) {
    $("tz").value = c.zone;
    $("mode").value = c.mode;
    $("condition").value = c.condition;
    $("temp").value = c.temperature;
    $("humidity").value = c.humidity;
    showCities(c.city ? [c.city] : []);
    modes();
    initialized = true;
  }
  clockZone = c.zone;
  time();
  $("summary").textContent =
    c.mode === "model"
      ? c.city.label + " · 城市天气"
      : c.mode === "manual"
        ? "手动 · " +
          $("condition").querySelector('[value="' + c.condition + '"]').textContent +
          "   " +
          c.temperature +
          " °C  /  " +
          c.humidity +
          "%"
        : "未接入室外数据";
  if (managed) return;
  const signature = JSON.stringify([rs, c.mode]);
  if (stamp === signature) return;
  stamp = signature;
  $("count").textContent = String(rs.filter((r) => r.state === "pending").length);
  $("empty").hidden = rs.length !== 0;
  $("requests").replaceChildren(
    ...rs.map((r) => {
      const box = element("article", ""),
        head = element("div", ""),
        actions = element("div", "");
      head.className = "line";
      actions.className = "row";
      const badge = element("span", decisions[r.state]);
      badge.className =
        "badge " + (r.state === "pending" ? "waiting" : r.state === "granted" ? "" : "off");
      head.append(element("b", r.world + "  /  " + fields[r.scope]), badge);
      box.append(head, element("p", r.purpose));
      function button(text, action, primary = false) {
        const b = element("button", text);
        if (primary) b.className = "strong";
        b.addEventListener("click", () =>
          mutate(async () =>
            show(
              await query("decide", {
                id: r.id,
                action,
                duration:
                  action === "allow" && $("duration").value === "always"
                    ? "always"
                    : action === "allow"
                      ? Number($("duration").value)
                      : 0,
              }),
            ),
          ),
        );
        actions.append(b);
        return b;
      }
      if (r.state === "pending") {
        const missing = r.scope !== "time" && c.mode === "off";
        const approve = button("允许", "allow", true);
        const permanent = $("duration").value === "always";
        approve.disabled = missing || (permanent && !r.canPersist);
        if (permanent && !r.canPersist) box.append(element("p", "这项访问只允许限时或本次运行。"));
        if (permanent && r.canPersist) approve.textContent = "始终允许";
        button("拒绝", "deny");
        if (missing) box.append(element("p", "先保存室外数据来源，再决定是否允许。"));
      } else if (r.state === "granted") {
        if (!r.persistent && r.canPersist && $("duration").value === "always")
          button("改为始终允许", "allow", true);
        button("撤销", "revoke");
        actions.append(
          element(
            "small",
            r.persistent
              ? "始终允许 · 可随时撤销"
              : r.until
                ? "到期 " + new Date(r.until).toLocaleTimeString("zh-CN") + "（设备时间）"
                : "本次运行",
          ),
        );
      } else button("允许重新申请", "reset");
      box.append(actions);
      return box;
    }),
  );
}
async function mutate(action) {
  if (busy) return;
  busy = true;
  ++pollId;
  try {
    $("warning").textContent = "";
    await action();
  } catch (e) {
    $("warning").textContent = e.message;
  } finally {
    busy = false;
  }
}
$("duration").addEventListener("change", () => {
  stamp = "";
  refresh();
});
let pollId = 0;
async function refresh() {
  if (busy) return;
  const n = ++pollId;
  try {
    const s = await query("state");
    if (n === pollId && !busy) show(s);
  } catch {
    if (n === pollId && !busy)
      $("warning").textContent = "未连接到现实世界插件。请检查插件和 EMA 工坊是否运行。";
  }
}
$("mode").addEventListener("change", modes);
$("settings").addEventListener("input", () => {
  $("saved").textContent = "尚未保存";
});
$("query").addEventListener("input", () => showCities([]));
$("query").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    $("search").click();
  }
});
$("search").onclick = () =>
  mutate(async () => {
    const name = $("query").value;
    const result = await query("search", { city: name });
    if (name !== $("query").value) return;
    showCities(result.cities);
    if (!choices.length) throw Error("没有找到城市，请换一个名称。");
  });
$("settings").onsubmit = (e) => {
  e.preventDefault();
  mutate(async () => {
    const mode = $("mode").value;
    const city = choices[Number($("city").value)];
    if (mode === "model" && !city) throw Error("请先查找并选择城市。");
    const state = await query("configure", {
      zone: $("tz").value.trim(),
      mode,
      condition: $("condition").value,
      temperature: +$("temp").value,
      humidity: +$("humidity").value,
      city: mode === "model" ? city : undefined,
    });
    show(state);
    $("saved").textContent = "已保存 · 不会自动授权";
  });
};
for (const z of new Set([
  "UTC",
  Intl.DateTimeFormat().resolvedOptions().timeZone,
  ...(Intl.supportedValuesOf?.("timeZone") || []),
]))
  $("zones").append(new Option(z, z));
await refresh();
setInterval(() => {
  if (!document.hidden) refresh();
}, 2200);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refresh();
});
