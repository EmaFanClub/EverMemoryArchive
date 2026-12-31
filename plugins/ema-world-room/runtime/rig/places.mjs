import { bedSeat } from "./bed-seat.mjs";
import { deskGaming } from "../scene/desk.mjs";
import { seatZ } from "../scene/sofa-layout.mjs";
import * as T from "three";
import {
  ease,
  turn,
  X,
  rot,
  bank,
  pair,
  arm,
  around,
  V,
  blend,
  PI,
  mix,
  pulse,
  yaw,
  leg,
  lapLevel,
  half,
  clamp,
  pitch,
  norm,
  Y,
} from "./math.mjs";

export function createPlaces({ stage, sitStyle, reachLength, thighLength, shinLength }) {
  // Relax the shoulders and put weight over one planted foot instead of
  // leaving the idle pose midway through the walking swing.
  function settleStanding(f, w, j, b, run, t, s) {
    const k = (1 - run) * (s.hug ? 1 - ease(0, 0.31, s.hug.clock) : 1);
    const gap = Math.hypot(s.p.x - s.a.x, s.p.z - s.a.z);
    const pass = s.places && s.places.active >= 0 ? 1 - ease(0.31, 0.52, gap) : 0;
    if (k <= 0.0001 && !pass) return f;
    const side = j ? 1 : -1,
      breath = Math.sin(t * 1.64 + j * 1.9),
      shift = Math.sin(t * 0.53 + j * 1.5);
    f.hip.addScaledVector(turn(X, b), side * (0.013 + 0.0028 * shift) * k);
    f.hip.y += 0.005 * k;
    f.q.multiply(rot(0.016 * k, side * 0.055 * k, side * 0.043 * k));
    f.spine.multiply(rot(0.008 * k, -side * 0.086 * k, -side * 0.038 * k));
    f.head.multiply(bank(k * side * (0.026 + 0.012 * shift)));
    f.arms = pair((sign, i) => {
      const near = sign === side;
      const hand = arm(
        b,
        sign,
        around(
          f.hip,
          b,
          sign * (near ? 0.112 : 0.107),
          near ? -0.038 : -0.028,
          (near ? 0.039 : 0.078) + 0.0028 * breath,
        ),
        -sign * 0.11,
        -0.94,
        near ? 0.16 : 0.28,
        V(sign * 0.35, -0.23, -1),
        V(sign, 0.08, -0.08),
        near ? 0.48 : 0.58,
      );
      const idle = blend(f.arms[i], hand, k);
      if (!pass) return idle;
      const close = arm(
        b,
        sign,
        around(f.hip, b, sign * 0.062, 0.012, 0.067),
        -sign * 0.5,
        -0.93,
        0.06,
        V(sign * 0.61, -0.11, -1),
        V(sign, 0.1, 0),
        0.52,
      );
      return blend(idle, close, pass);
    });
    return f;
  }
  function seatRotation(role, j) {
    const open = j ? -1.46 : -PI;
    return role.site === "desk" ? mix(open, j ? 0 : -0.52, ease(0.48, 0.994, role.down)) : open;
  }
  // Fold the knees as a pair. The heels follow the knees instead of spreading.
  // The ankles hang below the seat: these avatars cannot reach the floor from HD0.
  const seatedKneeHalf = 0.02657;
  function restingLegs(hip, b, j, desk, t, engaged = 0) {
    const F = sitStyle,
      cycle = t * ((2 * PI) / F.sitLengthS) + (j ? 1.47 : 0.19);
    const pulseTime = (t + j * 4.6) % (3.2 * F.sitLengthS);
    const wave =
      Math.sin(cycle) * (0.19 + 0.81 * pulse(0.4, 1.4, 2.8, 4.1, pulseTime)) * (1 - 0.8 * engaged);
    // Distances are from the paired centre, fitted to Snow's skinned knees
    // and sock edges. An ankle has its own clearance for inward-pointing toes.
    const ankleHalf = 0.0378;
    return pair((sign, i) => {
      const side = (j ? 1 : -1) * (desk ? 0.006 : 0.012);
      const kneeX = side + sign * seatedKneeHalf;
      const dx = kneeX - 0.038188 * sign,
        dy = 0.026725 - F.thighDrop * reachLength;
      const dz = Math.sqrt(thighLength ** 2 - dx * dx - dy * dy);
      const knee = V(dx, dy, dz);
      const x = side * 1.55 + sign * ankleHalf;
      const z =
        F.ankleDepth * reachLength +
        (i ? 0.008 : -0.009) * (j ? 1 : -1) +
        wave * F.settledFootRange * reachLength * (i ? 0.31 : 0.43);
      const shin = Math.sqrt(shinLength ** 2 - (x - kneeX) ** 2 - (z - dz) ** 2);
      const ankle = around(hip, b, x, -F.thighDrop * reachLength - shin, z);
      const toe = b.clone().multiply(yaw(-sign * 0.132 + side * 0.75));
      const legGoal = leg(toe, sign, ankle, 0.26 + 0.08 * i - 0.06 * wave);
      legGoal.pole = turn(knee.normalize(), b);
      return legGoal;
    });
  }
  // Rest the palms on the same support used by the dress. The offsets include
  // 33 mm from wrist to IK target and were fitted to Snow's skinned hand mesh.
  function lapHand(hip, b, sign, j, upper) {
    const across = sign * (upper ? 0.0013 : 0.0128) + (j ? 0.004 : -0.004);
    const level = lapLevel + (upper ? 0.02038 : 0.00936) + (j ? 0.0007 : 0);
    const palm = around(hip, b, across, level, upper ? 0.142 : 0.14);
    return arm(
      b,
      sign,
      palm,
      -sign * 0.92,
      upper ? -0.128 : -0.034,
      upper ? 0.447 : 0.372,
      V(sign * 1.14, -0.14, -0.09),
      V(0, 1, upper ? 0.192 : 0.227),
      upper ? -0.115 : 0.093,
    );
  }
  function seatPose(base, s, j, t) {
    const f = s.places,
      r = f.roles[j],
      u = r.down;
    if (!u || !r.site) return base;
    if (r.site === "bed") return bedSeat(base, j ? s.a : s.p, u, t, j);
    const w = j ? s.a : s.p,
      mate = j ? s.p : s.a,
      desk = r.site === "desk",
      slot = desk ? j : (r.slot ?? j),
      sofaSide = slot ? 1 : -1;
    const clock = t * 1.57 + j * 2.23,
      air = Math.sin(clock),
      fidget = Math.sin(clock * 0.61);
    const face = desk ? seatRotation(r, j) : -half;
    const b = yaw(face),
      initial = yaw(desk ? (j ? -1.46 : -PI) : -half);
    const pivot = V(j ? 4.12 : 4.763, 0, -1.15);
    // Seat surfaces measured in HD0: 465 mm on the throw, 425 on the
    // adjacent cushion, 489 on the chair. Hips sit about 62 mm above them.
    const floor = desk ? 0 : 0.014,
      high = desk ? 0.552 : slot ? 0.487 : 0.527;
    const gate = desk
      ? j
        ? (r.phase === "out" && r.exitGate ? V(r.exitGate[0], 0, -r.exitGate[1]) : V(3.54, 0, -1.19))
        : V(4.763, 0, -1.932)
      : V(1.927, floor, -seatZ[slot]);
    const land = desk
      ? around(pivot, b, 0, high, 0.203)
      : V(slot ? 2.303 : 2.309, high, r.seat === "sofa" && r.phase === "idle" ? -w.z : gate.z);
    const entry = desk ? (j ? 0.151 : 0.326) : 0.144;
    const stepBack = ease(0, 0.305, u),
      push = ease(0.292, 0.559, u),
      scoot = ease(0.51, 0.75, u);
    const plant = pulse(0.122, 0.28, 0.44, 0.592, u),
      release = ease(0.49, 0.791, u);
    const clipTime = (u - 0.171) * (desk ? 2.52 : 1.88);
    const unload = sitStyle.pelvisDipS,
      crest = sitStyle.pelvisTopS;
    const sink = pulse(-0.018, unload, unload + 0.023, crest, clipTime);
    const lift = pulse(unload, crest, crest + 0.028, crest + 0.274, clipTime);
    const hip = around(
      gate,
      initial,
      sofaSide * 0.009 * Math.sin(PI * stepBack),
      0.49,
      -entry * stepBack,
    );
    hip.lerp(land, 0.82 * push + 0.18 * scoot);
    hip.y =
      mix(0.492 + floor - 0.005 * Math.sin(stepBack * 2 * PI), high, push) -
      sink * 0.043 +
      lift * (desk ? 0.062 : 0.043) -
      0.006 * pulse(0.474, 0.557, 0.573, 0.668, u) +
      0.001 * air;
    hip.addScaledVector(turn(X, b), sofaSide * 0.006 * release);
    const eye = clamp(
      Math.atan2(
        Math.sin(Math.atan2(mate.x - w.x, w.z - mate.z) - face),
        Math.cos(Math.atan2(mate.x - w.x, w.z - mate.z) - face),
      ),
      -1.08,
      1.08,
    );
    const listening = f.attend === 2 ? pulse(0, 0.4, 5.1, 5.75, t - f.calledAt) : 0;
    const noticing = f.attend === 1 && r.seat ? 0.3 : 0;
    const engaged = (j ? 1 : 0.44) * Math.max(listening, noticing);
    const swivel = desk ? (j ? 0.036 : -0.17) : sofaSide * 0.19;
    const look = mix(swivel + fidget * (desk ? 0.046 : 0.106), eye, engaged) * release;
    const forward =
      mix(0.035, desk ? (j ? mix(0.255, 0.026, listening) : 0.128) : j ? 0.026 : 0.054, release) +
      0.34 * plant +
      0.012 * air +
      0.067 * listening;
    const spine = b
      .clone()
      .multiply(
        rot(
          forward,
          0.38 * look,
          (desk ? 0.008 : sofaSide * (j ? 0.063 : 0.025)) * release + 0.007 * fidget,
        ),
      );
    const head = b
      .clone()
      .multiply(
        rot(
          (desk ? -0.142 : 0.045) * release + 0.012 * air + 0.15 * plant + 0.038 * listening,
          look,
          sofaSide * 0.03 + 0.017 * fidget,
        ),
      );
    if (j && s.cue === "nod") head.multiply(pitch(pulse(0, 0.22, 0.36, 0.81, t - s.cued) * 0.15));
    const hanging = restingLegs(hip, b, j, desk, t, engaged);
    const legs = pair((sign, i) => {
      const n = j ? 1 - i : i;
      const h = ease(0.002 + 0.123 * n, 0.155 + 0.136 * n, u);
      const ankle = around(
        gate,
        initial,
        sign * 0.043,
        0.057 + 0.024 * Math.sin(h * PI),
        mix(sign * 0.012, -entry + 0.014 + 0.012 * sign, h),
      );
      const fixed = leg(initial, sign, ankle, 0.07 * Math.sin(h * PI));
      const folding = ease(0.3 + 0.02 * n, 0.559 + 0.02 * n, u);
      const foot = blend(fixed, hanging[i], folding);
      // Keep a few mm between the socks while stepping on/off the swivel chair.
      if (desk)
        foot.p.addScaledVector(turn(X, b), sign * 0.0038 * pulse(0.21, 0.324, 0.625, 0.744, u));
      foot.p.y +=
        0.014 *
        pulse(unload, sitStyle.peakFeetS, sitStyle.peakFeetS + 0.03, crest + 0.27, clipTime);
      return foot;
    });
    const arms = pair((sign, i) => {
      const rim = around(land, b, sign * (desk ? 0.128 : 0.163), -0.046, 0.079);
      rim.y = high - (desk ? 0.048 : 0.014);
      const reach = around(hip, b, sign * 0.125, -0.028, -0.074);
      const brace = arm(
        b,
        sign,
        norm(reach, rim, ease(0.16, 0.337, u)),
        sign * (desk ? -0.13 : 0.15),
        desk ? -0.56 : -0.78,
        0.79,
        V(sign * 0.79, -0.13, -0.81),
        Y,
        0.26,
      );
      let hand;
      const upper = j ? i === 0 : i === 1;
      if (!desk || (!s.daily && !deskGaming(s, j) && !s.activities?.actors[j]?.playOnArrival)) {
        // A mirror pair; one hand lands flat, then the other comes to rest
        // across its back. Breathing belongs in the shoulders, not the contacts.
        hand = lapHand(hip, b, sign, j, upper);
      } else if (j) {
        const key = Math.sin(t * 8.5 + i) * 0.008;
        const typing = arm(
          b,
          sign,
          around(
            hip,
            b,
            sign * (i ? 0.095 : 0.082) + 0.015 * fidget,
            0.212 + key * 0.65,
            0.271 + key,
          ),
          -0.13 * sign,
          -0.25,
          1,
          V(sign * 0.66, -0.95, -0.4),
          Y,
          0.59,
        );
        // Withdraw from the keys before lowering the hands. Reverse the path
        // on return, so the arms do not take a shortcut through the desktop.
        hand = typing;
        if (listening > 0) {
          const clear = ease(0, 0.51, listening);
          const land = ease(upper ? 0.55 : 0.34, upper ? 1 : 0.83, listening);
          const lifted = { ...typing, p: around(hip, b, sign * 0.074, 0.188, 0.108) };
          hand = blend(blend(typing, lifted, clear), lapHand(hip, b, sign, j, upper), land);
          hand.p.y += (upper ? 0.043 : 0.026) * Math.sin(PI * land);
        }
      } else {
        hand = arm(
          b,
          sign,
          around(hip, b, sign * 0.056, 0.122 + 0.003 * air, 0.186),
          -sign * 0.47,
          0.18,
          0.78,
          V(sign * 0.76, -0.81, -0.57),
          V(sign, 0.34, 0),
          0.87,
        );
      }
      const delay = desk ? 0.034 * i : upper ? 0.092 : 0;
      const fold = ease(0.487 + delay, desk ? 0.941 : 0.807 + delay, u);
      const result = blend(
        blend(base.arms[i], brace, ease(0.046 + 0.05 * i, 0.251, u)),
        hand,
        fold,
      );
      if (!desk && fold > 0 && fold < 1) {
        // Clear the skirt before crossing the lap; reverse the same arc on exit.
        const arc = Math.sin(PI * fold);
        result.p.y += (upper ? 0.086 : 0.066) * arc;
        result.p.addScaledVector(turn(X, b), sign * 0.042 * arc * (1 - fold));
      }
      return result;
    });
    const pose = {
      lapRest: desk && j ? listening : 0,
      hip,
      q: b,
      spine,
      head,
      arms,
      feet: legs,
      dress: b,
      tail: b.clone().multiply(pitch(0.065)),
      motion: air * 0.12,
      smile: 0.16 + 0.19 * listening,
      eye: -0.3 * look,
      low: desk ? 0.01 : 0.096,
    };
    return blend(base, pose, ease(0, 0.089, u));
  }
  let chairCopy,
    controller,
    artScreen,
    artTex,
    artCanvas,
    nextPaint = 0;
  function createPad() {
    const g = new T.Group();
    g.name = "Snow.controller";
    function brick(size, pos, ink) {
      const m = new T.Mesh(new T.BoxGeometry(...size), new T.MeshBasicMaterial({ color: ink }));
      m.position.set(...pos);
      g.add(m);
    }
    brick([0.124, 0.023, 0.062], [0, 0, 0], 0x30405a);
    for (let sign of [-1, 1]) {
      brick([0.036, 0.031, 0.062], [0.046 * sign, -0.007, -0.017], 0x1e304a);
      brick([0.016, 0.006, 0.016], [0.036 * sign, 0.014, 0], sign > 0 ? 0x81ebdb : 0xe7bb68);
    }
    stage.add(g);
    return g;
  }
  function updateStation(s, me, self) {
    const f = s.places;
    if (typeof document !== "undefined")
      globalThis[Symbol.for("HD0.seats.view")] = f
        ? {
            t: s.now,
            age: f.age,
            follow: f.focus,
            j: f.active,
            ageOfFocus: s.now - (f.lookAt || 0),
            at: [s.p, s.a].map((v, j) => ({
              x: v.x,
              z: v.z,
              seat: f.roles[j].seat,
              site: f.roles[j].site,
              h: f.roles[j].down,
              reading: !!s.activities?.actors[j]?.book,
              face: v.yaw,
            })),
            split: f.roles[0].seat !== f.roles[1].seat,
          }
        : null;
    if (!f) {
      if (chairCopy) chairCopy.visible = false;
      if (artScreen) artScreen.visible = false;
      if (controller) controller.visible = false;
      return;
    }
    const p = f.roles[0];
    // Use the already fitted, material-matched HD0 chair. Do not copy its textures
    // or attach the clone to the source chair's swivelling group.
    if (!chairCopy && stage.parent && f.chair > 0) {
      const source = stage.parent.children.find(
        (g) => g.isGroup && g.children.some((m) => m.userData.fixture === "Chair"),
      );
      if (source) {
        chairCopy = source.clone(true);
        chairCopy.name = "Snow.secondChair";
        stage.add(chairCopy);
      }
    }
    if (chairCopy) {
      chairCopy.visible = f.chair > 0;
      chairCopy.position.set(4.763, 0, -1.15 + 0.151 * (1 - f.chair));
      chairCopy.scale.setScalar(Math.max(0.001, ease(0, 1, f.chair)));
      chairCopy.rotation.y = seatRotation(p, 0);
    }
    const held =
      s.daily?.id !== "web" &&
      p.site === "desk" &&
      p.down > 0.72 &&
      (deskGaming(s, 0) || s.activities?.actors[0]?.playOnArrival);
    if (held && !controller) controller = createPad();
    if (controller) {
      controller.visible = held;
      if (held) {
        const b = yaw(seatRotation(p, 0));
        controller.position.copy(norm(me.arms[0].p, me.arms[1].p, 0.5));
        controller.quaternion.copy(b.multiply(pitch(0.33)));
        controller.scale.setScalar(ease(0.72, 0.89, p.down));
      }
    }
    if (typeof document !== "undefined") paintAtlas(s);
  }

  // The in-world screen and the optional close-up share one canvas, one game clock.
  function paintAtlas(s) {
    const c = document.querySelector("#tripCanvas"),
      a = s.atlas,
      f = s.places;
    if (s.daily?.id === "web" || !c || !a || !f.roles.some((_, j) => deskGaming(s, j))) {
      if (artScreen) artScreen.visible = false;
      return;
    }
    if (artCanvas !== c) {
      artCanvas = c;
      artTex?.dispose();
      artTex = new T.CanvasTexture(c);
      artTex.colorSpace = T.SRGBColorSpace;
      artTex.generateMipmaps = false;
      artTex.minFilter = T.LinearFilter;
      if (!artScreen) {
        artScreen = new T.Mesh(
          new T.PlaneGeometry(0.598, 0.326),
          new T.MeshBasicMaterial({ map: artTex, toneMapped: false }),
        );
        artScreen.position.set(4.099, 1.009, -0.268);
        artScreen.rotation.y = PI;
        artScreen.name = "HD0.atlas";
        stage.add(artScreen);
      } else artScreen.material.map = artTex;
      nextPaint = 0;
    }
    artScreen.visible = true;
    if (s.now < nextPaint && nextPaint - s.now < 0.1) return;
    nextPaint = s.now + 0.048;
    const ctx = c.getContext("2d"),
      i = a.index,
      t = a.elapsed,
      score = a.tokens[i],
      lights = a.lamps;
    const sky = [
      ["#223464", "#cb8baf", "#375987", "#152444"],
      ["#09223d", "#49888a", "#286260", "#0d283a"],
      ["#343967", "#d799ae", "#718fc0", "#2b426b"],
    ][i];
    function oval(x, y, r, ry, color) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.ellipse(x, y, r, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    function triangle(x, y, w, h, color) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(x, y - h);
      ctx.lineTo(x - w, y);
      ctx.lineTo(x + w, y);
      ctx.fill();
    }
    function bar(x, y, w, h, color) {
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w, h);
    }
    function glow(x, y, r, color) {
      const g = ctx.createRadialGradient(x, y, 1, x, y, r);
      g.addColorStop(0, color);
      g.addColorStop(1, color.slice(0, 7) + "00");
      bar(x - r, y - r, r * 2, r * 2, g);
    }
    const g = ctx.createLinearGradient(0, 0, 0, 440);
    sky.forEach((k, n) => g.addColorStop([0, 0.26, 0.34, 1][n], k));
    bar(0, 0, 800, 440, g);
    glow(558, 62, 80, "#ffebbb78");
    oval(558, 62, 24, 24, "#fff3cb");
    for (let n = 0; n < 67; n++)
      oval((n * 421) % 801, (n * 217) % 89, 1 + 0.67 * Math.sin(n + t), 1, "#fffbd9a0");
    for (let z = 0; z < 2; z++)
      for (let n = -1; n < 17; n++) {
        const x = n * 63 + 22 * z,
          y = 132 + z * 9,
          h = 38 + 23 * Math.sin(1.7 * n + z * 3) + 15 * z;
        triangle(x, y, 90, h, z ? sky[3] : sky[2]);
        if (i === 2 && h > 44) triangle(x, y - 0.74 * h, 23, 0.26 * h, "#e4e4fe");
      }
    if (i === 0) {
      for (let n = 0; n < 26; n++) {
        const x = n * 33,
          y = 127 - 15 * Math.sin(n * 17);
        bar(x, y, 27, 145 - y, "#23325b");
        triangle(x + 14, y, 17, 9, "#303c64");
        for (let j = 0; j < 3; j++) bar(x + j * 8 + 4, y + 3, 3, 4, "#ffd394");
      }
      bar(166, 78, 17, 67, "#fff1d4");
      bar(166, 95, 17, 13, "#d96157");
      bar(163, 78, 23, 6, "#222e52");
      bar(167, 65, 15, 13, "#ffdf8c");
      triangle(174, 65, 15, 12, "#b84f56");
      glow(174, 70, 39, "#ffd981cc");
      for (let n = 0; n < 142; n++) {
        const y = 152 + (289 * (n % 53)) / 53,
          x = ((n * 83) % 801) + Math.sin(n + t) * 8;
        bar(x, y, 6 + (n % 33), 2, Math.abs(x - 550) < y * 0.18 ? "#ffd19b88" : "#9eebff29");
      }
    } else {
      for (let n = 0; n < 52; n++) {
        const x = (n * 23) % 800,
          y = 114 + ((n * 19) % 43),
          h = 26 + 10 * Math.cos(n * 7);
        for (let j = 0; j < 3; j++)
          triangle(x, y - j * 12, 17 - j * 3, h, i === 1 ? "#123e43" : "#baccf7");
      }
      if (i === 2) {
        for (let n = 0; n < 4; n++) {
          const x = ((t * 33 + n * 98) % 1250) - 415;
          bar(x, 106, 94, 31, "#923958");
          bar(x, 104, 94, 4, "#f0edff");
          for (let j = 0; j < 6; j++) bar(x + 6 + j * 14, 113, 10, 12, "#ffdf94");
        }
      }
      for (let n = 0; n < 70; n++) {
        const x = (n * 731 + 11 * Math.cos(n + t)) % 805,
          y = i === 2 ? (73 * n + t * 39) % 445 : 160 + ((n * 129) % 291) + Math.sin(n + t) * 7;
        if (i === 1) glow(x, y, 9, "#defd8399");
        oval(x, y, 1.8, 1.8, i === 1 ? "#e0ffad" : "#effdffb5");
      }
    }
    ctx.setLineDash([3, 10]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#c7e8f278";
    ctx.beginPath();
    lights.forEach(([x, y], n) =>
      n ? ctx.lineTo(x * 800, y * 440) : ctx.moveTo(x * 800, y * 440),
    );
    ctx.stroke();
    ctx.setLineDash([]);
    lights.forEach(([u, v], n) => {
      const x = u * 800,
        y = v * 440,
        on = score & (1 << n);
      const light = on ? "#ffdb78" : "#addaf6";
      oval(x, y, 16, 5, on ? "#fee7a375" : "#0916318f");
      bar(x - 2, y - 21, 4, 20, "#202640");
      bar(x - 8, y - 32, 16, 15, "#152344");
      bar(x - 6, y - 30, 12, 11, on ? "#fffab4" : "#6996b7");
      triangle(x, y - 31, 12, 8, light);
      glow(x, y - 25, (on ? 54 : 17) + 3 * Math.cos(t * 3 + n), on ? "#ffca61aa" : "#86d4ff66");
    });
    for (const j of [1, 0]) {
      if (!deskGaming(s, j)) continue;
      const p = a.dots[j],
        x = p.x * 800,
        y = p.y * 440,
        h = y - 31 + 1.8 * Math.sin(t * 4 + 3 * j);
      const cloth = j ? "#52f3dd" : "#ffc569";
      oval(x, y, 24, 7, "#0a183680");
      if (i === 0) {
        oval(x, y, 25, 10, cloth);
        oval(x, y - 3, 21, 8, "#263d5d");
        bar(x - 33, y + 4, 12, 2, "#e6f6ff88");
        bar(x + 19, y + 7, 16, 2, "#e6f6ff88");
      }
      oval(x, y - 10, 11, 12, cloth);
      oval(x, h, 17, 16, "#d0d8ff");
      oval(x, h + 3, 13, 11, "#fff5e7");
      oval(x - 5, h + 3, 2, 3, "#323c62");
      oval(x + 5, h + 3, 2, 3, "#323c62");
      if (!j) {
        oval(x, h - 9, 24, 5, "#17254b");
        triangle(x, h - 10, 15, 18, "#142a58");
        bar(x - 12, h - 14, 24, 4, cloth);
      } else {
        oval(x - 11, h - 11, 6, 4, cloth);
        oval(x - 7, h - 16, 4, 6, cloth);
      }
    }
    ctx.fillStyle = "#fff5df";
    ctx.font = 'bold 21px "Microsoft YaHei UI",sans-serif';
    ctx.fillText(a.names[i], 24, 36);
    const n = lights.filter((_, b) => score & (1 << b)).length;
    ctx.textAlign = "right";
    ctx.fillText(n === 5 ? "灯都亮了！" : "点灯  " + n + " / 5", 775, 36);
    ctx.textAlign = "left";
    artTex.needsUpdate = true;
  }

  function getController() {
    return controller;
  }
  return {
    lapHand,
    getController,
    settleStanding,
    seatPose,
    seatRotation,
    restingLegs,
    updateStation,
    seatedKneeHalf,
  };
}
