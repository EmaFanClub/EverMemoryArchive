// The page already measured proximity. A spoken turn borrows that single
// observation, not a history of where the visitor used to be.
export function sceneSignal(s, near) {
  const h = s.house;
  if (!h?.dwelling || !h.foreground || h.local || s.rehearsal) return;
  return {
    activity: h.dwelling.active ? "working" : h.foreground,
    near: near === "near" || near === "beside" ? near : "none",
  };
}

// These spans are for the additive head animation only. The room and its
// permissions never depend on the duration of a gesture or a voice sample.
const span = { glance: 1.6, listen: 4, stay: 3 };
export function voiceFocus(s, choice) {
  const h = s.house;
  if (!Object.hasOwn(span, choice) || h.withdrawn || h.dwelling?.active?.[0] === "sleep") return;
  h.speechFocus = { choice, start: s.now, until: s.now + span[choice], revision: h.revision };
}

export function releaseFocus(s) {
  const focus = s?.house?.speechFocus;
  if (!focus || focus.out != null) return;
  focus.out = s.now;
  focus.until = Math.min(focus.until, s.now + .32);
}

export function stepFocus(s) {
  const h = s.house, focus = h?.speechFocus;
  if (!focus) return;
  if (h.local || s.rehearsal || h.dwelling?.active?.[0] === "sleep" || s.now >= focus.until) {
    delete h.speechFocus;
    return;
  }
  focus.revision = h.revision;
  if (focus.choice === "listen" && focus.out == null && s.roomVoice > 0)
    focus.until = Math.min(focus.start + 9, Math.max(focus.until, s.now + .75));
}
