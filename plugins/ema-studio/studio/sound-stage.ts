import { isDelivery, isStudioSource } from "@prism-shadow/ema-transcript/bubble.js";
import type { ChatMessageItem } from "./types.js";
import { deliveryTrack, readingMs } from "./delivery-track.js";
import { portraitKey, portraitStore, choosePortrait, snapshot, type Portrait } from "./portrait.js";
import { petEngine, PetUnavailable } from "./pet-engine.js";
import { personaUrl, showToast, state } from "./state.js";
import { theatre } from "./theatre.js";
import {
  localEngine,
  localModel,
  mountLiveStage,
  type LiveStage,
  type LocalEngine,
} from "./live2d.js";

import { motionWindow } from "./motion-window.js";
import { vrcDoor } from "./vrc-door.js";
let removeVrc: (() => void) | undefined;
const motion = motionWindow();
let scene: ReturnType<typeof theatre> | undefined;

export function showStudioComment(text: string) {
  return scene?.comment(text);
}

let engine: LocalEngine | undefined, stage: LiveStage | undefined;
let owner = "",
  setup = 0,
  speechEpoch = 0;
let ctx: AudioContext | undefined;
let playing:
  | { id: string; abort: AbortController; source?: AudioBufferSourceNode; frame?: number }
  | undefined;
let last: { key: string; audio: AudioBuffer } | undefined;
const element = (id: string) => document.getElementById(id);

function info(text: string) {
  const status = element("ema-sound-status");
  if (status) status.textContent = text;
}
function modelInfo(text: string) {
  const status = element("ema-model-status");
  if (status) status.textContent = text;
}
function buttons() {
  scene?.voice(playing?.id);
  document.querySelectorAll<HTMLElement>("[data-play-voice]").forEach((b) => {
    const on = playing?.id === b.dataset.playVoice;
    b.setAttribute("aria-label", on ? "停止" : "听这句");
    b.dataset.tooltip = on ? "停止" : "点播时仅将这句回复交给已配置的语音服务";
    b.setAttribute("aria-pressed", String(on));
  });
}

let silentFrame: number | undefined;
function releasePose() {
  if (silentFrame !== undefined) cancelAnimationFrame(silentFrame);
  silentFrame = undefined;
  stage?.pose([0, 0, 0, 0]);
}
function textDelivery(cue: unknown, text: string) {
  if (!stage || !isDelivery(cue)) return;
  const target = stage,
    pose = deliveryTrack(cue, text),
    duration = readingMs(text),
    start = performance.now();
  const draw = (now: number) => {
    if (stage !== target || document.hidden || now - start >= duration) {
      releasePose();
      return;
    }
    target.pose(pose(now - start));
    silentFrame = requestAnimationFrame(draw);
  };
  silentFrame = requestAnimationFrame(draw);
}

export function stopSpeech() {
  motion.stop();
  haltAudio();
}
function haltAudio() {
  releasePose();
  speechEpoch++;
  const p = playing;
  playing = undefined;
  if (p) {
    info("已停止");
    p.abort.abort();
    if (p.frame !== undefined) cancelAnimationFrame(p.frame);
    if (p.source) {
      p.source.onended = null;
      p.source.stop();
      p.source.disconnect();
    }
  }
  stage?.mouth(0);
  buttons();
}
function clearModel() {
  releasePose();
  scene?.dispose();
  scene = undefined;
  ++setup;
  (element("ema-portrait-confirm") as HTMLDialogElement | null)?.close("cancel");
  element("ema-costumes")?.setAttribute("hidden", "");
  element("ema-expression-list")?.replaceChildren();
  stage?.dispose();
  stage = undefined;
  element("ema-live-viewport")?.replaceChildren();
  element("ema-close-model")?.setAttribute("hidden", "");
}
export function leaveStage() {
  removeVrc?.();
  removeVrc = undefined;
  motion.close();
  stopSpeech();
  clearModel();
  last = undefined;
  if (ctx) {
    void ctx.close().catch(() => {});
    ctx = undefined;
  }
  element("ema-stage")?.remove();
  owner = "";
}

