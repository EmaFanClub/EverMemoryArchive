import type { DialogueSignal } from "@prism-shadow/EverMemoryArchive/action-motion";
import { isDelivery } from "@penguinharness/use-ema/companion-contract";
import { readingMs } from "./delivery-track.js";

const origin = "http://127.0.0.1:17367";
// One user-initiated popup, one capability/port. No fetch, chat copy,
// account ID, model data, transcript, or audio leaves the Workbench.
export function motionWindow() {
  let panel: Window | null = null,
    port: MessagePort | undefined,
    connected = false,
    serial = 0,
    active = 0;
  let timer: number | undefined, button: HTMLElement | undefined;
  function label(text: string) {
    if (button) button.textContent = text;
  }
  function send(x: DialogueSignal) {
    if (connected) port?.postMessage(x);
  }
  function stop(id = active) {
    if (id && id === active) {
      send({ type: "stop", id });
      active = 0;
    }
  }
  function close() {
    stop();
    if (panel) {
      window.removeEventListener("message", ready);
      window.removeEventListener("pagehide", close);
      if (timer !== undefined) window.clearInterval(timer);
    }
    port?.postMessage("bye");
    port?.close();
    connected = false;
    panel = null;
    port = undefined;
    timer = undefined;
    label("连接本机动作");
  }
  function ready(e: MessageEvent) {
    if (!panel || e.source !== panel || e.origin !== origin || e.data !== "ema-ready/v1" || port)
      return;
    const { port1, port2 } = new MessageChannel();
    port = port1;
    port1.onmessage = ({ data }) => {
      if (port !== port1) return;
      if (data === "bye") close();
      else if (data === "ready") {
        connected = true;
        label("断开本机动作");
      }
    };
    panel.postMessage("ema-pose/v1", origin, [port2]);
  }
  function toggle(control: HTMLElement) {
    button = control;
    if (panel) return close();
    window.addEventListener("message", ready);
    window.addEventListener("pagehide", close);
    panel = window.open(origin + "/#ema", "_blank", "popup,width=1088,height=640");
    if (!panel) {
      window.removeEventListener("message", ready);
      window.removeEventListener("pagehide", close);
      label("允许弹窗后重试");
      return;
    }
    label("等待确认 · 取消");
    const deadline = Date.now() + 45000;
    timer = window.setInterval(() => {
      if (panel?.closed || (!connected && Date.now() > deadline)) close();
    }, 1000);
  }
  function listen() {
    if (!connected) return;
    const id = (active = ++serial);
    send({ type: "listen", id });
    let last = -Infinity;
    return {
      cancel: () => stop(id),
      reply(cue: unknown, text: string, audioMs?: number) {
        if (id !== active) return;
        const ms = audioMs ?? readingMs(text);
        const beats =
          audioMs === undefined
            ? Array.from(text.matchAll(/[，。！？；,.!?]/gu), (m) =>
                Math.round((ms * ((m.index ?? 0) + 1)) / Math.max(1, text.length)),
              ).slice(0, 22)
            : [];
        send({
          type: "reply",
          id,
          ms,
          voice: audioMs !== undefined,
          cue: isDelivery(cue) ? cue : undefined,
          beats,
        });
      },
      sound(ms: number, mouth: number, face?: number[]) {
        if (id !== active || ms - last < 25) return;
        last = ms;
        send({ type: "sound", id, ms, mouth, face });
      },
      end() {
        if (id !== active) return;
        send({ type: "end", id });
        active = 0;
      },
    };
  }
  return { toggle, close, listen, stop, ready: () => connected };
}
