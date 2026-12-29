import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import * as ai from "../scene/entry.mjs";
import { contactView } from "../client/contact.mjs";
import { room, tick, paint as paintRoom } from "./room-fixture.mjs";

// A browser focus event and a rendered frame are separate inputs.
export function browser(t, attributes = []) {
  const flags = new Set(attributes);
  const window = new EventTarget();
  const status = { after(panel) { this.panel = panel; } }, inspector = {};
  let focused = true;
  const document = Object.assign(new EventTarget(), {
    hidden: false,
    hasFocus: () => focused,
    documentElement: { hasAttribute: key => flags.has(key) },
    querySelector: key => ({ "#rwContact": status, "#tiContact": inspector })[key] ?? null,
    querySelectorAll: () => [],
    createElement: tag => ({
      tag, children: [],
      append(...items) { this.children.push(...items); },
    }),
  });
  const globals = {
    document, window,
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
  };
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    globalThis[key] = value;
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old);
      else delete globalThis[key];
    });
  }
  return {
    flags, window, document, status, inspector,
    button(text) {
      const button = status.panel.children.find(node => node.tag === "button" && node.textContent === text);
      assert(button && !button.hidden && !button.disabled, text + " · " + status.textContent);
      return button;
    },
    checkbox(text) {
      const labels = status.panel.children.filter(node => node.tag === "div").map(row => row.children[0]);
      return labels.find(node => node.children.includes(text))?.children[0];
    },
    toggle(text) {
      const input = this.checkbox(text);
      input.checked = !input.checked;
      input.onchange();
    },
    focus(on) {
      focused = on;
      window.dispatchEvent(new Event(on ? "focus" : "blur"));
    },
    hide(hidden) {
      document.hidden = hidden;
      document.dispatchEvent(new Event("visibilitychange"));
    },
  };
}

// Only replace I/O. Keep the callbacks of old connections for delayed frames.
export function channel() {
  const wire = [], links = [];
  function connect(callbacks) {
    const link = {
      ...callbacks,
      connected() {
        link.stream = randomUUID();
        callbacks.connected();
      },
      replaced() {
        link.stream = null;
        callbacks.replaced();
      },
      send(frame) {
        if (!link.stream) return false;
        wire.push(structuredClone(frame));
        return true;
      },
      close() {
        if (link.closed) return;
        link.closed = true;
        link.stream = null;
        callbacks.disconnected("closed");
      },
    };
    links.push(link);
    return link;
  }
  return { wire, links, connect };
}

export function page(t, {
  s = room(),
  flags = ["data-studio-chat", "data-together", "data-visit", "data-attune"],
  busy = () => false, synced = () => true, remark,
} = {}) {
  const tab = browser(t, flags);
  const { wire, links, connect } = channel();
  const notes = [];
  const view = contactView({
    client: randomUUID(), connect, current: () => ({ s, ai }), synced, busy,
    remark, toast: text => notes.push(text),
  });
  return {
    ...tab, s, view, wire, links, notes,
    watch() {
      const link = links.at(-1);
      if (!link.stream) link.connected();
      view.frame();
    },
    open() {
      this.watch();
      this.button("开始来访").onclick();
    },
    paint() {
      assert(!tab.document.hidden && tab.document.hasFocus() && synced(s), "only paint a visible live scene");
      const shot = paintRoom(s);
      if (shot.attention) view.rendered(shot.attention);
      view.frame();
      return shot;
    },
    receive: msg => links.at(-1).receive(msg),
    get latest() { return wire.findLast(frame => frame.type === "view"); },
  };
}

export function adjacent(t, options = {}) {
  const s = room("sofaWindow");
  const tab = page(t, { ...options, s });
  tab.watch();
  ai.perform(s, "mySofa");
  tick(s, 22 * 30);
  tab.view.frame();
  return tab;
}
