// A paired home is a different origin and has its own life connection. Never
// pass a model, an actor, a path or a world capability to this endpoint.
export class HomeNotice extends Error {}
export async function requestHome(owner, operation) {
  if (!["localhost","127.0.0.1"].includes(location.hostname)) return null;
  const response = await fetch(owner.room + operation, {
    method: "POST", mode: "same-origin", credentials: "same-origin",
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(45000),
    headers: {"x-ema-project": owner.project, "x-ema-room": "1"},
  });
  if (!response.ok) {
    const stage = (await response.json().catch(()=>null))?.stage;
    if (stage==="upgrade") throw new HomeNotice("请更新这台电脑的房间入口，已安装的资源包可以保留");
    if (stage==="installation") throw new HomeNotice("请检查本机房间文件和启动设置");
    if (stage==="startup") throw new HomeNotice("本机房间没有完成启动");
    throw Error("房间入口暂时连不上");
  }
  const data = await response.json();
  if (!data.paired) return null;
  if (operation === "open" && !/^http:\/\/127\.0\.0\.1:\d{4,5}\/[0-9a-f]{48}\/$/.test(data.url))
    throw Error("实况入口不可用");
  return data;
}

export function visit(stage, url, leave) {
  const frame = document.createElement("iframe");
  const origin = new URL(url).origin;
  frame.title = "EMA 房间";
  frame.referrerPolicy = "no-referrer";
  frame.allow = "fullscreen; autoplay; display-capture";
  const timer = setTimeout(() => leave("房间没能打开，请重试"), 60000);
  function ready(event) {
    if (event.source !== frame.contentWindow || event.origin !== origin) return;
    if (event.data === "ema-room-failed") return leave("实况加载失败，请重试");
    if (event.data !== "ema-room-ready") return;
    clearTimeout(timer);
    frame.focus();
  }
  addEventListener("message", ready);
  frame.src = url;
  stage.append(frame);
  return () => {
    clearTimeout(timer);
    removeEventListener("message", ready);
    frame.remove();
  };
}
