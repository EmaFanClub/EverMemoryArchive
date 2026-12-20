import { washstand } from "./groom-plan.mjs";
import { nightSnapshot, nightSummary } from "./night-model.mjs";
import { actors } from "./activity-model.mjs";
import { canOpenVolume, library } from "./library.mjs";
import { borrow } from "./loan.mjs";
import { stopRoute } from "./transitions.mjs";
import { sharedSnapshot } from "./shared-model.mjs";
import { bedHug, releaseBed, tickEmbrace } from "./touch.mjs";
import { performCore } from "./entry.mjs";
import { stopLocalTab, stopWater, hasLocalTab } from "./activity-bar.mjs";
import { worldKeys, PLACE_ACTIONS, worldNames, retireJourney, legReady } from "./places.mjs";
import { hdZone, deckAt } from "./floor.mjs";
import { loc } from "./coordinates.mjs";
import { statusReading } from "./reading.mjs";
import { toggleRemote, tickRemote } from "./remote.mjs";

// Shared activities are intents, not teleport or render commands. Safe for a
// headless planner: the only shared state is plain values, never a tab or account.
const dayBook = {
  read: {
    title: "读书",
    place: "沙发",
    detail: "坐在一起 · 可以随时离开",
    go: "read",
    done: "closeRead",
    track: "paper",
    intro: 0.65,
    out: 0.31,
  },
  tv: {
    title: "看电视",
    place: "沙发",
    detail: "B 站 · 投到电视",
    go: "togetherSofa",
    done: "bothUp",
    track: "remote",
    intro: 1.06,
    out: 0.84,
    screen: "tv",
    seat: "sofa",
  },
  game: {
    title: "玩游戏",
    place: "电脑前",
    detail: "双人逛世界、点灯",
    go: "togetherDesk",
    done: "bothUp",
    track: "pad",
    intro: 0.92,
    out: 0.59,
    seat: "desk",
  },
  web: {
    title: "上网",
    place: "电脑前",
    detail: "B 站 · 一起浏览",
    go: "togetherDesk",
    done: "bothUp",
    track: "mouse",
    intro: 1.1,
    out: 0.69,
    screen: "desk",
    seat: "desk",
  },
  wash: {
    title: "洗澡",
    place: "淋浴间",
    detail: "裹白浴巾、洗头、互相搓背",
    go: "togetherShower",
    done: "togetherBath",
    track: "rinse",
    intro: 2.12,
    out: 2.15,
    private: true,
  },
  sleep: {
    title: "睡觉",
    place: "床上",
    detail: "躺下，盖好被子",
    go: "togetherBed",
    done: "",
    track: "rest",
    intro: 3.75,
    out: 3.42,
    private: true,
  },
};
export function activityCatalog() {
  return Object.entries(dayBook).map(([id, v]) => ({
    id,
    ...v,
    participants: ["you", "astra"],
    requiresUserTab: !!v.screen,
  }));
}
export function activitySnapshot(s) {
  const a = s.daily;
  const shared = sharedSnapshot(s);
  if (s.night) {
    const night = nightSnapshot(s);
    const primary =
      s.night.slots.find((v) => v?.groom && v.phase !== "waiting") ??
      s.night.slots.find((v) => v?.phase === "doing") ??
      s.night.slots.find(Boolean);
    const spec = primary.groom ? washstand : dayBook[primary.id];
    return {
      id: primary.id,
      place: spec.place,
      phase: primary.phase,
      action: spec.track,
      elapsed: Math.floor(primary.time),
      night,
      participants: night.people.flatMap((p, j) =>
        p?.id === primary.id && !["waiting", "water", "out"].includes(p.phase)
          ? [j ? "astra" : "you"]
          : [],
      ),
      projecting: false,
    };
  }
  if (!a)
    return shared
      ? {
          ...shared,
          participants: shared.members.map((j) => (j ? "astra" : "you")),
          progress: shared.spread ?? shared.world ?? null,
          projecting: false,
        }
      : null;
  const v = dayBook[a.id];
  return {
    id: a.id,
    ...(nightSnapshot(s) ? { night: nightSnapshot(s), participants: ["you", "astra"] } : {}),
    place: v.place,
    phase: a.phase,
    action: v.track,
    ...(shared ? { shared, participants: shared.members.map((j) => (j ? "astra" : "you")) } : {}),
    elapsed: Math.floor(a.time),
    screen: v.screen || "",
    projecting: !!a.live,
    ...(a.id === "wash"
      ? {
          wash: {
            step: a.wash?.step || "arrive",
            helper: a.wash?.who ?? null,
            robe: !!a.wash?.robe,
            wrap: a.wash?.robe ? "white-towel" : null,
          },
        }
      : {}),
    progress:
      a.id === "read"
        ? (shared?.spread ?? s.reading?.page ?? s.bookmark ?? 0)
        : a.id === "game"
          ? (s.atlas?.index ?? 0)
          : null,
  };
}
export function activityRequest(text) {
  const t = text
    .trim()
    .replace(/[，。？！!?,~～\s]+$/gu, "")
    .replace(/(?:好吗|吧|呀|啦|吗)$/, "");
  if (t === "洗好了") return "life:finishWash";
  const care = t.match(
    /^(我|你|她|Astra)?(?:先|自己)?(?:去)?(起床(?:后|去)?洗漱|早起洗漱|睡前洗漱|洗漱后睡觉|洗漱完去睡觉|取消洗漱)$/i,
  );
  if (care) {
    const j = !care[1] || care[1] === "我" ? 0 : 1;
    return care[2] === "取消洗漱"
      ? "activity:stopGroom:" + j
      : "activity:groom:" + j + (/睡/.test(care[2]) ? ":bedtime" : ":morning");
  }
  const person = t.match(
    /^(我|你|她|Astra)(?:先|自己)?(?:去)?(洗澡|冲澡|睡觉|上床睡觉|起床|洗好了|倒水再回来|抱着[我她你]睡)$/i,
  );
  if (person) {
    const j = person[1] === "我" ? 0 : 1,
      action = person[2];
    if (action.startsWith("抱")) return "activity:join:" + j + ":sleep:hug";
    if (action === "起床" || action === "洗好了") return "activity:leave:" + j;
    if (action === "倒水再回来") return "activity:break:" + j;
    return "activity:task:" + j + ":" + (/澡/.test(action) ? "wash" : "sleep");
  }
  if (/^(?:结束活动|先不看了|结束投屏|一起起床|起床|洗好了|不玩了|结束一起活动)$/.test(t))
    return "life:end";
  const m = t.match(
    /^(?:我们一起|咱们一起|一起|和我一起|陪我|咱们|我们)(?:去|来|去客厅|到沙发上|去电脑前|在电脑上)?(读书|看书|看小说|看电视|在电视上看[Bb]站|玩游戏|打游戏|逛世界|上网|刷[Bb]站|看[Bb]站|(?:上网)?看bilibili|洗澡|冲澡|(?:互相)?搓背|睡觉|去睡|睡吧)$/i,
  );
  if (!m) return "";
  const word = m[1];
  return (
    "life:" +
    (/电视/.test(word)
      ? "tv"
      : /游戏|世界/.test(word)
        ? "game"
        : /澡|搓背/.test(word)
          ? "wash"
          : /睡/.test(word)
            ? "sleep"
            : /书|小说/.test(word)
              ? "read"
              : "web")
  );
}
export const inBed = (s) =>
  s.daily?.id === "sleep" && ["doing", "settling"].includes(s.daily.phase);
