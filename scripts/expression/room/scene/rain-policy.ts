// Screen-independent vocabulary: selecting a visitor can never enqueue their
// choreography. "Together" means ask in Studio, not run the rehearsal.
import type { Station } from "./rain-stations.ts";
export type Subject =
  | { kind: Station }
  | { kind: "room" | "me" | "resident" | "teaware" | "cup" | "myBook" }
  | { kind: "dish"; slot: 0 | 1 }
  | { kind: "decorBook" | "bedPillow" | "dispenser" }
  | { kind: "remote" | "headphones" | "notebook" }
  | { kind: "phone"; held?: boolean }
  | { kind: "coffee"; key: "table" | "desk" }
  | { kind: "sofa"; slot: 0 | 1 }
  | { kind: "book"; key: number; title: string; author: string }
  | { kind: "pillow" | "shelf" | "home" | "light" | "lamp" | "deck"; key: string | number };
export type Seat = { seat?: string; site?: string; want?: string; slot?: number; phase?: string };
export type Context = {
  seats?: Seat[];
  locked?: boolean;
  resting?: boolean;
  reading?: boolean;
  together?: boolean;
  drink?: "take" | "sip" | "put";
  music?: "pause" | "play" | "listen";
  local?: boolean;
  dish?: number;
  holdingPhone?: boolean;
  remote?: "rest" | "taking" | "held" | "putting";
};
const labels = {
  sit: "坐下",
  beside: "坐在她身边",
  rise: "起身",
  sofa: "沙发与抱枕",
  talk: "说句话",
  invite: "邀她共读",
  ask: "聊聊这本书",
  book: "随身阅读",
  quiet: "只看房间",
  more: "一起做",
  personal: "随身活动",
  people: "靠近她",
  things: "房间物件",
  deskSeat: "坐到桌前",
  bedSeat: "坐到床边",
  rest: "睡觉",
  wash: "洗漱",
  bath: "去淋浴",
  computer: "用电脑",
  screen: "上网",
  game: "玩游戏",
  tv: "看电视",
  portion: "看看这份餐食",
  handset: "拿起手机",
  control: "拿起遥控器",
  mug: "喝一口咖啡",
  lean: "靠在一起",
  sheet: "抱枕与毯",
  pages: "读书",
  tea: "泡茶",
  meal: "做饭与餐后",
  memo: "冰箱留言",
  linen: "洗晒衣物",
  linenNow: "照料这件",
  plants: "照料植物",
  air: "调节空调",
  drape: "拉窗帘",
  sky: "天气与时间",
  balcony: "去阳台",
  wake: "早起洗漱",
  bedtime: "睡前洗漱",
  bedside: "放下与取回",
  fill: "去倒水",
  night: "床头灯",
  songs: "听唱片",
  close: "亲近",
  menu: "房间菜单",
  walk: "去别处",
  memory: "回看对话",
  light: "开关灯",
  lights: "灯光",
  take: "拿起水杯",
  sip: "喝一口",
  put: "放回水杯",
  water: "床头物件",
  shelf: "查看书架",
  decoration: "床头摆书",
  padBack: "垫在背后",
  padReturn: "放回去",
  thisVolume: "查看这本书",
  pillow: "整理抱枕",
  deck: "查看唱机",
  play: "播放",
  listen: "听唱片",
  pause: "暂停",
  home: "查看",
  living: "家务",
  space: "居住环境",
  stop: "停止配合",
} as const;
export type Intent = keyof typeof labels;
export function rainOptions(subject: Subject, context: Context) {
  const { kind } = subject;
  const [me, her] = context.seats ?? [];
  const here = (r?: Seat) => r?.seat === "sofa" && r.want === "sofa" && r.phase === "idle";
  const taken = (r?: Seat) =>
    r && (r.seat === "sofa" || r.want === "sofa" || (r.site === "sofa" && r.phase !== "idle"));
  const share = context.reading && !context.together;
  const make = (name: string, ids: Intent[], primary: Intent = ids[0]!, title?: string) => {
    const choices = [...new Set(ids)].map((id) => ({ id, label: labels[id] }));
    return { name, primary, prompt: title ?? labels[primary], choices };
  };
  switch (kind) {
    case "decorBook":
      return make("床头摆书", ["decoration", "shelf", "pages", "bedSeat"], "decoration", "床头摆书 · 不可借阅");
    case "bedPillow":
      if (context.resting) return make("床枕", ["rest", "bedside", "quiet", "night"], "rest", "休息中");
      return make("床枕", ["rest", "bedSeat", "bedside", "night"], "rest", "床枕与休息");
    case "dispenser":
      return make("饮水机", ["fill", "water", "tea", "meal"], "fill", "去倒水");
    case "dish": {
      const name = (subject.slot === 0 ? "我的" : "她的") +
        (context.dish === 1 ? "饭" : context.dish === 2 ? "空碗" : "餐具");
      return make(name, ["portion", "meal", "tea", "talk"], "portion", name);
    }
    case "phone":
      return make(subject.held ? "她手里的手机" : "床头手机",
        ["handset", "talk", "memory", "bedside"], "handset",
        subject.held ? "她在看手机" : context.holdingPhone ? "放回手机" : "拿起手机");
    case "remote":
      return make("电视遥控器", ["control", "tv", "sofa", "lights"], "control",
        context.remote === "held" ? "放回遥控器" : context.remote === "putting" ? "正在放回" :
        context.remote === "taking" ? "正在拿取" : "拿遥控器看电视");
    case "coffee":
      return make(subject.key === "desk" ? "书桌咖啡" : "茶几咖啡",
        ["mug", "tea", "fill", "quiet"], "mug", "喝一口咖啡");
    case "headphones":
      return make("耳机", ["songs", "computer", "deskSeat", "quiet"], "songs", "选择音乐");
    case "notebook":
      return make("笔记本与笔", ["pages", "deskSeat", "computer", "quiet"], "pages", "书桌阅读");
    case "desk":
      return make("书桌", [me?.seat === "desk" ? "rise" : "deskSeat", "computer", "pages", "songs"]);
    case "screen":
      return make("电脑", ["game", "screen", "deskSeat", "more"], "game", "使用电脑");
    case "television":
      return make("电视", ["tv", "sofa", "songs", "lights"], "tv", "电视与客厅");
    case "bed":
      if (context.resting) return make("床边", ["rest", "bedside", "quiet", "more"], "rest", "休息中");
      return make("床边", [me?.seat === "bed" ? "rise" : "bedSeat", "rest", "bedside", "more"]);
    case "bedside":
      return make("床头柜", ["bedside", "water", "night", "rest"]);
    case "teaware":
      return make("茶具", ["tea", "talk", "sofa", "meal"], "tea", "看看茶杯");
    case "table":
      return make("茶几", ["pages", "tea", "meal", "sofa"], "pages", "茶几上的事");
    case "kitchen":
      return make("厨房", ["tea", "meal", "fill", "lights"], "tea", "烧水与做饭");
    case "fridge":
      return make("冰箱", ["memo", "meal", "tea", "lights"]);
    case "basin":
      return make("洗手台", ["wake", "bedtime", "bath", "linen"], "wake", "洗漱");
    case "shower":
      return make("淋浴间", ["bath", "wash", "linen", "lights"]);
    case "window":
      return make("窗边", ["drape", "sky", "air", "balcony"], "drape", "窗帘与天气");
    case "balcony":
      return make("阳台", ["balcony", "plants", "linen", "air"]);
    case "linen":
      return make("晾衣杆", ["linen", "balcony", "living", "air"]);
    case "sofa": {
      const occupied = taken(her) && her?.slot === subject.slot;
      const anchor = here(me) && me?.slot === subject.slot;
      const action = context.locked
        ? "sofa"
        : anchor
          ? "rise"
          : occupied || taken(me)
            ? "sofa"
            : here(her)
              ? "beside"
              : "sit";
      return make("沙发", [
        action,
        share ? "invite" : "talk",
        action === "sofa" ? "more" : "sofa",
        share ? "talk" : "quiet",
      ]);
    }
    case "book":
      return make("书", [share ? "invite" : "ask", share ? "ask" : "talk", "people", "memory"]);
    case "myBook":
      return make("手里的书", ["pages", "bedside", "book", "talk"], "pages", "翻页与书签");
    case "resident":
      return make("对话", [
        "talk",
        share ? "invite" : "memory",
        "people",
        context.together ? "stop" : "more",
      ]);
    case "me":
      return make(
        "自己",
        here(me) && !context.locked
          ? ["rise", "personal", "walk", "sofa"]
          : ["personal", "walk", "more", "talk"],
      );
    case "cup": {
      const verb = context.drink;
      return verb
        ? make(
            "水杯",
            verb === "sip" ? [verb, "put", "water", "more"] : [verb, "water", "talk", "more"],
            verb,
            labels[verb],
          )
        : make("水杯", ["water", "personal", "talk", "more"]);
    }
    case "lamp":
    case "light":
      if (kind==="light" && subject.key==="floor")
        return make("沙发落地灯", ["lights", "space", "sofa", "pages"], "lights", "调节落地灯");
      return make("灯", ["light", "lights", "space", "more"]);
    case "home": {
      const label = String(subject.key).split(":")[0];
      const name =
        label === "plant"
          ? "照料植物"
          : label === "laundry"
            ? "晾晒衣物"
            : label === "climate"
              ? "调节空调"
              : "冰箱留言";
      if (label === "plant") return make("绿植", ["plants", "home", "balcony", "living"], "plants", name);
      if (label === "laundry") {
        const id = String(subject.key).split(":")[1] ?? "";
        const names: Record<string, string> = {shirt:"短袖上衣", towel:"白毛巾", mat:"防滑地垫", kitchen:"厨房巾"};
        if (Object.hasOwn(names, id))
          return make(names[id]!, ["linenNow", "linen", "balcony", "living"], "linenNow", names[id] + " · 洗晒");
        return make("晾衣杆", ["linen", "balcony", "living", "air"], "linen", name);
      }
      if (label === "climate") return make("空调", ["air", "home", "drape", "sky"], "air", name);
      return make("冰箱", ["home", "meal", "tea", "living"], "home", name);
    }
    case "pillow":
      return subject.key===2 ? make("搭毯", ["sheet", "lean", "sofa", "pages"]) :
        make(subject.key===0?"雾蓝抱枕":"陶红抱枕", ["pillow", "padBack", "padReturn", "sofa"]);
    case "shelf":
      if(typeof subject.key==="number" && subject.key>=0 && subject.key<=10)
        return make("实体书", ["shelf", "bedside", "thisVolume", "pages"],"shelf","拿取与阅读");
      return make("书架", ["shelf", "pages", "bedside", "more"]);
    case "deck":
      if (subject.key === "records" || subject.key === "cabinet")
        return make("唱片柜", ["deck", "songs", "talk", "more"], "deck", "选片与音量");
      return context.music && subject.key === "turntable"
        ? make("唱机", [context.music, "deck", "songs", "more"])
        : make("唱片", ["deck", "songs", "talk", "more"]);
    case "room":
      return make("房间", ["personal", "people", "more", "things"]);
  }
}
// A stale ring, a swap of books, or an arrival in the chosen seat cancels
// the command rather than silently changing its meaning or its recipient.
export function fingerprint(hit: Subject, ctx: Context): string {
  return JSON.stringify([hit, rainOptions(hit, ctx), !!ctx.local, !!ctx.together]);
}
