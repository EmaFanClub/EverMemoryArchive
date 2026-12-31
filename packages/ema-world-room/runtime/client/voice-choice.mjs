// A device preference, not a reusable voice token. No text, session, URL or history.
// A previous click predating this explicit "remember" control is not consent.
export function voiceChoice(actor, storage = () => globalThis.localStorage) {
  const key = typeof actor === "string" && /^[a-z][a-z0-9_-]{0,63}$/.test(actor)
    ? "hd0.minimax.remember.v1." + actor : null;
  return {
    key,
    read() {
      try { return !!key && storage().getItem(key) === "on"; }
      catch { return false; }
    },
    save(value) {
      if (!key) return false;
      try {
        if (value) storage().setItem(key, "on");
        else storage().removeItem(key);
        return true;
      } catch { return false; }
    },
  };
}

// Restoring an opt-in is not a gesture. An autoplay-restricted browser can
// unlock on the ordinary Enter/click used to enter the room or start typing.
export function bindVoice(win, choice, device, toggle) {
  const unlock = event => {
    if (!event.isTrusted || event.isComposing || event.repeat || toggle.contains(event.target)) return;
    device.unlock();
  };
  for (const type of ["keydown", "pointerdown", "pointerup", "click"])
    win.addEventListener(type, unlock, true);
  win.addEventListener("storage", e => {
    // Muting in another tab applies here too; never switch on another tab.
    if (e.key === null || (e.key === choice.key && e.newValue !== "on")) device.mute();
  });
  win.addEventListener("pageshow", e => {
    if (e.persisted && !choice.read()) device.mute();
  });
  device.restore();
}
