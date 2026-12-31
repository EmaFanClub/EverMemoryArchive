// Renderer-independent dialogue → continuously sampled body. Time in monotone ms.
// Only the Actor's public delivery and clocks enter; no text, thought, audio or ID from storage.
export type DialogueSignal =
  | { type: "listen" | "stop" | "end"; id: number }
  | { type: "reply"; id: number; ms: number; cue?: string; voice?: boolean; beats?: number[] }
  | { type: "sound"; id: number; ms: number; mouth: number; face?: readonly number[] }
  | { type: "activity"; id: number; action: "page" | "headphones" };

export type DialogueFrame = Readonly<{
  phase: "read" | "listen" | "speak" | "answer" | "settle" | "music" | "page";
  id: number;
  focus: number;
  attend: number;
  smile: number;
  lids: number;
  nod: number;
  tilt: number;
  hand: number;
  leaf: number;
  mouth: number;
  music: number;
  returning: number;
  ear: number;
  lift: number;
  gaze: number;
  brow: number;
}>;
const clamp = (n: number, a = 0, b = 1) => (Number.isFinite(n) ? Math.min(b, Math.max(a, n)) : 0);
const smooth = (x: number) => {
  const t = clamp(x);
  return t * t * t * (10 + t * (-15 + 6 * t));
};
const lane = () => {
  let a = 0,
    b = 0,
    start = 0,
    len = 1;
  const at = (t: number) => a + (b - a) * smooth((t - start) / len);
  return {
    at,
    to(t: number, next: number, duration: number, lag = 0) {
      if (next === b) return;
      a = at(t);
      b = next;
      start = t + lag;
      len = duration;
    },
  };
};