// Derive a smoothed mouth opening from the actual decoded playback clock.
// A silent section closes the mouth; there is no typing or token animation.
export function mouthLevel(samples: Float32Array, start: number, rate: number): number {
  const end = Math.min(samples.length, start + Math.round(rate * 0.032));
  if (start < 0 || start >= end) return 0;
  let energy = 0;
  for (let i = start; i < end; i++) energy += samples[i] * samples[i];
  return Math.min(1, Math.max(0, (Math.sqrt(energy / (end - start)) - 0.008) * 6));
}

// Only a send made after the user opted in can start automatic speech.
// History, other channels and re-renders never start a Studio turn.
export function beginStudioReply() {
  const checkbox = element("ema-auto-speech") as HTMLInputElement | null;
  if (
    !checkbox ||
    (!checkbox.checked && !stage && !motion.ready()) ||
    document.hidden ||
    !owner ||
    owner !== state.currentId
  )
    return undefined;
  stopSpeech();
  const turn = motion.listen();
  const epoch = speechEpoch,
    speak = checkbox.checked,
    target = stage;
  const before = new Set(state.chat?.messages?.map((m) => m.id));
  return (reply?: Partial<ChatMessageItem>) => {
    if (
      epoch !== speechEpoch ||
      !checkbox.isConnected ||
      checkbox.checked !== speak ||
      owner !== state.currentId ||
      document.hidden ||
      reply?.role !== "companion" ||
      reply.speaker !== owner ||
      !isStudioSource(reply) ||
      !reply.id ||
      before.has(reply.id)
    )
      return turn?.cancel();
    const saved = state.chat?.messages.find((m) => m.id === reply.id);
    if (saved?.role !== "companion" || saved.speaker !== owner ||
        saved.world !== reply.world || saved.channel !== reply.channel)
      return turn?.cancel();
    if (speak) void play(reply.id, turn);
    else {
      turn?.reply(saved.delivery, saved.text);
      if (target === stage) textDelivery(saved.delivery, saved.text);
    }
  };
}

async function play(id: string, turn?: ReturnType<typeof motion.listen>) {
  const stop = playing?.id === id;
  if (turn) haltAudio();
  else stopSpeech();
  if (stop) {
    info("已停止");
    return;
  }
  const who = owner;
  const msg = state.chat?.messages.find(
    (m) => m.id === id && m.role === "companion" && m.speaker === who,
  );
  if (!msg?.text?.trim() || state.currentId !== who) return turn?.cancel();
  const op: NonNullable<typeof playing> = { id, abort: new AbortController() };
  playing = op;
  buttons();
  info("正在合成…");
  const current = () => playing === op && state.currentId === who && owner === who;
  try {
    const ac = (ctx ??= new AudioContext());
    if (ac.state !== "running") await ac.resume();
    if (!current()) return;
    const delivery = isStudioSource(msg) ? msg.delivery : undefined;
    const key = JSON.stringify([who, id, msg.at, msg.text, delivery]);
    let buffer = last?.key === key ? last.audio : undefined;
    if (!buffer) {
      const res = await fetch(personaUrl(who, `/messages/${encodeURIComponent(id)}/playback`), {
        method: "POST", mode: "same-origin", redirect: "error", cache: "no-store", signal: op.abort.signal,
        headers: { "Content-Type": "application/json" }, body: "{}",
      });
      if (!current()) return;
      if (!res.ok || !res.headers.get("content-type")?.startsWith("audio/mpeg")) {
        const code = (await res.json().catch(() => ({}))).error;
        if (!current()) return;
        stopSpeech();
        info(
          res.status === 503
            ? "语音暂不可用，请到「伙伴设置 → 调整音色」检查设置"
            : res.status === 404
              ? "这句已不可用"
              : code === "too_long"
                ? "这句超过语音长度限制"
                : res.status === 422
                  ? "没有可朗读的内容"
                  : "合成暂时不可用",
        );
        return;
      }
      buffer = await ac.decodeAudioData(await res.arrayBuffer());
      if (!current()) return;
      last = { key, audio: buffer };
    }
    const source = ac.createBufferSource();
    op.source = source;
    source.buffer = buffer;
    source.connect(ac.destination);
    const samples = buffer.getChannelData(0),
      rate = buffer.sampleRate;
    // Plan once against this exact buffer. Reuse its clock, never shift the jaw.
    const pose =
      (stage || turn) && isDelivery(delivery)
        ? deliveryTrack(delivery, msg.text, { samples, rate })
        : undefined;
    turn?.reply(delivery, msg.text, buffer.duration * 1000);
    const start = ac.currentTime;
    let level = 0;
    const draw = () => {
      if (!current()) return;
      if (stage || turn) {
        const i = Math.floor((ac.currentTime - start) * rate);
        level = level * 0.28 + mouthLevel(samples, i, rate) * 0.72;
        const ms = (i * 1000) / rate;
        const frame = pose?.(ms);
        stage?.mouth(level);
        if (frame) stage?.pose(frame);
        turn?.sound(ms, level, frame);
      }
      op.frame = requestAnimationFrame(draw);
    };
    source.onended = () => {
      if (!current()) return;
      turn?.end();
      playing = undefined;
      if (op.frame !== undefined) cancelAnimationFrame(op.frame);
      source.disconnect();
      stage?.mouth(0);
      releasePose();
      buttons();
      info("已播完");
    };
    source.start(start);
    info("播放中");
    draw();
  } catch {
    if (current()) {
      stopSpeech();
      info("无法播放，请检查声音设置");
    }
  }
}

