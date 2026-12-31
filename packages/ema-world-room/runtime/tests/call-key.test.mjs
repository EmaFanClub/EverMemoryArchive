import test from "node:test";
import assert from "node:assert/strict";
import { createRoomControls } from "../client/room-controls.mjs";

test("E calls once without Studio, except while editing or using a shortcut", t => {
  globalThis.window = new EventTarget();
  globalThis.document = {
    documentElement: { hasAttribute: key => key === "data-together" },
    querySelector: () => null, querySelectorAll: () => [],
  };
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
  });
  const call = t.mock.fn();
  const chat = { hidden: true };
  createRoomControls({
    $: () => ({}), canvas: new EventTarget(), chat, studio: false,
    read: () => ({ ready: true }), sharedRoom: { contact: { call } },
  }).bind();
  const press = options => window.dispatchEvent(Object.assign(
    new Event("keydown", { cancelable: true }), { code: "KeyE", key: "e" }, options,
  ));
  chat.hidden = false;
  press();
  chat.hidden = true;
  press({ isComposing: true });
  press({ ctrlKey: true });
  assert.equal(call.mock.callCount(), 0);
  press();
  press({ repeat: true });
  assert.equal(call.mock.callCount(), 1);
});
