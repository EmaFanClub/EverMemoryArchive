import * as T from "three";
import { residentLabel } from "../scene/label.mjs";

// The input device and its camera survive rig swaps and scene resets. Read
// the live scene for each event instead of retaining a previous actor or DOM draft.
export function createRoomControls({
  $, canvas, panel, chat, sharedRoom, studio, output, bar, boundary, api,
  read, toast, showChat, ui, clamp, onOverride,
}) {
  const turn = (a, b, f) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * f;
  const V = (...x) => new T.Vector3(...x);
  const view = {
    mode: 0,
    welcome: document.documentElement.hasAttribute("data-together"),
    stable: document.documentElement.hasAttribute("data-together"),
    manual: false,
    pan: V(),
    pos: V(),
    fov: 72,
    orbitTilt: 0.295,
    orbitYaw: 0.48,
  };
  let yaw = 0.48,
    tilt = 0.445,
    zoom = 1.75,
    follow = false,
    auto = false,
    first = true;
  const pressed = new Set();
  let drag;

  function report() {
    const { s, active, rate } = read();
    const gap = Math.hypot(s.p.x - s.a.x, s.p.z - s.a.z);
    return (
      "HD0 · " +
      active.seq.slice(0, 8) +
      " · " +
      rate.toFixed(0) +
      " fps\n" +
      "我 (" +
      s.p.x.toFixed(2) +
      ", " +
      s.p.z.toFixed(2) +
      (sharedRoom ? `) · ${residentLabel} (` : ") · Astra (") +
      s.a.x.toFixed(2) +
      ", " +
      s.a.z.toFixed(2) +
      ") · " +
      gap.toFixed(2) +
      " m\n" +
      "动作 " +
      s.mode +
      " / " +
      s.cue +
      " · 朝向 " +
      (Math.round((yaw * 180) / Math.PI) % 360) +
      "° · 距离 " +
      zoom.toFixed(2) +
      " m" +
      (Object.keys(boundary.status()).length ? "\n已隔离：" + Object.keys(boundary.status()).join(" · ") : "")
    );
  }
  function controls() {
    const { config } = read();
    const values = $("#values");
    values.replaceChildren();
    for (const [key, text, lo, hi] of [
      ["speed", "走路速度", 0.25, 1.4],
      ["companion", "她的步速", 0.28, 1.24],
      ["distance", "停步距离", 0.56, 1.5],
      ["zoom", "环绕距离", 0.26, 6.8],
      ["height", "俯仰角度", -1.52, 1.52],
    ]) {
      const box = document.createElement("label"),
        label = document.createElement("span"),
        input = document.createElement("input"),
        out = document.createElement("output");
      box.append(label, input, out);
      values.append(box);
      input.type = "range";
      input.min = lo;
      input.max = hi;
      input.step = 0.01;
      label.textContent = text;
      const v = key === "zoom" ? zoom : key === "height" ? tilt : config[key];
      input.value = v;
      out.textContent = v.toFixed(2);
      input.oninput = () => {
        const { config } = read();
        config[key] = +input.value;
        if (key === "zoom") zoom = config[key];
        if (key === "height") tilt = config[key];
        out.textContent = config[key].toFixed(2);
        onOverride();
        boundary.optional("ui", ui);
      };
    }
  }
  function act(kind) {
    const { s, active } = read();
    if (!active) return;
    active.ai.perform(s, kind);
    if (kind === "come" && !view.manual && view.mode === 0) {
      follow = true;
      auto = true;
    }
    if (kind === "home") {
      auto = false;
      follow = false;
      s.pending = null;
    }
    boundary.optional("ui", ui);
  }
  function clearKeys() {
    pressed.clear();
    drag = null;
  }
  function focusRoom() {
    canvas.focus({ preventScroll: true });
  }
  function frameFocus() {
    const { s, active, config } = read();
    if (view.mode !== 0) switchView(0);
    view.manual = false;
    view.welcome = !!sharedRoom;
    view.pan.set(0, 0, 0);
    if (view.stable) {
      ({yaw,tilt,zoom} = active.optics.resetPlayerView(view));
      first = true;
      auto = follow = false;
      return;
    }
    auto = true;
    follow = true;
    first = true;
    if (zoom < 0.6 || zoom > 3) zoom = config.zoom;
    if (tilt < 0 || tilt > 1.1) tilt = 0.295;
  }
  function switchView(mode = (view.mode + 1) % 3) {
    const { s, active, env } = read();
    clearKeys();
    auto = follow = false;
    first = true;
    if (view.stable) {
      view.arrival = null;
      view.anchor = null;
    }
    if (view.mode === 0) {
      view.orbitTilt = tilt;
      view.orbitYaw = yaw;
    }
    view.mode = mode;
    view.manual = !!mode;
    if (mode === 2) {
      view.pos.copy(env.cam.position);
    }
    if (mode === 1) {
      tilt = 0;
      yaw = s.p.yaw;
      view.fov = 72;
    }
    if (mode === 0) {
      tilt = view.orbitTilt;
      yaw = view.orbitYaw;
      view.pan.set(0, 0, 0);
    }
    $("#view span").textContent = active.optics.modes[mode];
    $("#tips").hidden = mode !== 0;
    $("#altTips").hidden = !mode;
    $("#altTips").textContent =
      mode === 2
        ? "WASD 飞行 · 空格上升 · Q 下降 · 右拖平移 · Shift 加速 · V 回到角色"
        : "WASD 走动 · 拖动环视 · 滚轮调视野 · E 呼唤 · V 自由飞行";
    if (!panel.hidden) controls();
    focusRoom();
  }
  function togglePanel(on) {
    const { rain } = read();
    rain?.reset();
    panel.hidden = !on;
    clearKeys();
    if (on) {
      showChat(false);
      if(sharedRoom)panel.scrollTop=0;
      controls();
      $("#metrics").textContent = report();
    } else focusRoom();
  }
  function input() {
    if (view.mode === 2) return { x: 0, z: 0 };
    const held = (a, b) => Number(pressed.has(a) || pressed.has(b));
    const f = held("KeyW", "ArrowUp") - held("KeyS", "ArrowDown"),
      r = held("KeyD", "ArrowRight") - held("KeyA", "ArrowLeft");
    return {
      x: f * Math.sin(yaw) - r * Math.cos(yaw),
      z: -f * Math.cos(yaw) - r * Math.sin(yaw),
      slow: held("ShiftLeft", "ShiftRight"),
    };
  }
  function callResident() {
    const { s, active, ready } = read();
    if (sharedRoom) {
      if (!ready) return toast("房间还在加载，未发出呼唤。");
      output?.stop();
      if(studio)active?.ai.softenSpeech?.(s);
      void sharedRoom.contact.call();
    } else act("come");
  }

  const walls = [
    [0, 4.4, 2.412, 6.8, 2.53],
    [0.34, 3.78, 2.251, 4.4, 2.25],
    [3.43, 4.36, 5.6, 4.54, 1.15],
    [0, 3, 0.38, 3.8, 1.9],
    [0, 1.1, 0.45, 2.9, 1.52],
    [2.16, 1.04, 3.05, 2.96, 0.83],
    [2.47, 6.12, 4.51, 6.8, 2.16],
    [3.96, 2.28, 5.54, 4.39, 0.61],
    [3.3, 0.1, 4.9, 0.75, 1.23],
    [3.804, 0.828, 4.44, 1.527, 1.06],
    [0.23, 0.2, 1.24, 1.28, 1.4],
    [2.54, 0.31, 2.95, 0.77, 1.59],
  ].map(
    ([x, z, X, Z, h]) =>
      new T.Box3(V(x - 0.025, -0.25, -Z - 0.025), V(X + 0.025, h + 0.03, -z + 0.025)),
  );
  const ray = new T.Ray(),
    v0 = new T.Vector3();
  function range(o, dir, dist) {
    let limit = dist;
    for (const [p, d, lo, hi] of [
      [o.x, dir.x, 0.11, 5.4],
      [o.y, dir.y, 0.15, 2.41],
      [o.z, dir.z, -6.67, -0.12],
    ]) {
      if (Math.abs(d) > 0.0001) limit = Math.min(limit, ((d > 0 ? hi : lo) - p) / d);
    }
    ray.set(o, dir);
    for (const box of walls)
      if (!box.containsPoint(o) && ray.intersectBox(box, v0))
        limit = Math.min(limit, o.distanceTo(v0) - 0.07);
    return Math.max(0.14, limit);
  }
  function camera(dt) {
    const { s, active, env } = read();
    const { cam } = env,
      { p, a } = s;
    const gap = Math.hypot(a.x - p.x, a.z - p.z);
    const two = !view.mode && auto && gap < 1.56 && ["talk", "approach"].includes(s.mode);
    const focus = V(p.x, 0.59, -p.z);
    let length = zoom,
      angle = tilt,
      turnTo = Math.atan2(a.x - p.x, p.z - a.z);
    if (two && !view.stable) {
      focus.lerp(V(a.x, 0.59, -a.z), 0.5);
      const side = Math.cos(turnTo) >= 0 ? -1 : 1;
      turnTo += side * 1.27;
      length = Math.max(1.62, zoom);
      angle = Math.max(0.42, tilt);
    }
    if (follow && !view.stable) yaw = turn(yaw, turnTo, first ? 1 : 1 - Math.exp(-4.5 * dt));
    if (!view.stable) {
      if (!chat.hidden) focus.y -= 0.095;
      else if (!two && s.mode === "game") focus.y += 0.064;
    }
    if (view.mode === 1)
      focus.y = 0.78 - 0.12 * clamp((p.z - 5.39) / 0.26, 0, 1) * clamp((p.x - 4.49) / 0.25, 0, 1);
    if (view.mode === 2) active.optics.fly(view, pressed, cam, dt);
    active.optics.pointOfView(cam, view, focus, yaw, angle, length, dt, first, range);
    if (view.stable && view.mode === 0) active.optics.protectActors?.(cam, active.rig.actors);
    first = false;
    (active.rig.pickActors ?? active.rig.actors)[0].base.visible =
      view.mode !== 1 && (view.mode === 0 || cam.position.distanceTo(V(p.x, 0.71, -p.z)) > 0.16);
    const at = active.rig.actors[1].B.Head.getWorldPosition(V());
    at.y += 0.273;
    at.project(cam);
    const left = (at.x + 1) * innerWidth * 0.5,
      top = (1 - at.y) * innerHeight * 0.5;
    let tag = $("#tag");
    tag.hidden =
      at.z > 1 ||
      at.z < -1 ||
      top < 56 ||
      top > innerHeight - 100 ||
      left < 72 ||
      left > innerWidth - 72;
    if (!tag.hidden) {
      tag.style.top = top + "px";
      tag.style.left = left + "px";
    }
  }

  function resetCamera() {
    const { active, config } = read();
    if (view.stable) ({ yaw, tilt, zoom } = active.optics.resetPlayerView(view));
    else {
      yaw = 0.48;
      tilt = config.height;
      zoom = config.zoom;
    }
    follow = auto = false;
    first = true;
  }

  function updateTuning(params, previous) {
    if (params.zoom !== previous.zoom) zoom = params.zoom;
    if (params.height !== previous.height) tilt = params.height;
    controls();
  }

  // Register after the HUD so held presses and keyboard shortcuts retain priority.
  function bind() {
    $("#view").onclick = () => {
      if (read().ready) switchView();
    };
    // In the shared room the explicit call is independent of whichever room
    // panel is open. Never take a keystroke from an editor or a confirmation.
    if (sharedRoom) window.addEventListener("keydown", (e) => {
      if (document.querySelector("#resident-qq")?.open) return;
      const { s, active, ready, waitingInvite } = read();
      if (e.key==="Escape" && !e.isComposing && waitingInvite) {
        waitingInvite.cancel();
        e.preventDefault();e.stopImmediatePropagation();return;
      }
      if(e.key==="Escape"&&!e.isComposing&&s?.house?.ask){
        active.ai.confirmCompany(s,false);
        e.preventDefault();e.stopImmediatePropagation();return;
      }
      if(e.key==="Escape"&&!e.isComposing&&active?.ai?.soloPending?.(s)){
        active.ai.pauseCompany(s);
        toast("已取消现场动作");
        e.preventDefault();e.stopImmediatePropagation();return;
      }
      if (e.key==="Escape" && !e.isComposing && s?.house?.allowAffection &&
          (s.house.affection || s.house.chatPending || sharedRoom.contact.calling)){
        active.ai.cancelAffection(s);
        active.ai.pauseCompany?.(s);
        toast("已停止亲近 · 可说「可以靠近了」恢复主动");
        e.preventDefault();e.stopImmediatePropagation();return;
      }
      if (e.key==="Escape"&&!e.isComposing&&(s?.house?.pair||s?.house?.readSeat)){
        active.ai.pauseCompany(s);
        e.preventDefault();e.stopImmediatePropagation();return;
      }
      if (chat.hidden && e.key === "Escape" && !e.isComposing && sharedRoom.contact.waiting && !$("#confirm").open) {
        e.preventDefault();
        e.stopImmediatePropagation();
        sharedRoom.contact.cancel();
        return;
      }
      const keyE = e.code === "KeyE" ||
        ((!e.code || e.code === "Unidentified") && /^[Ee]$/.test(e.key) && e.keyCode !== 229);
      if (!keyE || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey ||
          e.target?.isContentEditable || e.target?.closest?.('input,textarea,select,[contenteditable],[role="textbox"]') ||
          !chat.hidden || $("#confirm").open || !ready) return;
      e.preventDefault();
      // Old scene shortcuts use E to cancel active gestures. Calling isn't a move.
      e.stopImmediatePropagation();
      if (e.repeat) return;
      const inspector = document.querySelector("#trajectoryInspector");
      if (inspector?.open) {
        inspector.close();
        if (!panel.hidden) togglePanel(false);
      }
      callResident();
    }, true);
    window.addEventListener("keydown", (e) => {
      const { ready } = read();
      if (sharedRoom && e.code === "KeyE") return;
      if (!ready || e.isComposing || e.keyCode === 229 || $("#confirm").open || document.querySelector("#trajectoryInspector")?.open) return;
      if (e.key === "Escape") {
        if (!chat.hidden && bar?.back()) return;
        if (!chat.hidden) showChat(false);
        else if (!panel.hidden) togglePanel(false);
        else {
          clearKeys();
          follow = false;
          auto = false;
          focusRoom();
        }
        return;
      }
      if (e.target.closest("input,textarea,#roomWatch select") || e.ctrlKey || e.metaKey || e.altKey) return;
      if (["Enter", " "].includes(e.key) && e.target.closest("button,summary,a")) return;
      if (e.key === "Enter" && chat.hidden) {
        e.preventDefault();
        showChat(true);
        return;
      }
      if (!chat.hidden) return;
      const k = e.code;
      if (
        ![
          "KeyA",
          "KeyD",
          "KeyW",
          "KeyS",
          "ArrowUp",
          "ArrowDown",
          "ArrowLeft",
          "ArrowRight",
          "ShiftLeft",
          "ShiftRight",
          "KeyE",
          "KeyR",
          "KeyF",
          "KeyC",
          "KeyV",
          "KeyQ",
          "Space",
        ].includes(k)
      )
        return;
      e.preventDefault();
      if (e.repeat) return;
      if (k === "KeyE") callResident();
      else if (k === "KeyR") act("home");
      else if (k === "KeyF") frameFocus();
      else if (k === "KeyV") switchView();
      else if (k === "KeyC") togglePanel(panel.hidden);
      else {
        pressed.add(k);
        if (!k.startsWith("Shift")) {
          auto = false;
          follow = false;
        }
      }
    });
    window.addEventListener("keyup", (e) => pressed.delete(e.code));
    canvas.oncontextmenu = (e) => e.preventDefault();
    canvas.addEventListener("pointerdown", (e) => {
      if (!e.isPrimary || drag) return;
      const { rain } = read();
      const dismiss=!chat.hidden;
      if (dismiss) showChat(false);
      focusRoom();
      canvas.setPointerCapture(e.pointerId);
      drag = {
        id: e.pointerId,
        moved: false,
        slop: e.pointerType === "touch" ? 12 : 7,
        select: e.button === 0 && !e.shiftKey,
        x: e.clientX,
        y: e.clientY,
        pan: e.button === 2 || e.button === 1 || e.shiftKey,
      };
      if (rain) rain.begin(drag,e,dismiss);
    });
    canvas.onpointermove = (e) => {
      const { rain, active, env, ready } = read();
      if (!drag) {rain?.hover(e);return;}
      if (e.pointerId !== drag.id || drag.held) return;
      const dx = e.clientX - drag.x,
        dy = e.clientY - drag.y;
      // Share the same slop with object picking: a tap is never a drag.
      if (!drag.moved && Math.hypot(dx, dy) <= drag.slop) return;
      rain?.cancelPress();
      drag.moved = true;
      if ((dx || dy) && ready) {
        follow = false;
        auto = false;
        view.manual = true;
        if (drag.pan && view.mode !== 1) active.optics.truck(view, env.cam, dx, dy, zoom);
        else {
          yaw -= dx * 0.0055;
          tilt = clamp(tilt + dy * 0.004, -1.52, 1.52);
        }
      }
      drag.x = e.clientX;
      drag.y = e.clientY;
    };
    function releasePointer(e) {
      const { rain, active, env, ready } = read();
      if (drag?.id !== e.pointerId) return;
      rain?.cancelPress();
      const tap = drag;
      drag = null;
      if (rain && tap.rain && e.type==="pointerup") {
        // A held, cancelled, stale or dragged press must not fall through to
        // object-bar's legacy release handler and cause a second action.
        e.stopImmediatePropagation();
        if (!tap.moved && !tap.held && Math.hypot(e.clientX-tap.x,e.clientY-tap.y)<=tap.slop)
          rain.release(tap,e);
        return;
      }
      if (e.type !== "pointerup" || !ready || !sharedRoom || tap.moved || !tap.select ||
          Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > tap.slop) return;
      const box = canvas.getBoundingClientRect();
      const ray = new T.Raycaster();
      ray.setFromCamera({x: 2*(e.clientX-box.left)/box.width-1, y: 1-2*(e.clientY-box.top)/box.height}, env.cam);
      ray.near = env.cam.near;
      if (active.ai.pickVisitor?.(ray, active.rig.pickActors??active.rig.actors, env.hd0.all)) e.stopImmediatePropagation();
    }
    canvas.addEventListener("pointerup", releasePointer);
    canvas.addEventListener("pointercancel", releasePointer);
    canvas.addEventListener("lostpointercapture", releasePointer);
    canvas.addEventListener(
      "wheel",
      (e) => {
        const { rain, env, ready } = read();
        e.preventDefault();
        if (!ready) return;
        rain?.reset();
        view.manual = true;
        auto = follow = false;
        if (view.mode === 2)
          view.pos.addScaledVector(env.cam.getWorldDirection(V()), -e.deltaY * 0.0027);
        else if (view.mode === 1) view.fov = clamp(view.fov + e.deltaY * 0.067, 36, 105);
        else {
          const was=zoom;
          zoom=clamp(zoom * Math.exp(e.deltaY * 0.00133), 0.26, 6.8);
          if(view.stable && zoom<was)view.pan.multiplyScalar(zoom/was);
        }
        if (!panel.hidden) controls();
      },
      { passive: false },
    );
    $("#call").onclick = () => {
      callResident();
      focusRoom();
    };
    $("#camera").onclick = () => {
      frameFocus();
      focusRoom();
    };
    $("#settings").onclick = () => togglePanel(panel.hidden);
    $("#dismiss").onclick = () => togglePanel(false);
    $("#mark").onclick = async () => {
      const marker = $("#mark");
      marker.disabled = true;
      try {
        const { s, active, env, rate, config } = read();
        const pose = (w) => [w.x, w.z, w.yaw, w.phase, w.speed];
        const sample = {
          revision: active.seq,
          mode: s.mode,
          gesture: s.cue,
          you: pose(s.p),
          astra: pose(s.a),
          camera: [
            yaw,
            tilt,
            zoom,
            ...env.cam.position.toArray(),
            ...env.cam.quaternion.toArray(),
            env.cam.fov,
            env.cam.aspect,
          ],
          clock: [s.now, s.game, s.now - s.since, s.now - s.cued, rate],
          tuning: [config.speed, config.companion, config.distance, config.beat],
        };
        await api("mark", { confirm: true, sample });
        toast("已在本机标记 · 回 Chat 告诉我哪里不对", 4500);
      } catch {
        toast("这次没能标记。可以用「复制参数」。");
      } finally {
        marker.disabled = false;
      }
    };
    $("#copy").onclick = async () => {
      try {
        await navigator.clipboard.writeText(report());
        toast("已复制现场，切回 Chat 即可粘贴");
      } catch {
        toast("剪贴板不可用，可直接选择面板里的文字");
      }
    };
    for (let el of document.querySelectorAll("[data-cue]"))
      el.onclick = () => {
        const { s } = read();
        let g = el.dataset.cue;
        if (g !== "home" && s.mode !== "talk") {
          act("come");
          s.pending = g;
          toast("她过来站稳后再做这个动作");
        } else act(g);
      };
    $("#talk").onclick = () => showChat(true);
    $("#shut").onclick = () => showChat(false);
  }

  return {
    bind, act, controls, clearKeys, focusRoom, togglePanel, switchView, report, input, camera,
    view, resetCamera, updateTuning, cameraState: () => ({ zoom, yaw, tilt }),
  };
}
