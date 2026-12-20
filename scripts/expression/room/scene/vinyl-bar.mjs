import { Raycaster } from "three";
import { stereo } from "./stereo.mjs";
import { drawSleeve } from "./cover.mjs";
import { releases } from "./score.mjs";
import { primaryAction, vinylSnapshot, rememberDisc } from "./vinyl.mjs";
import { tripCommands } from "./places.mjs";
import { recordStack } from "./record-surface.mjs";

// Exact ray hit; never put a clickable rectangle over a sofa or through a wall.
export function pickDeck(cam, scene, x, y, width, height, front) {
  if (!cam || !scene?.deck || !scene.room || !width || !height) return "";
  const ray = new Raycaster();
  ray.setFromCamera({ x: (x / width) * 2 - 1, y: 1 - (y / height) * 2 }, cam);
  ray.near = cam.near;
  ray.far = 6;
  const hit = front !== undefined ? front : ray
    .intersectObjects([scene.room, scene.deck], true)
    .find((h) => h.object.isMesh && h.object.visible);
  if (!hit) return "";
  const p = hit.point;
  for (let item = hit.object; item; item = item.parent) {
    if (item.userData.album !== undefined) return "sleeve:" + item.userData.album;
    if (item.parent === scene.deck && ["left","right"].includes(item.name)) return "cabinet";
    if (item === scene.deck) return "turntable";
  }
  if (recordStack(hit)) return "records";
  if (p.x >= 0 && p.x <= 0.44 && p.y >= 0.08 && p.y < 0.77 && p.z >= -2.9 && p.z <= -1.1)
    return p.y > .44 && p.z > -1.8 && p.z < -1.32 ? "turntable" : "cabinet";
  return "";
}
const stamp = (v) => Math.floor(v / 60) + ":" + String(Math.floor(v % 60)).padStart(2, "0");
const symbols = {
  play: '<path d="M6 3.5 20 12 6 20.5Z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M8 5v14M16 5v14" stroke-width="4"/>',
  stop: '<rect x="5" y="5" width="14" height="14" rx="2.5" fill="currentColor" stroke="none"/>',
  power: '<path d="M12 3v8m-5-6a9 9 0 1 0 10 0"/>',
  speaker: '<path d="M4 9h4l5-5v16l-5-5H4zm13-1q4 4 0 8m3-11q6 7 0 14"/>',
};
const icon = (name) => '<svg viewBox="0 0 24 24" aria-hidden="true">' + symbols[name] + "</svg>";
const send = (cmd) => tripCommands.push("vinyl:" + cmd);
export function fireRecord(snapshot) {
  const action = primaryAction(snapshot);
  if (!action) return;
  if (action !== "pause") stereo.unlock();
  send(action);
}

