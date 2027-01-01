const $ = (id) => document.getElementById(id);
const index = location.pathname.indexOf("/projects/");
const endpoint = (index > 0 ? location.pathname.slice(0, index).replace(/\/$/, "") : "/api") +
  "/plugins/@penguinharness/ema-world-real/search";
const query = $("query");
const results = $("results");
const search = $("search");
query.oninput = () => {
  results.replaceChildren();
  $("warning").textContent = "";
};
$("lookup").onsubmit = async (event) => {
  event.preventDefault();
  if (search.disabled) return;
  const city = query.value;
  search.disabled = true;
  results.replaceChildren();
  $("warning").textContent = "";
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "X-EMA-Reality": "owner", "Content-Type": "application/json" },
      body: JSON.stringify({ city }),
      cache: "no-store",
      credentials: "same-origin",
    });
    const data = await response.json();
    if (query.value !== city) return;
    if (!response.ok) throw Error();
    if (!data.cities.length) $("warning").textContent = "没有找到城市，请换一个名称。";
    for (const { label, lat, lon } of data.cities) {
      const result = document.createElement("li");
      result.textContent = label + " · 纬度 " + lat + "，经度 " + lon;
      results.append(result);
    }
  } catch {
    if (query.value === city) $("warning").textContent = "城市查询失败，请检查网络或改用手动输入。";
  } finally {
    search.disabled = false;
  }
};