const privateDay = (s) =>
  s.night
    ? !inBed(s)
    : s.daily?.id === "sleep"
      ? !inBed(s)
      : dayBook[s.daily?.id]?.private && s.daily.phase !== "going";
function dayEvent(s, a, outcome) {
  // Room-local event summaries can be consumed without the WebGL runtime.
  const list = (s.dailyLog ??= []);
  list.push({
    id: a.id,
    at: Math.round(s.now * 1000),
    event: outcome,
    seconds: Math.floor(a.time),
  });
  if (list.length > 24) list.shift();
}
function beginDay(s, id, solo = false) {
  const v = dayBook[id];
  if (!v) return;
  const a = (s.daily = {
    id,
    ...(solo ? { solo:true } : {}),
    serial: (s.dailySerial || 0) + 1,
    phase: "going",
    k: 0,
    time: 0,
    age: 0,
    live: false,
    after: "",
    press: -1,
    played: 0,
  });
  // New "一起" sessions use the same physical, joinable sofa support.
  // An existing book-stand session and an explicit shelf pickup keep their
  // original staging, including the large spread view.
  if (
    id === "read" &&
    !s.reading &&
    !s.wantBook &&
    !s.library?.job &&
    !actors(s).some((p) => p.book) &&
    canOpenVolume(s)
  ) {
    a.lounge = true;
    a.volume = library(s).selected;
  }
  s.dailySerial = a.serial;
  s.dailyNotice = null;
  s.yieldPath = null;
  if (s.placeQueue?.length) s.placeQueue.length = 0;
  dayEvent(s, a, "requested");
  performCore(s, solo ? (id === "tv" ? "mySofa" : "myDeskSeat") : a.lounge ? "togetherSofa" : v.go);
}
function leaveDay(s, next = "", why = "ended") {
  const a = s.daily;
  if (!a) return;
  if (a.phase !== "leaving") {
    // Retire only legs issued by this exact approach. A later destination
    // or an independent night belongs to its owner, not the old session.
    if (a.travelId) retireJourney(s, a);
    else if (a.phase === "going" && !a.solo) {
      const route = dayBook[a.id].go;
      if (s.placeQueue) s.placeQueue = s.placeQueue.filter(k => k !== route);
      s.places?.roles.forEach((r, actor) => {
        if (r.journey !== a.serial) return;
        r.journey = null;
        stopRoute(s, { phase: "joining", actor, route });
      });
    }
    if (inBed(s)) releaseBed(s);
    a.phase = "leaving";
    a.reason = why;
    a.live = false;
    stopLocalTab(a.serial);
    stopWater();
    worldKeys.clear();
  }
  a.after = next;
}
function dayIntent(s, cmd) {
  const a = s.daily;
  if (cmd === "personal:tv" || cmd === "personal:web") {
    if (!a && !s.night && !s.house?.pair && !s.house?.affection && !s.activities?.actors?.[0]?.book)
      beginDay(s, cmd.slice(9), true);
    else if (a?.solo && a.id !== cmd.slice(9)) leaveDay(s,cmd,"switched");
    else s.dailyNotice = {text:"先结束手头的活动",until:s.now+3};
    return true;
  }
  if (cmd.startsWith("life:")) {
    const id = cmd.slice(5);
    if (id === "finishWash") {
      if (a?.id === "wash") leaveDay(s);
      return true;
    }
    if (id === "end") {
      leaveDay(s);
      return true;
    }
    if (id === "repeatWash") {
      if (a?.id === "wash" && a.phase === "doing" && a.wash?.pair != null && !a.repeat)
        a.repeat = true;
      return true;
    }
    if (id === "press") {
      if (a?.id === "tv") toggleRemote(s,a);
      else if (a) a.press = a.time;
      return true;
    }
    if (id === "side") {
      if (a && ["tv", "web", "game"].includes(a.id) && a.k === 1 && a.phase !== "leaving")
        a.side = !a.side;
      return true;
    }
    if (!Object.hasOwn(dayBook, id)) return true;
    if (!a) beginDay(s, id);
    else if (id !== a.id || a.phase === "leaving") leaveDay(s, cmd, "switched");
    return true;
  }
  if (!a) return false;
  if (
    privateDay(s) &&
    ["hug", "patMe", "patHer", "patBoth", "kissMe", "kissHer", "kissBoth"].includes(cmd)
  )
    return true;
  if (inBed(s) && cmd === "hug") {
    bedHug(s);
    return true;
  }
  if (inBed(s) && cmd === "release" && (a.embrace || s.pat)) {
    releaseBed(s);
    return true;
  }
  if (cmd === "release" && a.id === "read" && s.reading?.wide) return false;
  if (cmd === "release") {
    leaveDay(s);
    return true;
  }
  // During the original trip the seat and reading controllers may reissue their own
  // rendezvous command. Do not mistake that for a user asking to switch activities.
  if (
    a.phase === "going" &&
    ((a.id === "read" && ["read", "come"].includes(cmd)) || cmd === dayBook[a.id].go)
  )
    return false;
  if (
    ["home", "come", "read", "closeRead", "hug"].includes(cmd) ||
    Object.hasOwn(PLACE_ACTIONS, cmd)
  ) {
    if (cmd === "read" && a.id === "read") return false;
    leaveDay(s, cmd, "interrupted");
    return true;
  }
  return false;
}
function readyDay(s, a) {
  if (s.p.lift || s.a.lift || s.hug || s.nearPair || s.wantHug || s.placeQueue?.length)
    return false;
  if (a.id === "read" && !a.lounge)
    return !!s.reading && !s.reading.quit && ["read", "turn"].includes(s.reading.phase);
  if (a.travelId && ![0,1].every(j => legReady(s, a, j))) return false;
  const seat = a.lounge ? "sofa" : dayBook[a.id].seat;
  if (seat)
    return (
      s.places?.active === -1 &&
      s.places.roles.every((r,j) => (a.solo && j===1) || (r.phase === "idle" && r.seat === seat && r.want === seat))
    );
  if (s.places || s.reading) return false;
  return [s.p, s.a].every((w) =>
    a.id === "wash" ? hdZone(loc(w)) === "shower" : deckAt(w.x, w.z) === 0,
  );
}
// Relative beat shared by the two actors, stage and UI. There are only two
// wardrobes. A closed screen covers the atomic costume switch in both directions.
export function washClock(a, solo = false) {
  const t = a.time,
    k = a.k,
    period = 14.2,
    cut = 16.9,
    duet = solo ? 0 : period * (a.repeat ? 2 : 1);
  const pair = t >= cut && t < cut + duet ? (t - cut) % period : null;
  const local = t < cut ? t : pair == null ? t - duet : cut;
  const who = pair == null ? null : pair < 6.25 ? 0 : pair < 7.95 ? null : pair < 13 ? 1 : null;
  const step =
    a.phase === "leaving"
      ? "dress"
      : a.phase === "settling"
        ? "change"
        : pair != null
          ? who === 0
            ? "helpAstra"
            : who === 1
              ? "helpMe"
              : "turn"
          : local < 3.8
            ? "test"
            : local < 8.5
              ? "lather"
              : local < 15
                ? "shampoo"
                : local < 19
                  ? "rinse"
                  : "dry";
  const curtain = Math.min(1, Math.max(0, (Math.min(k, 1 - k) - 0.05) / 0.31));
  a.wash = {
    local,
    pair,
    who,
    step,
    robe: k >= 0.5,
    curtain: curtain * curtain * (3 - 2 * curtain),
    water: local > 0.3 && local < 18.98 && pair == null && a.phase === "doing",
  };
}
const washLabel = {
  test: "试水温",
  lather: "打泡泡",
  shampoo: "洗头发",
  rinse: "冲净泡泡",
  helpAstra: "我帮 Astra 搓背",
  turn: "换个方向",
  helpMe: "Astra 帮我搓背",
  dry: "擦干头发",
  change: "裹上白浴巾",
  dress: "换回日常装",
};
function tickDay(s, dt) {
  const a = s.daily;
  if (!a || a.night) return;
  const spec = dayBook[a.id];
  a.age += dt;
  if (a.id === "tv") tickRemote(s,a,dt,a.phase==="leaving" && a.k<=dt/spec.out);
  if (a.id === "sleep") {
    // A person who arrived need not stand on the mattress waiting for the
    // second route. The sitting part of the existing clip belongs to that
    // actor; roll-over and blanket still require both arrivals.
    if (a.phase === "going" && !a.solo) {
      s.places?.roles.forEach((r, j) => {
        const w = j ? s.a : s.p;
        if (r.journey === a.serial && r.phase === "idle" && !r.seat && !r.want &&
            !w.lift && deckAt(w.x, w.z) === 0) {
          a.arrival ??= [0, 0];
          a.arrival[j] = Math.min(.53, a.arrival[j] + dt / spec.intro);
        }
      });
    } else if (a.arrival) {
      if (a.phase === "leaving") {
        a.arrival = a.arrival.map(k => Math.max(0, k - dt / spec.out));
        if (!a.arrival.some(Boolean)) delete a.arrival;
      } else if (a.k >= .53) delete a.arrival;
      else a.arrival = a.arrival.map(k => k ? Math.min(.53, k + dt / spec.intro) : 0);
    }
    tickEmbrace(s, dt);
    // Withdraw hands and head before unrolling the blanket and sitting up.
    if (a.phase === "leaving" && (a.embrace || s.pat?.context === "bed")) return;
  }
  if (a.phase === "going") {
    if (readyDay(s, a)) {
      if (a.lounge && !borrow(s, 0, a.volume)) {
        s.dailyNotice = { text: "这本书现在拿不到", until: s.now + 4 };
        leaveDay(s, "", "unavailable");
        return;
      }
      a.phase = "settling";
      dayEvent(s, a, "arrived");
    } else if (a.age > 75 || (a.id === "read" && s.blockedBook > s.now)) {
      s.dailyNotice = { text: "路被挡住了，挪一步再试", until: s.now + 4 };
      leaveDay(s, "release", "blocked");
    }
    return;
  }
  if (a.phase === "leaving") {
    a.k = Math.max(0, a.k - dt / spec.out);
    if (a.id === "wash") washClock(a);
    if (a.k > 0 || a.arrival) return;
    dayEvent(s, a, a.reason);
    const next = a.after;
    s.daily = null;
    if (a.solo) {
      if (next.startsWith("personal:")) dayIntent(s, next);
      else if (next) performCore(s, next);
      else if (a.reason === "walking") performCore(s, "walkOut");
      return;
    }
    if (next.startsWith("life:")) beginDay(s, next.slice(5));
    else if (next) performCore(s, next);
    else if (a.lounge) performCore(s, "bothUp");
    else if (a.reason === "walking") {
      if (a.id === "read") performCore(s, "closeRead");
      else if (s.places || s.placeQueue?.length) performCore(s, "bothUp");
    } else if (spec.done) performCore(s, spec.done);
    else if (s.places || s.placeQueue?.length) performCore(s, "release");
    return;
  }
  if (a.id === "read" && !a.lounge && (!s.reading || s.reading.quit)) {
    leaveDay(s, "", "closed");
    return;
  }
  if (spec.screen) a.live = hasLocalTab(a.serial);
  a.k = Math.min(1, a.k + dt / spec.intro);
  if (a.k === 1 && (!a.lounge || a.phase !== "settling" || actors(s)[0].book?.open === 1)) {
    const phase = spec.screen && !a.live ? "waiting" : "doing";
    if (phase !== a.phase) {
      a.phase = phase;
      dayEvent(s, a, phase);
    }
    a.time += dt;
    if (a.live) a.played += dt;
  }
  if (a.id === "wash") {
    washClock(a);
    if (a.wash.local >= 24) leaveDay(s, "", "completed");
  }
}
function dayLabel(s) {
  if (s.night) return nightSummary(s);
  const a = s.daily;
  if (!a) return s.dailyNotice?.until > s.now ? s.dailyNotice.text : "";
  const d = dayBook[a.id];
  if (a.phase === "going")
    return s.places?.blocked > s.now ? "过道有点挤 · 等你挪一步" : (a.solo ? "前往" : "一起去") + d.place;
  if (a.id === "wash" && a.wash) return washLabel[a.wash.step];
  if (a.phase === "leaving")
    return a.id === "sleep" ? "正在起床" : a.id === "wash" ? "收起浴帘" : "收拾一下";
  if (a.phase === "settling")
    return a.id === "sleep" ? "躺下来" : a.id === "wash" ? "试试水温" : "坐好啦";
  if (a.id === "sleep") return a.embrace?.phase === "hold" ? "相拥入睡" : "睡着了";
  if (a.lounge) {
    const m = sharedSnapshot(s);
    return (
      (m?.members.length === 1 ? "读书" : "共读") + " · 第 " + (2 * (m?.spread ?? 0) + 1) + " 页"
    );
  }
  if (a.id === "read") return statusReading(s.reading);
  if (a.phase === "waiting") return "等你选一个 B 站标签页";
  if (a.solo) return a.id === "tv" ? "看电视" : "上网";
  return a.id === "tv"
    ? "一起看电视"
    : a.id === "web"
      ? "一起逛 B 站"
      : "一起玩 · " + worldNames[s.atlas?.index || 0];
}

export { dayBook, dayLabel, dayIntent, leaveDay, tickDay, privateDay };