function picker(id: string, run: (files: File[]) => Promise<void>) {
  const input = element(id) as HTMLInputElement;
  input.onchange = () => {
    const files = Array.from(input.files || []);
    input.value = "";
    if (files.length) void run(files);
  };
}
function panel() {
  const host = element("use-messages-stream");
  if (!host || element("ema-stage")) return;
  host.insertAdjacentHTML(
    "beforebegin",
    '<div id="ema-stage">' +
      '<div class="ema-stage-row"><button type="button" id="ema-model-toggle" class="btn btn-ghost btn-sm" aria-expanded="false" aria-controls="ema-local-panel">Live2D 与语音</button>' +
      '<span id="ema-model-status" role="status"></span>' +
      '<button type="button" class="btn btn-ghost btn-sm" id="ema-close-model" hidden>卸下</button>' +
      '<span id="ema-sound-status" role="status">点播会将本句交给语音服务</span></div>' +
      '<div id="ema-local-panel" hidden><div class="ema-stage-row">' +
      '<label class="btn btn-sm btn-secondary">选择模型<input type="file" webkitdirectory multiple id="ema-model-files"></label>' +
      '<span id="ema-driver-name">自动连接本机 Pet · Live2D</span></div>' +
      '<p id="ema-model-note">选择含 .model3.json 的目录，可仅预览或为当前角色在本机记住。</p>' +
      '<div class="ema-binding"><span id="ema-memory-state" role="status"></span><button type="button" id="ema-restore" hidden>载入已记住的模型</button><button type="button" id="ema-forget" hidden>忘记本机模型</button></div>' +
      '<details id="ema-costumes" hidden><summary>模型表情</summary><div id="ema-expression-list"></div></details>' +
      '<details id="ema-driver-options"><summary>兼容渲染器</summary>' +
      "<p>本机没有 Pet 驱动时，也可选用旧版 Shot 的 vendor 文件夹。</p>" +
      '<div class="ema-stage-row"><label class="btn btn-sm btn-secondary">选择渲染器<input type="file" webkitdirectory multiple id="ema-engine-files"></label>' +
      '<button type="button" class="btn btn-sm btn-ghost" id="ema-pet-retry">使用本机 Pet 驱动</button></div></details>' +
      '<p><label><input type="checkbox" id="ema-auto-speech"> 自动朗读本次对话的新回复</label></p><p>点播或开启朗读会将对应回复交给已配置的语音服务，可能消耗额度。不读独白，不上传模型。</p>' +
      '<p><button type="button" class="btn btn-sm btn-secondary" id="ema-motion-connect">连接本机动作</button>　实验 · 先启动本机动作窗口（127.0.0.1:17367）。只同步本次会话的新对话动作与时序，不传台词或声音。</p></div>' +
      '<div id="ema-live-viewport"></div></div>',
  );
  const toggle = element("ema-model-toggle")!,
    settings = element("ema-local-panel")!;
  toggle.onclick = () => {
    settings.hidden = !settings.hidden;
    toggle.setAttribute("aria-expanded", String(!settings.hidden));
  };
  removeVrc = vrcDoor(toggle);
  const connect = element("ema-motion-connect");
  if (connect) connect.onclick = () => motion.toggle(connect);
  const auto = element("ema-auto-speech") as HTMLInputElement;
  auto.onchange = () => {
    stopSpeech();
    if (!auto.checked) {
      info("仅按句点播");
      return;
    }
    try {
      const ac = (ctx ??= new AudioContext());
      void ac.resume().catch(() => {
        if (auto.isConnected && auto.checked) {
          auto.checked = false;
          info("无法启用朗读");
        }
      });
      info("自动朗读 · 仅本次对话");
    } catch {
      auto.checked = false;
      info("无法启用朗读");
    }
  };
  if (engine) modelInfo("渲染器可用");
  element("ema-close-model")!.onclick = () => {
    clearModel();
    note.textContent = "当前未加载模型。";
    report();
    modelInfo("已卸下");
  };
  const driver = element("ema-driver-name")!;
  const options = element("ema-driver-options") as HTMLDetailsElement;
  function driverName() {
    driver.textContent =
      engine?.kind === "manual"
        ? "本页 · 兼容渲染器"
        : engine
          ? "已连接 · 本机 Pet"
          : "自动连接本机 Pet · Live2D";
  }
  driverName();
  element("ema-pet-retry")!.onclick = () => {
    clearModel();
    engine = undefined;
    driverName();
    options.open = false;
    element("ema-model-files")!.click();
  };
  picker("ema-engine-files", async (files) => {
    clearModel();
    engine = undefined;
    driverName();
    const seq = setup;
    modelInfo("验证渲染器…");
    try {
      const checked = await localEngine(files);
      if (seq !== setup) return;
      engine = checked;
      driverName();
      options.open = false;
      modelInfo("已就绪，请选择模型");
    } catch (e) {
      if (seq === setup) modelInfo((e as Error).message);
    }
  });
  const key = portraitKey(location.pathname, owner);
  const memory = element("ema-memory-state")!;
  const forget = element("ema-forget") as HTMLButtonElement;
  const restore = element("ema-restore") as HTMLButtonElement;
  const note = element("ema-model-note")!;
  const closet = element("ema-costumes")!;
  const list = element("ema-expression-list")!;
  let saved: Portrait | undefined;
  const current = (seq: number) =>
    seq === setup && state.currentId === owner && settings.isConnected;

  function report() {
    forget.hidden = !saved;
    restore.hidden = !saved || !!stage;
    memory.textContent = saved ? "本机已记住 · " + saved.model.name : "";
  }
  async function restoreSaved() {
    if (!saved || !settings.isConnected || restore.disabled) return;
    restore.disabled = true;
    // A stored pose requires the same verified driver even after a manual preview.
    if (engine?.kind === "manual") engine = undefined;
    const seq = ++setup;
    try {
      await display(saved, seq, false);
    } catch (e) {
      fail(seq, e);
    } finally {
      restore.disabled = false;
    }
  }
  restore.onclick = restoreSaved;
  forget.onclick = async () => {
    forget.disabled = true;
    const seq = setup;
    try {
      await portraitStore(key, null);
      saved = undefined;
      report();
      if (current(seq)) {
        clearModel();
        modelInfo("已忘记本机模型");
        note.textContent = "重新选择模型即可加载。";
      }
    } catch {
      memory.textContent = "未能删除本机副本，请重试。";
    } finally {
      forget.disabled = false;
    }
  };

  function expressions(data: Portrait, seq: number) {
    list.replaceChildren();
    closet.hidden = !data.model.expressions.length;
    data.model.expressions.forEach((expression, i) => {
      const label = document.createElement("label");
      const check = document.createElement("input");
      check.type = "checkbox";
      check.checked = data.active.includes(i);
      check.onchange = async () => {
        if (!current(seq)) return;
        data.active = check.checked ? [...data.active, i] : data.active.filter((id) => id !== i);
        stage?.expressions(data.active);
        if (data === saved) {
          try {
            await portraitStore(key, data);
          } catch {
            if (current(seq)) memory.textContent = "表情已生效，未能记住本次更改。";
          }
        }
      };
      label.append(check, document.createTextNode(expression.name));
      list.append(label);
    });
  }

  async function display(data: Portrait, seq: number, save: boolean) {
    if (!current(seq)) return;
    if (!engine) {
      modelInfo("正在连接本机 Pet 驱动…");
      const pet = await petEngine();
      if (!current(seq)) return;
      engine = pet;
      driverName();
    }
    const native = engine.kind === "pet";
    modelInfo("正在加载本机模型…");
    options.open = false;
    stage = mountLiveStage(
      element("ema-live-viewport")!,
      engine,
      data.model,
      (ready) => {
        if (!current(seq)) return;
        if (!ready) {
          fail(seq, Error("未能显示模型，请检查 WebGL 和模型文件。"));
          return;
        }
        scene = theatre(element("ema-stage")!, (id) => void play(id), stopSpeech);
        scene.voice(playing?.id);
        modelInfo("已连接");
        settings.hidden = true;
        toggle.setAttribute("aria-expanded", "false");
        note.textContent = (native ? "当前形象 · " : "兼容预览 · ") + data.model.name;
        if (native) expressions(data, seq);
        if (save && native) {
          memory.textContent = "正在本机保存…";
          void portraitStore(key, data).then(
            () => {
              if (!settings.isConnected) return;
              saved = data;
              report();
            },
            () => {
              if (current(seq)) {
                memory.textContent = "本机存储不可用，仅本次预览。";
                showToast("本机存储不可用，仅本次预览。");
              }
            },
          );
        }
      },
      data.active,
    );
    restore.hidden = true;
    element("ema-close-model")!.removeAttribute("hidden");
  }

  function fail(seq: number, e: unknown) {
    if (!current(seq)) return;
    clearModel();
    report();
    settings.hidden = false;
    toggle.setAttribute("aria-expanded", "true");
    if (e instanceof PetUnavailable) options.open = true;
    modelInfo(e instanceof Error ? e.message : "无法载入本机模型。");
  }

  let picking = false;
  picker("ema-model-files", async (files) => {
    if (picking) return;
    picking = true;
    const seq = stage ? setup : ++setup;
    modelInfo("正在读取本机模型…");
    try {
      const model = await localModel(files);
      if (!current(seq)) return;
      if (!engine) {
        const pet = await petEngine();
        if (!current(seq)) return;
        engine = pet;
        driverName();
      }
      const choice =
        engine.kind === "pet"
          ? await choosePortrait(model, state.persona?.profile?.displayName || owner)
          : "preview";
      if (!current(seq)) return;
      if (choice === "cancel") {
        modelInfo(stage ? "已连接" : "");
        return;
      }
      const active =
        choice === "apply" ? [model.expressions.findIndex((x) => x.name === "去水印")] : [];
      const persist = choice !== "preview";
      const prepared = persist ? await snapshot(model) : model;
      if (!current(seq)) return;
      clearModel();
      await display({ model: prepared, active }, setup, persist);
    } catch (e) {
      if (current(seq) && stage) {
        // A cancelled or invalid replacement must not destroy the current portrait.
        modelInfo("已连接");
        showToast(e instanceof Error ? e.message : "无法载入本机模型。");
      } else fail(seq, e);
    } finally {
      picking = false;
    }
  });

  const initial = setup;
  void portraitStore(key).then(
    (data) => {
      if (!settings.isConnected) return;
      saved = data;
      report();
      if (data && current(initial)) void restoreSaved();
    },
    () => {
      if (current(initial)) memory.textContent = "当前浏览器无法记住模型，仍可预览。";
    },
  );
}

function playLine(this: GlobalEventHandlers) {
  const button = this as HTMLButtonElement;
  const id = button.dataset.playVoice;
  if (id && button.isConnected && state.step === "use" && owner === state.currentId) void play(id);
}

export function connectStage(stream: HTMLElement) {
  if (owner !== state.currentId) {
    leaveStage();
    owner = state.currentId || "";
  }
  if (!owner || state.step !== "use") return;
  panel();
  scene?.update();
  buttons();
  stream.querySelectorAll<HTMLButtonElement>("[data-play-voice]").forEach((b) => {
    if (b.onclick !== playLine) b.onclick = playLine;
  });
}
