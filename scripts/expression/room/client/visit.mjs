import { residentLabel } from "../scene/label.mjs";
// A per-tab fence plus a service-side budgeted fence. No session cookies,
// tracking identifiers, room state or visitor text in browser storage.
export function arrivalGate(busy, now = Date.now, store = () => globalThis.sessionStorage) {
  const key = "hd0.visited.at";
  let done = false;
  return {
    busy,
    claim() {
      if (done) return false;
      done = true;
      try {
        const storage = store(),
          last = Number(storage.getItem(key)),
          t = now();
        if (last > 0 && t - last < 900000) return false;
        storage.setItem(key, String(t));
      } catch {
        /* Private browsing still has the service-side gate. */
      }
      return true;
    },
  };
}

// Keep the real chat and the source of its gestures distinguishable in
// the same panel. In particular, never interpret "yes" as a motion receipt.
export function chatState(s, synced, stale = false) {
  if (stale) return { label: "聊天入口已更新 · 刷新后才能同步新动作" };
  if (s?.house?.local || s?.rehearsal)
    return { label: `本机演练 · 消息会送到${residentLabel}，动作不会同步`, restore: true };
  if (!synced) return { label: "等待房间同步 · 当前只能聊天" };
  const h = s.house,
    visit = h.visit;
  if (h.touchStopped) return { label: "已暂停主动亲近 · 可说「可以靠近了」恢复" };
  if (visit && s.now - visit.at < 18)
    return {
      label:
        "到访 #" + visit.id + " · " + visit.choice + (visit.speech ? " · 选择开口" : " · 没有开口"),
      soft: true,
    };
  return null;
}

export function visitStrip(doc, returnToRoom) {
  const strip = doc.createElement("div"),
    label = doc.createElement("span"),
    back = doc.createElement("button");
  strip.id = "visitStrip";
  strip.hidden = true;
  label.setAttribute("role", "status");
  back.type = "button";
  back.textContent = "回到实况";
  back.title = "退出演练，恢复她的实际状态。保留聊天和草稿；书位允许时带上手里的书。";
  back.onclick = returnToRoom;
  strip.append(label, back);
  doc.querySelector("#lines").before(strip);
  let previous;
  return (state) => {
    const text = state?.label ?? "";
    if (previous === text) return;
    previous = text;
    label.textContent = text;
    strip.hidden = !state;
    strip.classList.toggle("soft", !!state?.soft);
    back.hidden = !state?.restore;
  };
}
