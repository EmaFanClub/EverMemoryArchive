import { actors } from "./activity-model.mjs";
import { blocked, service, arrived, next, route, cancelTrip } from "./service.mjs";
import { climate, change, airStep, valid, preset, modes, settable } from "./climate-model.mjs";

function notify(s, text) {
  s.climateNote = { text, until: s.now + 4 };
  return true;
}
function finish(s, reason) {
  const c = s.climate,
    v = c.job;
  cancelTrip(s, v);
  c.job = null;
  return notify(
    s,
    reason ||
      (v.done
        ? c.power
          ? modes[c.mode] + (settable(c.mode) ? " · " + c.setting + " °C" : "")
          : "空调已关机"
        : "已停下，设置未改变"),
  );
}
export function climateIntent(s, cmd) {
  const v = s.climate?.job;
  if (v) {
    if (["climate:stop", "release", "prop:cancel"].includes(cmd)) return finish(s);
    const peer = 1 - v.maker;
    return ![
      "activity:next:" + peer,
      "activity:prev:" + peer,
      "activity:task:" + peer + ":read",
      "activity:task:" + peer + ":idle",
    ].includes(cmd);
  }
  if (!cmd.startsWith("climate:")) return false;
  const [, action, n, ...args] = cmd.split(":");
  if (n !== "0" && n !== "1") return true;
  const j = +n,
    c = climate(s);
  let params = preset(c);
  if (action === "apply" && args.length === 5 && /^\d\d$/.test(args[1]) && /^\d+$/.test(args[4])) {
    const [mode, t, fan, wind, duration] = args;
    params = { mode, setting: +t, fan, wind, timer: +duration };
  } else if (action === "off" && !args.length) params = null;
  else if (action === "set" && args.length === 1 && /^\d\d$/.test(args[0])) {
    if (!settable(params.mode)) params.mode = "cool";
    params.setting = +args[0];
  } else if (action !== "on" || args.length) return true;
  if (params && !valid(params)) return true;
  if (!c.power && !params) return notify(s, "空调已经关了");
  const r = actors(s)[j];
  if (service(s) || blocked(s, j) || r.book || r.task === "nap")
    return notify(s, "等走稳、腾出手再调空调");
  r.task = "idle";
  r.playOnArrival = false;
  if (s.night) s.night.freeView = true;
  c.job = { maker: j, params, done: false };
  route(s, c.job, "walk", "ClimatePanel");
  return true;
}
export const pressAt = 1.15;
export function tickClimate(s, dt) {
  airStep(s, dt);
  const v = s.climate?.job;
  if (!v) return;
  v.t += dt;
  if (v.phase === "walk") {
    if (arrived(s, v, dt, finish, -Math.PI / 2)) next(v, "press");
  } else if (v.phase === "press") {
    if (!v.done && v.t >= pressAt) {
      change(s, v.params, v.maker);
      v.done = true;
    }
    if (v.t >= 2.52) route(s, v, "away", "ClimateClear");
  } else if (arrived(s, v, dt, finish, 0)) finish(s);
}
