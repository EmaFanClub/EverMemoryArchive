import { residentLabel } from "../scene/label.mjs";
import {speechFlow} from "./beats.mjs";
export {speechBeats} from "./beats.mjs";

// A motion is not a reply: only the final record can settle the outbox.
// Keep self-contained: the host bridge embeds this same reader via toString().
export async function readStudioReply(response,id,onMotion) {
  if (!response.ok || response.headers.get("content-type")?.split(";")[0] !== "application/x-ndjson")
    return response.json();
  let rest="";
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines=(rest+chunk).split("\n");
    rest=lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      const frame=JSON.parse(line);
      if (frame?.ok===false || typeof frame?.say==="string" || typeof frame?.state==="string") return frame;
      if (onMotion && frame?.ok===true && frame.id===id && frame.motion && !frame.recovered) {
        onMotion(frame);
        onMotion=undefined;
      }
    }
  }
  // A truncated response takes the normal delivery lookup path.
  return JSON.parse(rest);
}

// Only explicit submit crosses the boundary. One Studio turn can be in flight;
// the next (editable until Enter) additions form ONE turn, not racing requests.
export function conversation({
  outbox, onStorageError, send, reply, play, interrupt, pending, failed, speak, progress, accepted = () => {},
  generation = () => 0, clock = () => performance.now(),
}) {
  let current, sending = false, extra = null, lastInput = -Infinity, aside;
  const speech = speak && speechFlow({progress,write(...args) {
    if (aside && !aside.valid()) { aside.cancel(); return false; }
    const result=speak(...args);
    if (result===false) aside?.finish(false);
    return result;
  }});
  function cut() {
    speech?.cut();
    aside?.finish(false);
  }
  function narrate(line,sync){
    try {
      const result=play(line,sync);
      Promise.resolve(result).then(ok=>{if(ok!==true)sync?.fallback();},()=>sync?.fallback());
    } catch { sync?.fallback(); }
  }
  async function deliver(turn) {
    current=turn.id;
    sending = true;
    pending(true, turn.id);
    let result;
    try { result = await send(turn.words, turn.id,turn,reply); } catch { /* unknown delivery */ }
    const next = extra;
    extra = null;
    if (!result?.ok || result.id !== turn.id || typeof result.say !== "string") {
      sending = false;
      pending(false);
      try{outbox?.remove(turn.id);}catch{onStorageError?.();}
      failed(turn, result?.reason ?? "unknown", next);
      return;
    }
    try{outbox?.advance(turn.id);}catch{onStorageError?.();}
    reply(result);
    const spoken=!!result.say.trim();
    const voiced=spoken&&!result.recovered&&!!result.voice&&!next&&turn.generation===generation();
    const sync=spoken ? speech?.start(residentLabel,result.say,!!next,undefined,voiced) : undefined;
    if (next) return deliver(next);
    sending = false;
    pending(false);
    if (voiced) narrate(result,sync);
  }
  return {
    get busy() { return sending; },
    resume(){
      if(sending||!outbox)return;
      let item;
      try{item=outbox.read();}catch{onStorageError?.();return;}
      if(!item)return;
      const head={...item.head,recovering:true};
      accepted(head,false);
      if(item.next){extra={...item.next,recovering:true};accepted(extra,true);}
      void deliver(head);
    },
    interruptSpeech: cut,
    submit(raw) {
      const words = raw.trim();
      const merged = extra ? extra.words + "\n" + words : words;
      if (!words || merged.length > 480) return false;
      lastInput = clock();
      cut();
      interrupt();
      const turn = { id: extra?.id ?? crypto.randomUUID(), words: merged, generation: generation() };
      turn.at=extra?.at??Date.now();
      if(outbox){
        try{
          if(!outbox.save(turn,sending?current:undefined)){onStorageError?.();return true;}
        }catch{onStorageError?.();return true;}
      }
      accepted(turn, sending);
      if (sending) extra = turn;
      else void deliver(turn);
      return true;
    },
    remark(line, quiet = false) {
      // A public remark is not a Studio reply. Never overwrite a newer turn
      // or start speaking over a user, another line or a newly opened chat.
      const textOnly = quiet || sending || !!speech?.busy || line.started <= lastInput;
      const valid=()=>!line.signal?.aborted && (!line.current || line.current());
      if (!valid() || !line.say?.trim() || textOnly && line.signal) return false;
      reply(line, true, textOnly);
      if (!speech || textOnly) {
        speech?.start(`${residentLabel} · 房间`,line.say,true);
        if (!textOnly && line.voice) narrate(line);
        return false;
      }
      // Only the last visible phrase acknowledges a remark. Interrupted
      // captions do not complete on an audio fallback or a later speech.
      return new Promise(resolve=>{
        const finish=shown=>{
          if (aside?.finish!==finish) return;
          aside=undefined;
          line.signal?.removeEventListener("abort",cancel);
          resolve(shown);
        };
        const cancel=()=>{cut(); interrupt();};
        aside={valid,finish,cancel};
        line.signal?.addEventListener("abort",cancel,{once:true});
        const sync=speech.start(`${residentLabel} · 房间`,line.say,false,()=>finish(valid()),!!line.voice);
        if (line.voice && valid()) narrate(line,sync);
      });
    },
  };
}