export function installPlayer(panel, opts) {
  const section = document.createElement("section");
  section.id = "recordShelf";
  section.setAttribute("aria-label", "黑胶唱机");
  section.innerHTML =
    '<div class="jackets">' +
    releases
      .map(
        ({ title, artist }, i) =>
          '<button data-rec="select:' +
          i +
          '" title="' +
          artist +
          '"><canvas aria-hidden="true"></canvas><span>' +
          title +
          "</span></button>",
      )
      .join("") +
    "</div>" +
    '<div class="trackLine"><span class="side"></span><strong></strong><meter aria-label="输出电平" min="0" max=".16" value="0"></meter></div>' +
    '<div class="progress"><time></time><input type="range" value="0" min="0" max="1" step=".01" aria-label="唱片进度"><time></time></div>' +
    '<div class="transport"><button data-rec="primary"></button><button data-rec="stop" title="停止并回架" aria-label="停止">' +
    icon("stop") +
    '</button><button data-rec="flip"></button></div>' +
    '<div class="source"><input hidden type="file" accept="audio/*,.wav,.mp3,.flac,.m4a,.ogg,.opus"><button data-rec="file">选本机音乐</button><button data-rec="remove">移除</button><span>仅在本页解码，不上传</span></div>' +
    '<div class="volumeLine">' +
    icon("speaker") +
    '<input type="range" value="32" min="0" max="100" aria-label="音量"><output></output><button title="音箱电源" aria-label="音箱电源" data-rec="power">' +
    icon("power") +
    "</button></div>" +
    '<div class="mechanics"><button data-rec="cabinet"></button><button data-rec="lid"></button><button data-rec="handle"></button><button data-rec="return">收回柜中</button></div>' +
    '<div class="discHint" role="status"></div>';
  panel.append(section);
  const $ = (q) => section.querySelector(q);
  const covers = Array.from(section.querySelectorAll(".jackets button"));
  covers.forEach((b, i) => drawSleeve(b.querySelector("canvas"), i));
  const set = (el, str) => {
    if (el.textContent !== str) el.textContent = str;
  };
  const btn = (cmd) => $('[data-rec="' + cmd + '"]');
  const seek = $(".progress input"),
    volume = $(".volumeLine input"),
    file = $('[type="file"]');
  let current,
    last,
    dragging = false,
    changing = false,
    fileSlot = -1,
    message = "",
    previous = "";
  function select(id) {
    if (last?.controls.includes("select")) send("select:" + id);
  }
  section.addEventListener(
    "click",
    (e) => {
      const b = e.target.closest("button"),
        cmd = b?.dataset.rec;
      if (!cmd || !last || b.disabled) return;
      message = "";
      if (cmd === "file") {
        fileSlot = last.id;
        file.value = "";
        file.click();
        return;
      }
      if (cmd === "remove") {
        stereo.bind(last.id, null);
        send("bind");
        return;
      }
      if (cmd === "primary") {
        fireRecord(last);
      } else if (cmd === "handle")
        send({ shelf: "take", sleeve: "place", deck: "unload" }[last.where]);
      else send(cmd);
    },
    opts,
  );
  file.addEventListener(
    "change",
    () => {
      const f = file.files?.[0];
      if (!f || last?.id !== fileSlot || !last.controls.includes("bind")) return;
      if (stereo.bind(fileSlot, f)) {
        message = "";
        send("bind");
      } else message = "请选择非空且不超过 32 MB 的音频";
      file.value = "";
    },
    opts,
  );
  seek.addEventListener(
    "input",
    () => {
      dragging = true;
      set($("time"), stamp(+seek.value));
    },
    opts,
  );
  seek.addEventListener(
    "change",
    () => {
      dragging = false;
      send("seek:" + seek.value);
    },
    opts,
  );
  volume.addEventListener(
    "input",
    () => {
      changing = true;
      send("volume:" + +volume.value / 100);
      set($("output"), volume.value + "%");
    },
    opts,
  );
  volume.addEventListener(
    "change",
    () => {
      changing = false;
    },
    opts,
  );
  section.addEventListener(
    "pointercancel",
    () => {
      changing = dragging = false;
    },
    opts,
  );
  window.addEventListener(
    "pagehide",
    () => {
      if (current) {
        if (current.phase === "playing" || current.request) {
          if (current.phase === "playing") current.seconds = stereo.pause();
          else stereo.pause();
          current.request = false;
          current.phase = "paused";
        }
        rememberDisc(current);
      }
    },
    opts,
  );
  function update(s, visible) {
    current = s.vinyl;
    if (!visible || !current) return;
    const r = (last = vinylSnapshot(s));
    const { selected, side, phase, seconds, length, where, track, controls, notice, motion } = r;
    const ok = (cmd) => controls.includes(cmd);
    const meter = $("meter");
    meter.value = stereo.level();
    if (!dragging) {
      seek.max = length || 1;
      seek.value = seconds;
      set($("time"), stamp(seconds));
    }
    if (!changing) {
      volume.value = Math.round(r.volume * 100);
      set($("output"), volume.value + "%");
    }
    seek.disabled = !ok("seek");
    const tag = [
      r.id,
      phase,
      track,
      motion,
      r.raised,
      r.open,
      r.power,
      controls.join(),
      phase === "paused" && seconds > 0,
      length,
      notice,
      message,
    ].join("|");
    if (previous === tag) return;
    previous = tag;
    covers.forEach((b, i) => {
      b.setAttribute("aria-pressed", String(i === selected));
      b.disabled = !ok("select") && i !== selected;
    });
    set($(".side"), (side ? "B" : "A") + " 面");
    set($(".trackLine strong"), track || "还没有绑定音乐");
    set($("time:last-child"), length ? stamp(length) : "–:––");
    const main = btn("primary");
    const label = ok("pause")
      ? "暂停"
      : phase === "paused" && seconds > 0
        ? "继续播放"
        : phase === "ended"
          ? "再听一次"
          : where === "deck"
            ? "播放"
            : "放盘播放";
    main.innerHTML = icon(ok("pause") ? "pause" : "play") + label;
    main.disabled = !ok("pause") && !ok("play") && !ok("listen");
    btn("stop").disabled = !ok("pause") && phase !== "paused" && phase !== "error";
    btn("flip").disabled = !ok("flip");
    set(btn("flip"), "翻至 " + (side ? "A" : "B") + " 面");
    btn("power").setAttribute("aria-pressed", String(r.power));
    $(".source").hidden = selected !== 2;
    btn("file").disabled = !ok("bind");
    set(btn("file"), track ? "换一首" : "选本机音乐");
    btn("remove").hidden = !track;
    btn("remove").disabled = !ok("bind");
    btn("lid").disabled = !ok("lid");
    set(btn("lid"), r.raised ? "合上盖" : "掀开盖");
    set(btn("cabinet"), r.open ? "关柜门" : "开柜门");
    btn("handle").disabled = !ok({ shelf: "take", sleeve: "place", deck: "unload" }[where]);
    set(btn("handle"), { shelf: "取封套", sleeve: "放上盘", deck: "装回套" }[where]);
    btn("return").disabled = !ok("return");
    const moving = {
      take: "从唱片架取出封套",
      place: "正在放上转盘",
      flip: "正在翻面",
      unload: "将唱片装回封套",
      return: "正在收回原来的格位",
    };
    const info = {
      loading: "正在准备声音",
      lowering: "正在落针",
      playing:
        selected === 0
          ? stereo.snapshot().instrument === "grand"
            ? "Modern Piano · 三角钢琴独奏"
            : "Modern Piano · 合成钢琴"
          : "播放中 · 关掉面板也能继续听",
      paused: "已抬针 · 可以续播或翻面",
      ended: "这一面播完了 · 唱臂已回架",
    };
    const hint =
      message ||
      notice ||
      moving[motion] ||
      (!r.power ? "音箱已关，点电源打开" : info[phase]) ||
      (!track
        ? "这张是空白唱片，A、B 面可以分别选曲"
        : where === "shelf"
          ? "选一张唱片，或点「看近些」看唱机"
          : where === "deck"
            ? "唱片已在转盘上"
            : "唱片还在封套里");
    set($(".discHint"), hint);
  }
  return {
    section,
    select,
    update,
    dispose: () => {
      if (current) rememberDisc(current);
      stereo.dispose();
    },
  };
}
