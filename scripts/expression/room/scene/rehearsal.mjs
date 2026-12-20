// Local, explicit debug takes, never a room policy. No timer schedules the
// next action. Each beat observes the same outcomes as the regular controls.
import { climateLabel, comfort } from "./climate-model.mjs";
import { laundryLabel } from "./laundry-model.mjs";
import { plantLabel } from "./plant-state.mjs";
import { nightLabel } from "./night-model.mjs";
import { requestMemo } from "./objects.mjs";
import { pillowView } from "./sofa-activities.mjs";
import { initial, perform } from "./entry.mjs";
import { roomRate, setRoomRate } from "./rhythm.mjs";

const who = ["我", "Astra "];
const beat = (label, commands, ready, linger = 0) => ({
  label,
  commands: [].concat(commands),
  ready,
  linger,
});
const seated = (s, j) => {
  const r = s.places?.roles[j];
  return r?.seat === "sofa" && r.want === "sofa" && r.phase === "idle";
};
const book = (s, j) => s.activities?.actors[j].book;
const reading = (s, j) => book(s, j)?.open === 1 && !book(s, j).newLines;
const bothRead = (s) => {
  const c = s.activities?.shared;
  return c?.id === "read" && !c.job && c.members.length === 2 && c.blend === 1;
};
const holding = (s) => s.daily?.embrace?.phase === "hold";
const poured = (s, j) => s.objects?.job?.phase === "pour" && s.objects.owner === j;
const returned = (s) => s.objects?.waterDone === 1 && s.objects.owner === -1;
const sofa = (j) => beat(who[j] + "去沙发", "activity:go:" + j + ":sofa", (s) => seated(s, j));
const open = (j) =>
  beat(who[j] + "翻开书", "activity:task:" + j + ":read", (s) => reading(s, j), 2);
const turn = (j) =>
  beat(
    who[j] + "翻到下一页",
    "activity:next:" + j,
    (s) => reading(s, j) && book(s, j).page === 1,
    1,
  );

