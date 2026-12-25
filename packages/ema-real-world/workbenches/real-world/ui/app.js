const $ = (id) => document.getElementById(id);
const index = location.pathname.indexOf("/projects/");
const endpoint = (index > 0 ? location.pathname.slice(0, index).replace(/\/$/, "") : "/api") +
  "/plugins/@penguinharness/ema-real-world/";
let choices = [],
  initialized = false,
  busy = false,
  clockZone;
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
function show({ config: c }) {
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
  if (!document.hidden) time();
}, 10000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refresh();
});
