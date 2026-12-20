// A private action belongs to a person, not to a location or the camera.
// Older synchronized scenes can be opened in place, even across a hot reload.
import { groomLabel } from "./groom-plan.mjs";
export const nightKind = (id) => id === "sleep" || id === "wash";
// In a live room only the visitor runs the local night controller.
// Slot 1 is projected for display, never adopted as a controllable partner.
export function personalNight(s) {
  const h = s.house;
  return !!h && h.revision >= 0 && !h.local && !s.rehearsal &&
    !s.night?.slots?.[1] && !nightKind(s.daily?.id);
}
export function personalNightCue(s, cue) {
  // An accepted shared rest retains the visitor's independent exit. Nothing
  // here authorizes a join, starts a night, or addresses the other sleeper.
  const mine=s.night?.slots[1]?.visitRemainder ? s.night.slots[0] :
    s.house?.joint?.witness===s.daily ? s.daily : null;
  if(mine?.id==="sleep" && s.house && !s.house.local && !s.rehearsal &&
     !["out","leaving"].includes(mine.phase) &&
     ["activity:leave:0","activity:groom:0:morning"].includes(cue))return true;
  if (!personalNight(s) || typeof cue !== "string") return false;
  if (/^(?:activity|sofa):(?:task:0:sleep|groom:0:(?:morning|bedtime))$/.test(cue)) return true;
  if (!s.night?.slots[0]) return false;
  return /^(?:activity|sofa):(?:leave|exit|up|pause|cancel|break|stopGroom|unqueue):0$/.test(cue);
}

export function nightRole(s, j) {
  if (s.night) return s.night.slots[j];
  return nightKind(s.daily?.id) ? s.daily : null;
}
export function nightSnapshot(s) {
  if (!s.night && !nightKind(s.daily?.id)) return null;
  const people = [0, 1].map((j) => {
    const a = nightRole(s, j);
    if (!a) return null;
    return {
      actor: j,
      id: a.id,
      serial: a.serial,
      phase: a.phase,
      elapsed: Math.floor(a.time),
      step: a.groom?.step ?? a.wash?.step ?? null,
      ...(a.groom
        ? { routine: a.groom.kind, flow: a.groom.flow, basin: a.phase !== "waiting" }
        : {}),
      queued: a.after ?? "",
      returning: a.phase === "water" || !!a.back,
      snug: !!a.snug,
      asleep: a.id === "sleep" && a.phase === "doing",
    };
  });
  const group = (id) =>
    people.flatMap((p, j) => (p?.id === id && ["doing", "settling"].includes(p.phase) ? [j] : []));
  return {
    people,
    bed: group("sleep"),
    shower: group("wash"),
    embrace: s.daily?.embrace?.phase ?? null,
  };
}
export function nightLabel(a) {
  if (!a) return "";
  if (a.groom) return groomLabel(a);
  const sleep = a.id === "sleep";
  switch (a.phase) {
    case "going":
      return sleep ? (a.back ? "回床上" : "去床上") : "去淋浴间";
    case "settling":
      return sleep ? "正在躺下" : "准备冲澡";
    case "doing":
      return sleep ? "睡着了" : a.after === "sleep" ? "洗完就去睡" : "洗澡中";
    case "leaving":
      return sleep ? "正在起身" : "正在收拾";
    case "out":
      return sleep ? "下床" : "离开淋浴间";
    case "water":
      return "去倒水，稍后回来";
    default:
      return "";
  }
}
export function nightSummary(s) {
  if (!s.night) return "";
  if (s.daily?.embrace?.phase === "hold") return "相拥入睡";
  return s.night.slots
    .map((a, j) => (a ? (j ? "Astra" : "我") + " · " + nightLabel(a) : ""))
    .filter(Boolean)
    .join("　");
}

// One reservation, at most one waiting person. Last completions are local
// observations, not a counter that schedules tomorrow's routine.
export function groomSnapshot(s) {
  const roles = s.night?.slots ?? [];
  const owner = roles.findIndex((a) => a?.groom && a.phase !== "waiting");
  const a = roles[owner];
  return {
    owner,
    waiting: roles.findIndex(
      (q) => q?.phase === "waiting" || (q?.phase === "doing" && q.after === "morning"),
    ),
    step: a?.groom?.step ?? null,
    flow: !!a?.groom?.flow,
    last: [0, 1].map((j) => (s.groomed?.[j] ? { ...s.groomed[j] } : null)),
  };
}
