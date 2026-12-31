// A Studio location constrains the pairing, never selects a launcher or grants access.
export class HomeNotice extends Error {}

export function destination(at,project) {
  const params=new URLSearchParams(at.slice(6));
  const actor=params.get("actor"), machine=params.get("s");
  const slug=/^[A-Za-z0-9_-]{1,80}$/;
  if (!at.startsWith("/home?") || at.length>2048 || !actor || !slug.test(actor) ||
      params.get("project")!==project || !slug.test(project) ||
      (machine!==null && !slug.test(machine)) || params.size!==(machine===null?2:3))
    throw new HomeNotice("房间地址与当前项目不符，请从 EMA Studio 重新进入。");
  return {"x-ema-actor":actor,...(machine===null?{}:{"x-ema-machine":machine})};
}

export async function requestHome(owner, operation, at="") {
  if (!["localhost","127.0.0.1"].includes(location.hostname)) {
    if (at) throw new HomeNotice("请在这台电脑的 Penguin 桌面端打开已配对的房间。");
    return null;
  }
  const response = await fetch(owner.room + operation, {
    method: "POST", mode: "same-origin", credentials: "same-origin",
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(45000),
    headers: {"x-ema-project": owner.project, "x-ema-room": at?"2":"1", ...(at?destination(at,owner.project):{})},
  });
  if (!response.ok) {
    const {stage,message} = await response.json().catch(()=>null) || {};
    if (at && typeof message==="string" && ["access","pairing","machine","service","upgrade","binding"].includes(stage))
      throw new HomeNotice(message);
    if (at && !stage) throw new HomeNotice("请安装或更新这台电脑的 EMA 房间，再重试。");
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