// Isolated #debug fixture: start on the last spoonful, not another minute
// of cooking. From this frame onward use normal bite, hand and wash events.
function lastBite(s, h, j) {
  perform(s, "meal:cook:" + h);
  const v = s.meal;
  if (!v || v.phase !== "seat") return false;
  const slot = s.places.roles[j].slot ?? j;
  Object.assign(v, {
    phase: "eat",
    slot,
    cooked: true,
    delivered: true,
    lid: "rack",
    pot: 0,
    tomatoes: 3,
    hot: 12,
  });
  v.stool.stage = "floor";
  for (const b of v.bowls)
    Object.assign(b, {
      owner: b.slot === slot ? j : h,
      eaten: 3,
      left: 1,
      dirty: true,
      at: "hand",
      wait: 1 + b.slot * 0.37,
    });
  return true;
}
const scripts = {
  climate: {
    title: "空调与舒适度",
    beats: (h, j) => [
      beat(
        who[h] + "去面板开空调",
        "climate:apply:" + h + ":cool:24:high:swing:0",
        (s) => s.climate?.job?.phase === "press",
      ),
      beat(
        "按键开机，摆叶打开",
        [],
        (s) => s.climate?.power && s.climate.by === h && s.climate.blade > 0.15,
        0.45,
      ),
      beat(
        "降温除湿",
        [],
        (s) => !s.climate.job && s.climate.temperature < 26.6 && s.climate.humidity < 68,
        1,
      ),
      beat(
        who[j] + "把风口调高",
        "climate:apply:" + j + ":cool:25:low:avoid:1",
        (s) => s.climate?.job?.phase === "press",
      ),
      beat(
        "低风上扬，避开床铺",
        [],
        (s) =>
          !s.climate.job &&
          s.climate.by === j &&
          s.climate.flow < 0.34 &&
          s.climate.wind === "avoid",
        1.5,
      ),
      beat("定时关机", [], (s) => !s.climate.power && s.climate.remaining === 0),
      beat("风停，摆叶合拢", [], (s) => s.climate.flow === 0 && s.climate.blade === 0, 1),
    ],
    end: "室温缓缓降下来，两人接力调好风向，定时关机。",
  },
  laundry: {
    title: "晾晒与家务",
    beats: (h, j) => {
      const stage = (phase) => (s) => s.laundry?.job?.phase === phase;
      const towel = (s) => s.laundry?.items.towel;
      const free = (s) => !s.laundry?.job && !(s.places?.active >= 0);
      return [
        beat(who[h] + "去取白毛巾", "laundry:wash:" + h + ":towel", stage("lift")),
        beat("揉洗白毛巾", [], (s) => !!s.laundry?.job?.tap),
        beat("拧水，带去阳台", [], stage("carry")),
        beat("拉下夹位，夹牢两个角", [], stage("clip")),
        beat("升起晾杆，腾出双手", [], (s) => free(s) && towel(s)?.at === "line"),
        beat(who[j] + "趁晾晒时擦台面", "laundry:use:" + j + ":kitchen", stage("work")),
        beat("厨房巾放回原位", [], (s) => free(s) && s.laundry?.items.kitchen.usedBy === j),
        beat("等毛巾干透 · 演练风干 ×8", [], (s) => !towel(s).wet, 0.86),
        beat(who[j] + "去收白毛巾", "laundry:collect:" + j + ":towel", stage("unclip")),
        beat("对折收好", [], stage("fold")),
        beat(
          "挂回卫浴",
          [],
          (s) =>
            free(s) &&
            towel(s)?.at === "home" &&
            towel(s)?.returnedBy === j &&
            towel(s)?.hungBy === h,
        ),
      ];
    },
    end: "白毛巾洗净晾干，两个人接力挂回了原处。",
  },
  plant: {
    title: "照顾植物",
    beats: (h, j) => {
      const stage = (name) => (s) => s.plants?.job?.phase === name;
      return [
        beat(who[h] + "看客厅的龟背竹", "plant:care:" + h + ":living", stage("test")),
        beat("用软布擦叶子", [], stage("wipe")),
        beat("去阳台提壶", [], stage("lift")),
        beat("厨房接水", [], (s) => !!s.plants?.job?.tap),
        beat("把水送回客厅", [], stage("carry")),
        beat("往盆土里浇水", [], (s) => !!s.plants?.job?.pouring),
        beat(
          "把水壶放回原位",
          [],
          (s) => !s.plants?.job && s.plants?.last?.ml > 0 && !(s.places?.active >= 0),
          0.47,
        ),
        beat(who[j] + "来复查", "plant:care:" + j + ":living", stage("test")),
        beat(
          "不用再浇一次",
          [],
          (s) =>
            !s.plants?.job &&
            s.plants?.last?.actor === j &&
            s.plants.last.ml === 0 &&
            s.plants.pots.living.wateredBy === h &&
            !s.plants.last.cancelled,
        ),
      ];
    },
    end: "两个人都看过了，土还润，只浇了一次",
  },
  groom: {
    title: "早晚洗漱",
    beats: (h, j) => {
      const asleep = (s, k) =>
        s.night?.slots[k]?.id === "sleep" && s.night.slots[k].phase === "doing";
      const hit = (id) => (s) => s.night?.slots[h]?.groom?.step === id;
      return [
        beat(who[j] + "先睡了", "activity:task:" + j + ":sleep", (s) => asleep(s, j)),
        beat(who[h] + "去洗手台", "activity:groom:" + h + ":bedtime", hit("take")),
        beat("接水，刷牙", [], hit("brush")),
        beat("漱口", [], hit("rinse")),
        beat("放好杯子，捧水洗脸", [], hit("face")),
        beat("擦干脸，挂回毛巾", [], hit("dry")),
        beat(
          "收好东西再上床",
          [],
          (s) => asleep(s, h) && asleep(s, j) && s.groomed?.[h]?.kind === "bedtime",
          2.6,
        ),
        beat(who[h] + "轻轻起床", "activity:groom:" + h + ":morning", hit("take")),
        beat("早起刷牙", [], hit("brush")),
        beat("洗脸，擦干", [], hit("face")),
        beat(
          "让出洗手台",
          [],
          (s) => s.groomed?.[h]?.kind === "morning" && !s.night?.slots[h] && asleep(s, j),
        ),
      ];
    },
    end: "洗漱好了，另一位还在睡",
  },
  round: {
    title: "打完去读书",
    beats: () => [
      beat(
        "Astra 点亮小港的灯",
        "activity:task:1:game",
        (s) => {
          const a = s.atlas;
          return a && a.tokens[a.index] === (1 << a.lamps.length) - 1;
        },
        1.6,
      ),
      beat("放下手柄", "activity:task:1:idle", (s) => s.activities.actors[1].task === "idle", 1.5),
      sofa(1),
      open(1),
      turn(1),
    ],
    end: "五盏灯都亮了，Astra 在沙发上看书",
  },
  read: {
    title: "共读与倒水",
    beats: (h, j) => [
      sofa(h),
      open(h),
      beat(who[j] + "加入共读", "activity:join:" + j + ":read", bothRead, 4),
      beat(who[j] + "起身倒水", "activity:break:" + j, (s) => poured(s, j)),
      turn(h),
      beat("回来接着读同一本书", [], (s) => returned(s) && bothRead(s) && book(s, h)?.page === 1),
    ],
    end: "两个人又在读同一页了",
  },
  pillow: {
    title: "膝枕小憩",
    beats: (guest, host) => [
      beat("一起坐到沙发上", "togetherSofa", (s) => seated(s, 0) && seated(s, 1), 1),
      open(host),
      beat(
        who[guest] + "枕在腿上",
        "sofa:pillow:" + guest,
        (s) => pillowView(s)?.phase === "resting",
        2,
      ),
      beat(
        who[host] + "摸摸头",
        "sofa:pat:" + guest + ":stay",
        (s) => s.pat?.context === "pillow" && s.pat.weight === 1,
        3,
      ),
      turn(host),
    ],
    end: "一个人看书，另一个人枕在腿上",
  },
  meal: {
    title: "两个人的番茄烩饭",
    beats: (h, j) => [
      sofa(j),
      open(j),
      beat(who[h] + "走到厨房脚凳前", "meal:cook:" + h, (s) => s.meal?.stool?.stage === "up"),
      beat(
        "踩稳两级脚凳，再揭盖",
        [],
        (s) => s.meal?.stool?.stage === "stand" && s.meal.lid === "rack",
      ),
      beat("三片番茄依次下锅", [], (s) => s.meal?.tomatoes === 3),
      beat("开火，搅匀米饭和汤底", [], (s) => s.meal?.heating),
      turn(j),
      beat(
        "盖上锅盖焖一会儿",
        [],
        (s) => s.meal?.phase === "simmer" && s.meal.lid === "pot" && s.meal.heating,
      ),
      beat(
        "关火，分成两碗",
        [],
        (s) => s.meal?.pot === 0 && s.meal.bowls.every((b) => b.left === 4),
      ),
      beat(
        "两碗都放稳，再下凳",
        [],
        (s) => s.meal?.stool?.stage === "down" && s.meal.bowls.every((b) => b.at === "rest"),
      ),
      beat(
        "双脚落地，再端起两碗",
        [],
        (s) =>
          s.meal?.phase === "lift" &&
          s.meal.stool.height === 0 &&
          s.meal.bowls.every((b) => b.at === "maker"),
      ),
      beat("把热饭端到沙发前", [], (s) => s.meal?.phase === "offer"),
      beat(who[j] + "收好书，接过碗", [], (s) => s.meal?.delivered && !book(s, j)),
      beat(
        "在一起，慢慢吃",
        [],
        (s) => s.meal?.bowls.every((b) => b.eaten > 0) && seated(s, h) && seated(s, j),
      ),
      beat(
        "吃完，把碗放回托盘",
        [],
        (s) =>
          s.meal?.phase === "done" &&
          s.meal.bowls.every((b) => b.dirty && !b.left) &&
          s.meal.book?.page === 1,
      ),
    ],
    end: "两碗都吃完了，留着两只待洗的碗，书也记住了页码",
  },
  dishes: {
    title: "餐后清理",
    beats: (h, j) => [
      beat(
        "餐后演练 · 一起坐好，从最后一口开始",
        "togetherSofa",
        (s) => seated(s, h) && seated(s, j),
        0.5,
      ),
      beat(
        "吃完最后一口，碗放回餐托",
        (s) => lastBite(s, h, j),
        (s) => s.meal?.phase === "done" && s.meal.bowls.every((b) => b.dirty && b.at === "tray"),
        0.8,
      ),
      beat(who[h] + "先收窗边的碗勺", "meal:team:" + h, (s) => s.meal?.bowls[0].at === "carried"),
      beat("再收过道这边的碗勺", [], (s) => s.meal?.bowls[1].at === "carried"),
      beat("端到水槽，拉出踏步", [], (s) => s.meal?.cleanup?.drawer === 1),
      beat("碗放稳，空手上凳", [], (s) => s.meal?.cleanup?.stool.stage === "stand"),
      beat(who[h] + "刷碗，" + who[j] + "去擦桌", [], (s) => s.meal?.cleanup?.flow),
      beat("冲净青瓷碗，连勺子一起沥水", [], (s) => s.meal?.bowls[0].at === "rack"),
      beat(
        "继续擦餐托，换第二只碗刷洗",
        [],
        (s) => s.meal?.cleanup?.slot === 1 && s.meal.cleanup.flow,
      ),
      beat(
        "关水，珊瑚碗也放上架",
        [],
        (s) => s.meal?.bowls[1].at === "rack" && !s.meal.cleanup.flow,
      ),
      beat(
        "下凳，收好踏步，检查餐托",
        [],
        (s) => s.meal?.cleanup?.phase === "clean" && s.meal.cleanup.wiped.every(Boolean),
      ),
    ],
    end: "水关好了，两副碗勺在沥水，两边的餐托也擦干净了",
  },
  tea: {
    title: "书边两杯茶",
    beats: (h, j) => [
      sofa(j),
      open(j),
      beat(who[h] + "去厨房接水", "tea:brew:" + h, (s) => s.tea?.flow),
      beat("放回底座，等水烧开", [], (s) => s.tea?.heating),
      turn(j),
      beat("给两只杯子放茶包", [], (s) => s.tea?.cups.every((c) => c.bag)),
      beat("先冲一杯，再冲另一杯", [], (s) => s.tea?.phase === "second" && s.tea.cups[1].ml > 0),
      beat("让茶叶舒展，等茶凉一点", [], (s) => s.tea?.phase === "steep"),
      beat(who[h] + "把两杯茶端回来", [], (s) => s.tea?.phase === "offer"),
      beat(who[j] + "接过自己的那杯", [], (s) => s.tea?.delivered),
      beat(
        "坐在一起喝茶",
        [],
        (s) =>
          s.tea?.phase === "served" &&
          s.tea.cups.every((c) => c.drank > 0) &&
          book(s, j)?.page === 1,
      ),
    ],
    end: "两杯茶都喝过了，书还在刚才翻到的那一页",
  },
  home: {
    title: "给你留盏灯",
    beats: (h, j) => [
      beat(
        "给晚归的人留一盏灯",
        ["home:light:entry:1", "home:light:floor:1"],
        (s) => s.household.levels.entry === 1 && s.household.levels.floor === 1,
        1.8,
      ),
      beat(
        who[h] + "在冰箱上留言",
        (s) =>
          requestMemo(s, {
            actor: h,
            slot: 0,
            op: "post",
            text: "回来一起看书吧，我在沙发上等你。",
          }),
        (s) => !s.objects.job && s.household.memos[0]?.by === h,
        2,
      ),
      sofa(h),
      beat("调亮阅读灯", "home:light:floor:2", (s) => s.household.levels.floor === 2, 1.6),
      open(h),
      beat(
        who[j] + "去冰箱勾掉留言",
        (s) => requestMemo(s, { actor: j, slot: 0, op: "done" }),
        (s) => !s.objects.job && s.household.memos[0]?.checkedBy === j,
        1,
      ),
      beat(
        "关玄关灯，坐下来一起读",
        ["home:light:entry:0", "activity:join:" + j + ":read"],
        (s) => s.household.levels.entry === 0 && bothRead(s),
      ),
    ],
    end: "玄关灯关了，两个人在阅读灯下看同一本书",
  },
  night: {
    title: "错峰入睡",
    beats: (h, j) => [
      beat(
        who[h] + "先睡",
        "activity:task:" + h + ":sleep",
        (s) => s.night?.slots[h]?.phase === "doing",
        2,
      ),
      beat(
        who[j] + "去洗澡",
        "activity:task:" + j + ":wash",
        (s) => s.night?.slots[j]?.wash?.water,
      ),
      beat(
        "洗好后上床",
        "activity:join:" + j + ":sleep:hug",
        (s) => s.night?.slots[j]?.id === "sleep",
      ),
      beat("靠在一起入睡", [], holding, 6),
      beat(who[j] + "半夜起来倒水", "activity:break:" + j, (s) => poured(s, j)),
      beat("回床继续睡", [], (s) => returned(s) && holding(s)),
    ],
    end: "回到床上，先睡的那个人没有被叫醒",
  },
};
// Closures belong to this module, not to the hot-reloadable room state.
export const choices = Object.keys(scripts).map((id) => {
  const item = scripts[id];
  item.variants = [item.beats(1, 0), item.beats(0, 1)];
  return { id, title: item.title };
});
const steps = (t) => scripts[t.id].variants[+t.reverse];
function replace(s, next) {
  for (const k of Object.keys(s)) delete s[k];
  Object.assign(s, next);
}
export function startRehearsal(s, id, reverse = false) {
  if (
    !Object.hasOwn(scripts, id) ||
    s.thinking ||
    s.speaking ||
    s.pending ||
    ["web", "tv"].includes(s.daily?.id)
  )
    return false;
  // Preserve the simulation as it was, even on repeated clicks. Music is a
  // live transport and is never restarted, paused or duplicated by a take.
  const home = s.rehearsal?.home ?? { ...s };
  const scene = initial();
  if (s.vinyl) scene.vinyl = s.vinyl;
  setRoomRate(scene, s.debugClock?.seek ? 1 : roomRate(s));
  scene.debugClock.pinned = true;
  scene.rehearsal = { home, id, reverse: id !== "round" && !!reverse, index: 0, status: "running" };
  replace(s, scene);
  return true;
}
export function exitRehearsal(s) {
  if (!s.rehearsal) return false;
  replace(s, s.rehearsal.home);
  return true;
}
export function takeOver(s) {
  const t = s.rehearsal;
  if (!t || t.advancing || t.status !== "running") return;
  t.status = "manual";
  setRoomRate(s, 1);
}
export function tickRehearsal(s) {
  const t = s.rehearsal;
  if (t.status !== "running") return;
  const seq = steps(t),
    b = seq[t.index];
  if (t.started == null) {
    t.started = s.now;
    for (const cmd of b.commands) {
      if (typeof cmd === "string") perform(s, cmd);
      else if (!cmd(s)) {
        t.status = "blocked";
        setRoomRate(s, 1);
        return;
      }
    }
    return;
  }
  // A short hold only makes an achieved pose readable; never treat elapsed
  // time as evidence of completion. A blocked outing must not skip ahead.
  if (b.ready(s)) {
    t.readyAt ??= s.now;
    if (s.now - t.readyAt >= b.linger) {
      if (t.index + 1 === seq.length) t.status = "done";
      else t.index++;
      t.started = t.readyAt = null;
      return;
    }
  } else t.readyAt = null;
  if (s.now - t.started > 90) {
    t.status = "blocked";
    setRoomRate(s, 1);
  }
}
export function rehearsalView(s) {
  const t = s.rehearsal;
  if (!t) return null;
  const seq = steps(t),
    script = scripts[t.id];
  let text = seq[t.index].label;
  if (t.status === "done" && t.id === "meal" && s.meal?.cleanup)
    text = "已从用餐演练接着收拾，进度见「家里」。";
  else if (t.status === "done" && t.id === "dishes" && s.meal?.cleanup?.phase !== "clean")
    text = "清理演练已结束，现在由你操作。";
  else if (t.status === "done") text = script.end;
  else if (t.status === "blocked") text = "未完成 · " + text;
  else if (t.status === "manual") text = "已交给你操作";
  else if (t.id === "climate" && s.climate) {
    const c = s.climate;
    text = c.job
      ? climateLabel(s)
      : text +
        " · " +
        c.temperature.toFixed(1) +
        " °C / " +
        Math.round(c.humidity) +
        "%" +
        (c.remaining > 0 ? " · " + Math.ceil(c.remaining) + " 秒" : "");
    if (c.power && !c.job)
      text +=
        " · " +
        [0, 1]
          .map((j) => {
            const p = comfort(s, j);
            return who[j] + (p.draft ? "直吹" : p.feel);
          })
          .join(" / ");
  } else if (t.id === "laundry" && s.laundry?.job) text = laundryLabel(s);
  else if (t.id === "plant" && s.plants?.job) text = plantLabel(s);
  else if (t.id === "groom") {
    const h = t.reverse ? 0 : 1,
      a = s.night?.slots[h];
    if (a?.groom) text = who[h] + nightLabel(a);
    else if (a?.id === "sleep" && a.phase === "doing" && t.index === 6) text = "两个人都睡着了";
  } else if (t.id === "round" && !t.index && s.atlas) {
    const a = s.atlas;
    const n = a.lamps.filter((_, i) => a.tokens[a.index] & (1 << i)).length;
    text += " " + n + "/" + a.lamps.length;
  }
  return {
    id: t.id,
    title: script.title,
    number: t.index + 1,
    total: seq.length,
    status: t.status,
    text,
    reverse: t.reverse,
  };
}