export function createDialogueMotion() {
  let id = 0,
    clock = 0,
    phase: DialogueFrame["phase"] = "read",
    stamp = 0,
    until = Infinity;
  let replyAt = 0,
    length = 0,
    voice = false,
    tone = "",
    power = 0,
    beats: number[] = [];
  let lastAudio = -Infinity,
    cursor = 0,
    jaw = 0,
    face: number[] = [];
  let pageAt = -Infinity,
    handBack = false;
  const eyes = lane(),
    body = lane(),
    hand = lane(),
    music = lane(),
    smile = lane(),
    tilt = lane(),
    lift = lane();
  function resetAudio() {
    voice = false;
    face = [];
    lastAudio = -Infinity;
    jaw = cursor = 0;
  }
  function renew(t: number, p: DialogueFrame["phase"], duration: number) {
    phase = p;
    stamp = t;
    until = t + duration;
  }
  function look(t: number, up: boolean) {
    eyes.to(t, up ? 1 : 0, up ? 470 : 710);
    body.to(t, up ? 1 : 0, up ? 860 : 1080, up ? 100 : 165);
  }
  function putDown(t: number) {
    music.to(t, 0, 580);
    if (!handBack) {
      hand.to(t, 0, Math.max(455, hand.at(t) * 1250));
      handBack = true;
    }
  }
  function release(t: number) {
    resetAudio();
    putDown(t);
    smile.to(t, 0, 980);
    tilt.to(t, 0, 840);
    lift.to(t, 0, 440);
    renew(t, "settle", 720);
  }
  function advance(now: number) {
    const t = (clock = Math.max(clock, Number.isFinite(now) ? now : clock));
    if (t >= until && phase !== "read" && phase !== "settle") release(until);
    if (phase === "settle" && t >= until) {
      look(until, false);
      renew(until, "read", Infinity);
    }
    return t;
  }
  function push(e: DialogueSignal, now: number): boolean {
    const t = advance(now);
    if (!e || !Number.isSafeInteger(e.id) || e.id < 1) return false;
    if (e.type === "listen" || e.type === "activity") {
      if (e.id <= id) return false;
      if (
        e.type === "activity" &&
        ((e.action !== "page" && e.action !== "headphones") ||
          t - pageAt < 2140 ||
          hand.at(t) > 0.005)
      )
        return false;
      id = e.id;
      resetAudio();
      putDown(t);
      tilt.to(t, 0, 670);
      smile.to(t, 0, 520);
      lift.to(t, 0, 300);
      if (e.type === "listen") {
        renew(t, "listen", 45000);
        look(t, true);
      } else if (e.type === "activity" && e.action === "page") {
        look(t, false);
        pageAt = t + Math.round(body.at(t) * 1100);
        renew(t, "page", pageAt - t + 2140);
      } else {
        look(t, true);
        music.to(t, 1, 830);
        handBack = false;
        hand.to(t, 1, 1125, 1170);
        smile.to(t, 0.5, 980, 1200);
        renew(t, "music", 6000);
      }
      return true;
    }
    if (e.id !== id) return false;
    if (e.type === "reply") {
      if (phase !== "listen" || !Number.isFinite(e.ms) || e.ms <= 0) return false;
      length = clamp(e.ms, 200, 300000);
      voice = e.voice === true;
      tone =
        typeof e.cue === "string" && /^(joy|care|sadness|anger|surprise)\.(soft|clear)$/.test(e.cue)
          ? e.cue
          : "";
      power = tone.endsWith(".clear") ? 1 : 0.63;
      beats = Array.isArray(e.beats)
        ? e.beats.slice(0, 22).filter((x) => Number.isFinite(x) && x > 0 && x < length)
        : [];
      replyAt = t;
      renew(t, voice ? "speak" : "answer", length + (voice ? 800 : 0));
      smile.to(
        t,
        tone.startsWith("joy") ? 0.87 * power : tone.startsWith("care") ? 0.39 * power : 0,
        Math.min(590, length * 0.49),
      );
      tilt.to(
        t,
        (tone.startsWith("care") ? 1 : tone.startsWith("sadness") ? -0.69 : 0.34) * power,
        630,
      );
      lift.to(t, tone.startsWith("surprise") ? 0.97 * power : 0, 260);
      return true;
    }
    if (e.type === "sound") {
      if (
        phase !== "speak" ||
        !voice ||
        !Number.isFinite(e.ms) ||
        e.ms < cursor ||
        e.ms > length + 90
      )
        return false;
      cursor = e.ms;
      lastAudio = t;
      jaw = clamp(e.mouth);
      face = Array.isArray(e.face) ? e.face.slice(0, 5).map((v) => clamp(v, -1, 1)) : [];
      return true;
    }
    if (e.type === "end" && (phase === "answer" || phase === "speak")) {
      release(t);
      return true;
    }
    if (e.type === "stop" && phase !== "read" && phase !== "settle") {
      release(t);
      return true;
    }
    return false;
  }
  function at(now: number): DialogueFrame {
    const t = advance(now),
      u = t - stamp;
    const heard = voice && t - lastAudio < 155;
    const r = voice ? cursor : t - replyAt;
    const talking = phase === "answer" || phase === "speak";
    const peak = (x: number, at: number, width: number) => smooth(1 - Math.abs(x - at) / width);
    let nod = phase === "listen" ? peak(u, 880, 440) * 0.36 : 0;
    if (talking) {
      nod = 0.69 * peak(r, Math.min(length * 0.37, 480), 370);
      for (const b of beats) nod = Math.max(nod, 0.51 * peak(r, b, 395));
    }
    const m = music.at(t),
      h = hand.at(t);
    const p = clamp((t - pageAt) * 0.00156, -2, 3.4);
    const faceNow = heard ? face : [];
    return {
      id,
      phase,
      focus: eyes.at(t),
      attend: body.at(t),
      mouth: heard ? jaw : 0,
      hand: h,
      leaf: t < pageAt || t - pageAt >= 2190 ? -2 : p,
      returning: handBack ? 1 : 0,
      smile: clamp(Math.max(smile.at(t), 1.6 * (faceNow[1] ?? 0))),
      lids: clamp((faceNow[3] ?? 0) + m * h * 0.86 * peak(u, 3870, 1510)),
      nod,
      tilt: tilt.at(t) + 0.5 * (faceNow[4] ?? 0) + m * 0.46 * Math.sin(t * 0.0018),
      music: m,
      ear: phase === "listen" ? peak(u, 300, 280) : 0,
      lift: lift.at(t),
      gaze: faceNow[2] ?? 0,
      brow: talking && (tone.startsWith("anger") || tone.startsWith("sadness")) ? -power : 0,
    };
  }
  return { push, at };
}