export async function audioFor(client, id, signal, stream) {
  const r = await fetch("studio-voice", {
    method: "POST", cache: "no-store", redirect: "error", signal,
    headers: { "Content-Type": "application/json", "x-snow-live": "1" },
    body: JSON.stringify({ client, id, confirm: true, ...(stream?{stream}:{}) }),
  });
  if (!r.ok || !r.headers.get("content-type")?.startsWith("audio/mpeg")) throw Error();
  return r.arrayBuffer();
}

// The generation counter protects BOTH the network and decode stages. Aborting
// fetch alone doesn't guarantee silence if the provider has already answered.
export function speaker({
  fetchAudio, update, choice, unsaved = () => {}, context = () => new AudioContext(), visible = () => !document.hidden,
  clock = () => performance.now(),
}) {
  let ctx, active, request, enabled = false, epoch = 0, opening = false;
  let level = 0, resume, softer = false, enabledAt = Infinity;
  // Keep consent separate from device readiness and from the interrupt epoch.
  // Sending the first message must not cancel a user gesture unlocking audio.
  let wanted = false, intent = 0;
  const samples = new Float32Array(1024);
  function paint(error = false) {
    update({ enabled, wanted, opening, state: active ? "talking" : request ? "loading" : "idle", error });
  }
  function volume(value, seconds) {
    if (!active) return;
    const g = active.gain.gain;
    const t = ctx.currentTime;
    if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(t);
    else { g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); }
    g.linearRampToValueAtTime(value, t + seconds);
  }
  function stop(immediate = false) {
    epoch++;
    clearTimeout(resume);
    softer = false;
    request?.abort();
    request = null;
    if (active) {
      active.sync?.fallback();
      volume(0, immediate ? 0 : 0.18);
      active.node.stop(ctx.currentTime + (immediate ? 0 : 0.19));
      active = null;
    }
    level = 0;
    paint();
  }
  function mute() {
    intent++;
    wanted = opening = enabled = false;
    enabledAt = Infinity;
    stop();
  }
  function ready() {
    enabled = true;
    enabledAt = clock();
  }
  function restore() {
    if (!choice?.read() || wanted) return;
    wanted = true;
    // Never synthesize a test clip or queue an old reply on load.
    if (visible()) try {
      ctx ??= context();
      if (ctx.state === "running") ready();
    } catch { /* try on the first gesture */ }
    paint();
  }
  async function unlock(save = false) {
    if (!wanted || opening || !visible() || (enabled && ctx?.state === "running")) return;
    opening = true;
    const ticket = ++intent;
    paint();
    try {
      if (!ctx || ctx.state === "closed") ctx = context();
      if (ctx.state !== "running") await ctx.resume();
      if (intent !== ticket) return;
      if (visible() && ctx.state === "running") ready();
      else enabled = false;
    } catch { if (intent === ticket) enabled = false; }
    if (intent !== ticket) return;
    opening = false;
    if (save) {
      if (!enabled) wanted = false;
      else if (choice && !choice.save(true)) unsaved();
    }
    paint(!enabled);
  }
  async function toggle() {
    if (wanted) {
      mute();
      if (choice && !choice.save(false)) unsaved();
    } else if (visible()) {
      wanted = true;
      epoch++;
      await unlock(true);
    }
  }
  async function play(line,sync) {
    if (!enabled || !visible() || active || request || !line.voice || line.started < enabledAt) return;
    if (ctx.state !== "running") { enabled = false; paint(true); return; }
    const ticket = ++epoch;
    const abort = request = new AbortController();
    const valid = () => epoch === ticket && enabled && visible() && !abort.signal.aborted;
    const timer = setTimeout(() => abort.abort(), 65000);
    paint();
    try {
      const bytes = await fetchAudio(line.id, abort.signal);
      if (!valid()) return;
      const clip = await ctx.decodeAudioData(bytes);
      if (!valid() || ctx.state !== "running") return;
      const node = ctx.createBufferSource(), gain = ctx.createGain(), meter = ctx.createAnalyser();
      meter.fftSize = samples.length;
      node.buffer = clip;
      gain.gain.value = 0;
      node.connect(gain);
      gain.connect(meter);
      meter.connect(ctx.destination);
      node.onended = () => {
        node.disconnect(); gain.disconnect(); meter.disconnect();
        if (active?.node === node) { sync?.ended(); active = null; level = 0; paint(); }
      };
      request = null;
      active = { node, gain, meter, sync };
      volume(softer ? 0.18 : 1, 0.04);
      const began=ctx.currentTime;
      node.start();
      // A presentation failure must never restart or silence a paid clip.
      try {
        if(!sync?.bind(clip,()=>ctx.currentTime-began))sync?.fallback();
      } catch {sync?.fallback();}
      paint();
      return true;
    } catch {
      if (epoch === ticket) active = null;
    } finally {
      clearTimeout(timer);
      if (epoch === ticket && !active) { request = null; paint(true); }
    }
  }
  return {
    toggle, stop, play, restore, mute, unlock: () => unlock(false),
    get enabled() { return enabled; },
    get epoch() { return epoch; },
    get busy() { return !!(active || request); },
    typing() {
      if (!enabled) return;
      clearTimeout(resume);
      softer = true;
      volume(0.18, 0.12);
      resume = setTimeout(() => { softer = false; volume(1, 0.26); }, 950);
    },
    mouth() {
      if (!active) return 0;
      active.meter.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const v of samples) sum += v * v;
      const target = Math.max(0, Math.min(1, (Math.sqrt(sum / samples.length) - 0.006) * 8));
      level += (target - level) * (target > level ? 0.62 : 0.29);
      return level;
    },
  };
}
