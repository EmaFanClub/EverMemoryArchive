import { existsSync } from "node:fs";
import { resolve } from "node:path";

// The optional package owns its configuration and a separate management
// origin. Do not mount any of its owner routes on the World HTTP server.
export async function openReality(enabled) {
  if (!enabled) return null;
  let entry;
  try {
    entry = import.meta.resolve("@penguinharness/ema-real-world/host");
  } catch {
    const local = new URL("../../../../packages/ema-real-world/dist/host.js", import.meta.url);
    if (!existsSync(local))
      throw Error("请先构建或安装 @penguinharness/ema-real-world，或不带 --real-world 启动。");
    entry = local.href;
  }
  const { openLocalReality } = await import(entry);
  // A desktop launcher runs from scripts/expression/room, not the repo.
  // Only accept an explicit host binding, never infer a user's other profile.
  const broker = await openLocalReality(resolve(process.env.EMA_ROOM_REALITY_FILE || ".ema/room/real-world.json"));
  const port = broker.mount("hd0");
  return {
    ownerUrl: broker.ownerUrl,
    port,
    close: () => {
      port.disconnect();
      broker.close();
    },
  };
}
// A separate actor-scoped opt-in only permits a current, granted *category*.
// No location, timestamp, simulated weather, city, or previously cached value.
export async function skyForPresence(port, packet, enabled) {
  if (!enabled || !port || packet?.op!=="near" || packet.ambient!==true ||
      packet.allowSky!==true || !packet.visitor || !["near","beside"].includes(packet.cue))return;
  let timer;
  try {
    const frame=await Promise.race([port.read(),new Promise(resolve=>{timer=setTimeout(resolve,350);})]);
    const w=frame?.data?.weather;
    if(frame?.connected===true && frame.permissions?.weather==="granted" && w?.source==="model" &&
       ["clear","cloudy","fog","rain","snow","storm"].includes(w.condition))return w.condition;
  } catch { /* No data is not a weather condition. */ }
  finally {clearTimeout(timer);}
}
export function roomReality(port, x) {
  if (!port) return { connected: false, permissions: {}, data: {} };
  if (x.op === "read") return port.read();
  if (x.op === "request")
    return port.request(x.fields, "HD0：同步窗外光照与天气，估算阳台体感、室温变化和晾晒速度。");
  throw Error("请求无效");
}
