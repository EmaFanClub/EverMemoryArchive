import { petEngine, PetUnavailable } from "./pet-engine.js";
import { apiUrl, escapeHtml, state } from "./state.js";
import { theatre } from "./theatre.js";
import {
  localEngine,
  localModel,
  mountLiveStage,
  type LiveStage,
  type LocalEngine,
} from "./live2d.js";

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
    b.textContent = on ? "停止" : "听这句";
    b.setAttribute("aria-pressed", String(on));
  });
}
export function voiceButton(id: string) {
  return (
    '<button type="button" class="msg-os-toggle ema-listen" data-play-voice="' +
    escapeHtml(id) +
    '" title="点播时仅将这句回复交给已配置的语音服务">听这句</button>'
  );
}

export function stopSpeech() {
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
  scene?.dispose();
  scene = undefined;
  ++setup;
  stage?.dispose();
  stage = undefined;
  element("ema-live-viewport")?.replaceChildren();
  element("ema-close-model")?.setAttribute("hidden", "");
}
export function leaveStage() {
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
// Not a chat observer: history, world events and re-renders never call this.
export function beginStudioReply() {
  const checkbox = element("ema-auto-speech") as HTMLInputElement | null;
  if (!checkbox?.checked || document.hidden || !owner || owner !== state.currentId)
    return undefined;
  stopSpeech();
  const epoch = speechEpoch;
  const before = new Set(state.chat?.messages?.map((m) => m.id));
  return (reply?: { id?: string; role?: string; speaker?: string; world?: string }) => {
    if (
      epoch !== speechEpoch ||
      !checkbox.isConnected ||
      !checkbox.checked ||
      document.hidden ||
      reply?.role !== "companion" ||
      reply.speaker !== owner ||
      reply.world ||
      !reply.id ||
      before.has(reply.id)
    )
      return;
    void play(reply.id);
  };
}

async function play(id: string) {
  const stop = playing?.id === id;
  stopSpeech();
  if (stop) {
    info("已停止");
    return;
  }
  const who = owner;
  const msg = state.chat?.messages.find(
    (m) => m.id === id && m.role === "companion" && m.speaker === who,
  );
  if (!msg || state.currentId !== who) return;
  const op: NonNullable<typeof playing> = { id, abort: new AbortController() };
  playing = op;
  buttons();
  info("正在合成…");
  const current = () => playing === op && state.currentId === who && owner === who;
  try {
    const ac = (ctx ??= new AudioContext());
    if (ac.state !== "running") await ac.resume();
    if (!current()) return;
    const key = JSON.stringify([who, id, msg.at, msg.text]);
    let buffer = last?.key === key ? last.audio : undefined;
    if (!buffer) {
      const res = await fetch(apiUrl("persona/voice"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: who, messageId: id }),
        signal: op.abort.signal,
        cache: "no-store",
      });
      if (!current()) return;
      if (!res.ok || !res.headers.get("content-type")?.startsWith("audio/mpeg")) {
        const code = (await res.json().catch(() => ({}))).error;
        if (!current()) return;
        stopSpeech();
        info(
          res.status === 503
            ? "尚未配置语音服务"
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
    const start = ac.currentTime,
      samples = buffer.getChannelData(0),
      rate = buffer.sampleRate;
    let level = 0;
    const draw = () => {
      if (!current()) return;
      if (stage) {
        const i = Math.floor((ac.currentTime - start) * rate);
        level = level * 0.28 + mouthLevel(samples, i, rate) * 0.72;
        stage.mouth(level);
      }
      op.frame = requestAnimationFrame(draw);
    };
    source.onended = () => {
      if (!current()) return;
      playing = undefined;
      if (op.frame !== undefined) cancelAnimationFrame(op.frame);
      source.disconnect();
      stage?.mouth(0);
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
      '<button type="button" class="msg-os-toggle" id="ema-close-model" hidden>卸下</button>' +
      '<span id="ema-sound-status" role="status">点播会将本句交给语音服务</span></div>' +
      '<div id="ema-local-panel" hidden><div class="ema-stage-row">' +
      '<label class="btn btn-sm btn-secondary">选择模型<input type="file" webkitdirectory multiple id="ema-model-files"></label>' +
      '<span id="ema-driver-name">自动连接本机 Pet · Live2D</span></div>' +
      "<p>直接选择含 .model3.json 的模型文件夹。只在本页加载，不上传；切换角色后卸下。</p>" +
      '<details id="ema-driver-options"><summary>兼容渲染器</summary>' +
      "<p>本机没有 Pet 驱动时，也可选用旧版 Shot 的 vendor 文件夹。</p>" +
      '<div class="ema-stage-row"><label class="btn btn-sm btn-secondary">选择渲染器<input type="file" webkitdirectory multiple id="ema-engine-files"></label>' +
      '<button type="button" class="btn btn-sm btn-ghost" id="ema-pet-retry">使用本机 Pet 驱动</button></div></details>' +
      '<p><label><input type="checkbox" id="ema-auto-speech"> 自动朗读本次对话的新回复</label></p><p>点播或开启朗读会将对应回复交给已配置的语音服务，可能消耗额度。不读独白，不上传模型。</p></div>' +
      '<div id="ema-live-viewport"></div></div>',
  );
  const toggle = element("ema-model-toggle")!,
    settings = element("ema-local-panel")!;
  toggle.onclick = () => {
    settings.hidden = !settings.hidden;
    toggle.setAttribute("aria-expanded", String(!settings.hidden));
  };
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
  picker("ema-model-files", async (files) => {
    clearModel();
    const seq = setup;
    modelInfo("正在读取本机模型…");
    try {
      const data = await localModel(files);
      if (seq !== setup) return;
      if (!engine) {
        modelInfo("正在连接本机 Pet 驱动…");
        const pet = await petEngine();
        if (seq !== setup) return;
        engine = pet;
        driverName();
      }
      modelInfo("正在加载本机模型…");
      options.open = false;
      stage = mountLiveStage(element("ema-live-viewport")!, engine, data, (ready) => {
        if (seq !== setup) return;
        if (!ready) {
          clearModel();
          options.open = true;
          settings.hidden = false;
          toggle.setAttribute("aria-expanded", "true");
          modelInfo("未能显示模型，请检查 WebGL 和模型文件，或切换渲染器。");
          return;
        }
        scene = theatre(element("ema-stage")!, (id) => void play(id), stopSpeech);
        scene.voice(playing?.id);
        modelInfo("已连接");
        settings.hidden = true;
        toggle.setAttribute("aria-expanded", "false");
      });
      element("ema-close-model")!.removeAttribute("hidden");
    } catch (e) {
      if (seq === setup) {
        clearModel();
        settings.hidden = false;
        toggle.setAttribute("aria-expanded", "true");
        if (e instanceof PetUnavailable) options.open = true;
        modelInfo((e as Error).message);
      }
    }
  });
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
    b.onclick = () => {
      if (b.dataset.playVoice) void play(b.dataset.playVoice);
    };
  });
}
