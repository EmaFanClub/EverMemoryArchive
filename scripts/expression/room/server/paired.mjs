import { isPageFrame, isResidentFrame } from "../../../../packages/ema/src/worlds/encounter.ts";
import { hd0Gestures, hd0Shared, isHD0Sky, isHD0VisitorActivity } from "../../../../packages/ema/src/worlds/hd0-actions.ts";
import { bookConflict, hd0Remark } from "../../../../packages/ema/src/worlds/hd0-view.ts";
import { touches } from "../scene/affection-policy.mjs";
import { residentIdentity } from "./identity.mjs";
import { studioGrants } from "./studio-grants.mjs";

// The launch policy is an upper bound. The resident and renderer decide
// what's possible now; the only authority on a fixture change is the World.
export function pairedRoom({
  transport, voice, sky, objects, affection, noticeVisit, ambient, lifeLink, reportOutcomes,
}) {
  const gestures = new Set(["glance", "listen", ...hd0Gestures.map(g => g.id)]);
  if (objects) gestures.add("stand");
  if (affection) for (const touch of touches) gestures.add(touch);

  // Called by the authenticated route before a frame can activate a page.
  function accept(frame) {
    if (!isPageFrame(frame)) return false;
    if (frame.type === "call") return frame.text === residentIdentity.label + "？";
    if (frame.type === "result" && !frame.turn)
      return frame.reason === undefined || !frame.shown && ["cancelled", "rejected", "failed"].includes(frame.reason);
    if (frame.type === "use" && frame.share && (!ambient || !/^[A-Za-z0-9_-]{1,64}$/.test(frame.share))) return false;
    if (frame.type !== "view") return true;
    return !!noticeVisit && (frame.weather === undefined || frame.weather === true) &&
      (frame.at !== "seat" || ["sofaWindow", "sofaInner"].includes(frame.seat)) &&
      (frame.activity === undefined || isHD0VisitorActivity(frame.activity)) &&
      [frame.share, frame.chat, ...Object.values(frame.actions ?? {})].every(
        key => key === undefined || /^[A-Za-z0-9_-]{1,64}$/.test(key));
  }

  // A refusal belongs to the requesting page. Never take the seat merely
  // to discover that its first object is unavailable in the current scene.
  function admit(frame, snapshot, active = false) {
    if (frame.type !== "use" || frame.turn && !active)
      return active || frame.type === "view" || frame.type === "call";
    const deny = reason => ({ type: "used", id: frame.id, ok: false, reason });
    // A paired bookshelf is independent of the household action grant.
    if (!frame.move && (!objects || !frame.turn && !hd0Shared.some(item => item.id === frame.skill)))
      return deny("invalid");
    if (frame.turn) return true;
    const { home, habitat } = snapshot ?? {};
    if (!home || frame.move && !habitat?.spines) return deny("stale");
    // Once admitted, only World adjudicates the operation at commit time.
    if (active) return true;
    if (frame.move) {
      const reason = bookConflict(habitat, frame.move);
      return reason ? deny(reason) : true;
    }
    if (frame.revision !== habitat?.revision || frame.serial !== home.rev ||
        !home.visitor?.includes(frame.skill)) return deny("stale");
    if (frame.bite !== undefined && frame.skill !== "meal") return deny("invalid");
    if (frame.skill === "meal" && (frame.bite === undefined ? home.bites : frame.bite !== (home.bites ?? 0) + 1))
      return deny("stale");
    return true;
  }

  async function open({ client, send, close }) {
    const grants = studioGrants({ reportOutcomes });
    let writer, closed = false, sharing;

    function end(reason) {
      if (closed) return;
      closed = true;
      sharing = undefined;
      voice?.revoke?.(client);
      writer?.close(reason);
    }
    function lost(reason) {
      end(reason);
      close(reason);
    }

    function receive(frame) {
      if (closed || !isResidentFrame(frame)) return false;
      if (frame.type === "used") return send(frame);
      if (frame.kind !== "say") return gestures.has(frame.kind) && send(frame);
      if (!hd0Remark(frame.text)) return false;
      // Only the local one-shot voice broker can issue the page's TTS ticket.
      const { voice: ignored, ...line } = frame;
      if (voice?.register(client, "encounter:" + line.id, { remark: line.text })) line.voice = true;
      return send(line);
    }

    function observe({ activity, share, weather, actions, ...view }) {
      const near = view.at !== "room";
      if (near && actions) {
        const permitted = Object.entries(actions).filter(([kind]) => gestures.has(kind));
        if (permitted.length) view.actions = Object.fromEntries(permitted);
      }
      if (share && ambient && (near || lifeLink)) {
        view.share = share;
        if (activity) view.activity = activity;
      }
      sharing = view.share ? view : undefined;
      const sent = writer.onEvent(view);
      // Sampling cannot hold a withdrawal behind IPC or attach a late reading
      // to another page. The browser supplies consent, never the condition.
      if (sky && weather && sharing && near && !view.busy) {
        void Promise.resolve().then(() => sharing === view ? sky() : undefined).catch(() => {}).then(value => {
          // The resident may have moved since this sample. Never resend the
          // visitor's position or permissions just to add a weather category.
          if (sharing === view && isHD0Sky(value))
            return writer.onEvent({ type: "weather", share, weather: value });
        }).catch(() => lost());
      }
      return sent;
    }

    function onEvent(frame) {
      if (closed) return false;
      if (frame.type === "view") return observe(frame);
      if (frame.type === "leave") {
        const shared = lifeLink && sharing;
        sharing = undefined;
        return writer.onEvent(shared ? { ...frame, shared: true } : frame);
      }
      if (frame.type === "seat" || frame.turn) {
        const authorized = grants.consume(frame);
        if (authorized) return writer.onEvent(authorized);
        return frame.type === "result" || send({ type: "used", id: frame.id, ok: false, reason: "stale" });
      }
      return writer.onEvent(frame.type === "result" && reportOutcomes ? { ...frame, outcomes: true } : frame);
    }

    writer = await transport.open({ client, send: receive, close: lost });
    if (closed) writer.close();
    return { grants, onEvent, close: end };
  }

  return { accept, admit, open };
}
