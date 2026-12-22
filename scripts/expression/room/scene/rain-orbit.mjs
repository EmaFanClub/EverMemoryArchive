// Orbit nodes are internal and lazily materialized. Only the public presentation
// and a trail of stable ids cross into the shell; a click never supplies a cue.
import { resolveAction, confirmAction } from "./action-map.mjs";
import { liveInteraction, modeNames, patInputs } from "./touch.mjs";
import { handAction } from "./item-trips.mjs";
import { tripCommands } from "./places.mjs";
import { bookInput } from "./reading.mjs";
import { placeDOM } from "./place-bar.mjs";
import { inspect } from "./object-bar.mjs";
import { plots } from "./plant-layout.mjs";
import { linens } from "./laundry-model.mjs";
import { walks, WALK_KEYS } from "./goals.mjs";
import { locationOf, stack } from "./book-layout.mjs";
import { topBook } from "./loan.mjs";
import { contactState } from "./book-contact.mjs";
import { editions } from "./editions.mjs";
import { vinylSnapshot, primaryAction } from "./vinyl.mjs";
import { fireRecord } from "./vinyl-bar.mjs";
import { zones } from "./home.mjs";
import { hd0Shared, hd0SkillObject } from "../../../../packages/ema/src/worlds/hd0-actions.ts";
import { nightRole, personalNight, personalNightCue } from "./night-model.mjs";
import { visiting, ownCue, feedback, askResident } from "./visit-actions.mjs";
import { residentJob } from "./household-state.mjs";
import { remoteState, remoteAvailable } from "./remote.mjs";

const page = (name, ...items) => ({ name, items });
const node = (id, label, icon, run, scope = "") => ({ id, label, icon, run, scope });
const group = (id, label, icon, open) => ({ id, label, icon, open });
const draft = (id, label, text) => node(id, label, "talk", (p) => p.compose(text), "draft");
const control = (id, label, icon, key, value) => node(id, label, icon, () => inspect(key, value));
const cue = (id, label, icon, cmd, local = true) =>
  ({ ...node(id, label, icon, (p) => p.perform(cmd), local ? "local" : ""), cmd });
const mapped = (group, id, local = false, label) => {
  const a = resolveAction(group, id);
  if (!a || a.kind === "more") throw Error("Unknown orbit route " + group + "/" + id);
  return {
    ...node(
      id,
      label ?? a.title,
      a.icon,
      () =>
        confirmAction(group, id, {
          panel: inspect,
          walk: (who) => placeDOM.showFor(who),
          trip: (cmd) => tripCommands.push(cmd),
          reading: () => {
            bookInput.value = "toggleBook";
          },
        }),
      local ? "local" : "",
    ),
    source: group + "." + id, cmd: a.cue,
  };
};
const invitation = {
  read: "要不要一起看书？",
  game: "要一起玩一会儿游戏吗？",
  web: "一起看看 B 站吗？",
  tv: "我们去沙发上看电视，好吗？",
  wash: "要一起去洗漱吗？",
  sleep: "现在和我一起去睡觉，好吗？",
  sofa: "过来和我坐一会儿，好吗？",
  walk: "陪我走走，好吗？",
  hug: "可以抱抱我吗？",
  pat: "可以摸摸你的头吗？",
  kiss: "可以亲一下你的脸颊吗？",
};
const invite = (key) => draft("invite", "先问问她", invitation[key]);
function catalogue(s, card) {
  const hit = card.hit,
    me = s.activities?.actors?.[0],
    seat = s.places?.roles?.[0]?.seat;
  const visit = visiting(s);
  const local = !!(s.house?.local || s.rehearsal),
    partner = s.house?.affection || s.house?.pair || s.house?.readSeat || s.house?.joint;
  const reading = !!me?.book,
    bookID = me?.book?.id;
  const paused = me?.paused?.some((m) => m.id === "read"),
    a = s.daily;
  const talk = node("talk", "说句话", "talk", (p) => p.compose());
  const restore = node("restore", "回到实况", "rise", (p) => p.restore());
  const stop = node("stop", "停止配合", "stop", (p) => p.stop());
  const end = visit && s.house.joint ? stop :
    a ? cue("end", "结束活动", "stop", "life:end") : mapped("pair", "up", true);
  const mine = mapped("me", "up", false, "起身");
  const sit = { ...mapped("me", "sofa"), id: "mySofa" };
  const volume = reading
    ? cue("closeBook", "放回茶几", "book", "activity:put:0", false)
    : paused
      ? cue("resume", "取回续读", "book", "activity:resume:0:read")
      : cue("read", "拿起书", "book", "activity:take:0", false);
  const getWater = cue("fill", "去倒水", "cup", "prop:water:0");
  const waterBreak = reading
    ? cue(
        "break",
        "倒水再回",
        "cup",
        "activity:break:0" + (seat === "bed" && !s.library?.bins?.night?.length ? "" : ":table"),
      )
    : getWater;
  const contact = contactState(s, 0);
  const pages = group("pages", "读书", "book", () =>
    contact === "moving" || contact === "held"
      ? page("手里的书",
          contact === "held"
            ? cue("continue", "接着做", "book", "activity:continue:0", false)
            : cue("hold", "停在这里", "pause", "activity:hold:0", false),
          cue("cancel", "收手", "stop", "activity:cancel:0", false),
          talk, mapped("me", "carry", false, "展开书页"))
      : reading
      ? page(
          "书页",
          cue("next", "下一页", "book", "activity:next:0", false),
          cue("prev", "上一页", "book", "activity:prev:0", false),
          group("mark", "书签", "book", () =>
            page(
              "书签",
              cue("pin", "夹书签", "book", "activity:pin:0", false),
              cue("ribbon", "回书签", "book", "activity:ribbon:0", false),
              volume,
              mapped("me", "carry", false, "展开书页"),
            ),
          ),
          bedside,
        )
      : page("阅读", volume, mapped("room", "library"), invite("read"), mapped("me", "carry")),
  );
  const bedside = group("bedside", "放书与续读", "book", () =>
    reading
      ? page(
          "放下书",
          cue("night", "放床头柜", "book", "activity:pause:0:night"),
          cue("table", "放茶几", "book", "activity:pause:0:table"),
          waterBreak,
          volume,
        )
      : page("床头柜", volume, mapped("room", "nightstand"), getWater, mapped("room", "library")),
  );
  // Preserve the physical shelf authority: changing the room is never a
  // client-only folio command, and a reader's hands aren't a movable shelf.
  const bookIndex = hit.kind === "shelf" && Number.isInteger(hit.key) && editions[hit.key] ? hit.key : null;
  const movable =
    bookIndex !== null &&
    s.library &&
    s.house &&
    !local &&
    !s.library.loans?.includes(bookIndex) &&
    s.house.held !== bookIndex &&
    typeof globalThis[Symbol.for("HD0.shared.books")] === "function";
  const origin = movable ? locationOf(s.library, bookIndex) : null;
  // Visitor reading takes the top *table* book. Never translate a click on
  // another cover into reading that default book. Stage a physical move via
  // the existing shared gateway first; a later click can read it on arrival.
  const selectedBook=bookIndex!==null && s.library?.spines?.[bookIndex];
  const bookTop=selectedBook && stack(s.library,bookIndex).at(-1)===bookIndex;
  function physicalBook(){
    const blocked=message=>node("blocked",message,"book",()=>feedback(s,message));
    if(!selectedBook || s.library.loans?.includes(bookIndex) || s.house?.held===bookIndex)
      return blocked("这本书暂不可取");
    if(!bookTop)return blocked("先移开上面的书");
    if(s.itemTrip || s.library.job)return blocked("等手里的物品放稳");
    if(reading)return blocked("请先合上手里的书");
    if(topBook(s.library)===bookIndex){
      const lap=s.sofa?.pads?.find(p=>p.who===0&&p.at==="lap");
      if(lap)return cue("back","先把抱枕垫背","seat","sofa:back:0:"+lap.id);
      if(s.sofa?.pads?.some(p=>p.t<1&&(p.who===0||p.old===0)))return blocked("等抱枕放稳");
      const saved=me?.paused?.some(m=>m.id==="read" && m.summary?.volume===bookIndex);
      return saved ? cue("resume","取回这本书","book","activity:resume:0:read") :
        cue("read","拿起这本书","book","activity:take:0",false);
    }
    if(movable && origin!=="table")
      return node("toTable","取到茶几","book",()=>globalThis[Symbol.for("HD0.shared.books")](bookIndex,origin,"table"),"shared");
    return control("details","查看这本书","book","library",bookIndex);
  }
  const movingBook = group("bedside", "挪这本书", "book", () =>
    page(
      "挪这本书",
      ...Object.entries({
        sofa: "放沙发",
        table: "放茶几",
        night: "放床头柜",
        shelf: "放回书架",
        tray: "放取书托",
      })
        .filter(([k]) => k !== origin)
        .slice(0, 4)
        .map(([dest, label]) =>
          node(
            dest,
            label,
            "book",
            () => globalThis[Symbol.for("HD0.shared.books")](bookIndex, origin, dest),
            "shared",
          ),
        ),
    ),
  );
  const disc = s.vinyl ? vinylSnapshot(s) : null,
    play = disc && primaryAction(disc);
  const songs = group("songs", "听唱片", "disc", () =>
    page(
      "唱片",
      play
        ? node(play, { play: "继续播放", listen: "开始播放", pause: "暂停" }[play], play, () =>
            fireRecord(vinylSnapshot(s)),
          )
        : cue("power", disc?.power ? "关闭唱机" : "打开唱机", "disc", "vinyl:power"),
      draft("invite", "邀她听歌", "要和我一起听这首曲子吗？"),
      cue("listenHere", me?.listening ? "不再听" : "随身听", "disc", "activity:listen:0", false),
      mapped("room", "vinyl", false, "选片与音量"),
    ),
  );
  const places = (who) => {
    const spot = (id) => cue(id, walks[id].label, "walk", WALK_KEYS[who] + id, who !== 0);
    const room = (id, label, ...keys) => group(id, label, "walk", () => page(label, ...keys.map(spot)));
    return group("walk", ["我去哪里", "她去哪里", "一起走"][who], "walk", () =>
      page(
        "目的地",
        room("indoors", "房间", "Lounge", "Balcony", "Entry", "BedExit"),
        room("water", "水与洗漱", "Fridge", "Water", "Bath", "Vanity"),
        room("night", "浴室与床", "Shower", "Rinse", "VanityExit", "Bed"),
        mapped(["me", "fish", "pair"][who], "walk", false, "目的地详情"),
      ),
    );
  };
  const where = (who) =>
    group(who ? "pose" : "seats", who ? "她的站位" : "找个位置", "seat", () =>
      page(
        who ? "她的站位" : "坐在哪里",
        ...["sofa", "desk", "bed", "up"].map((id) => mapped(who ? "fish" : "me", id, !!who)),
      ),
    );
  const personal = group("personal", "我", "bag", () =>
    page(
      "我",
      where(0),
      pages,
      group("carry", "随身活动", "bag", () =>
        page("随身", songs, waterBreak, night, mapped("me", "carry", false, "随身详情")),
      ),
      places(0),
    ),
  );
  const pose = group("pose", "她的动作", "seat", () =>
    page("她的动作", where(1), places(1), mapped("fish", "carry"), local ? restore : talk),
  );
  const soloScreen = (id,title) => a?.id===id
    ? a.solo ? cue("end",id==="tv"?"结束电视":"结束上网","stop","life:end",false) : end
    : cue("solo",title,id==="web"?"screen":id,"personal:"+id,false);
  const tv = group("tv", "看电视", "tv", () =>
    page("电视", invite("tv"), visit ? soloScreen("tv","我看电视") : a?.id === "tv" ? end : mapped("pair", "tv", true, "一起看"), sit, sofa),
  );
  const game = group("game", "玩游戏", "game", () =>
    page(
      "游戏",
      visit && s.house.joint && a?.id==="game" ? stop : me?.task === "game"
        ? cue("finish", "退出游戏", "stop", "activity:task:0:idle", false)
        : cue("solo", "我来玩", "game", "myDesk", false),
      invite("game"),
      visit ? (me?.task === "game" ? cue("nextWorld","换个世界","game","nextWorld",false) : talk) : a?.id === "game" ? end : mapped("pair", "game", true, "一起玩"),
      mapped("me", "desk"),
    ),
  );
  const web = group("screen", "上网", "screen", () =>
    page(
      "上网",
      invite("web"),
      visit ? soloScreen("web","我上网") : a?.id === "web" ? end : mapped("pair", "web", true, "一起上网"),
      mapped("me", "desk"),
      talk,
    ),
  );
  const computer = group("computer", "电脑", "screen", () =>
    page("电脑", game, web, tv, mapped("me", "desk")),
  );
  const company = group("more", "一起做", "pair", () =>
    page(
      "一起",
      group("books", "共读与听歌", "book", () =>
        page("一起读", invite("read"), visit ? volume : mapped("pair", "read", true, "一起看书"), songs, pages),
      ),
      computer,
      group("relax", "相伴", "moon", () => page("相伴", sofa, night, people, partner ? stop : visit ? talk : end)),
      group("go", "一起走", "walk", () =>
        page("同行", invite("walk"), places(visit ? 0 : 2), visit ? sit : mapped("pair", "sofa", true), partner ? stop : visit ? talk : end),
      ),
    ),
  );
  // These are the same channel events as touch-bar. A running layer is retimed,
  // not restarted. No direct calls into IK or simulated input events.
  function modes(kind, cmd, label, live) {
    return page(
      label,
      ...Object.entries(modeNames).map(([mode, title]) =>
        node(
          mode,
          title,
          kind,
          () => patInputs.push(live ? { retime: cmd, mode } : { cmd, mode }),
          "local",
        ),
      ),
      live ? node("end", "停下", "stop", () => patInputs.push({ end: cmd }), "local") : invite(kind),
    );
  }
  function touch(kind, title) {
    const cmd = liveInteraction(s, kind);
    return group(kind, cmd ? title + "中" : title, kind, () => {
      if (cmd) {
        if (partner && !local)
          return page(
            title,
            stop,
            talk,
            invite(kind),
            node("history", "回看", "memory", (p) => p.history()),
          );
        return modes(kind, cmd, title, true);
      }
      if (kind === "hug") return modes(kind, "hug", title, false);
      const v = kind === "pat" ? "摸" : "亲";
      return page(
        title,
        invite(kind),
        ...["Her", "Me", "Both"].map((part, i) => {
          const direction = ["我" + v + "她", "她" + v + "我", "互相" + v + v][i];
          return group(part, direction, kind, () => modes(kind, kind + part, direction, false));
        }),
      );
    });
  }
  const people = visit && residentJob(s)?.[0]==="sleep" ? group("people","在她身边","moon",()=>
    page("她在休息",night,pages,songs,watch)) : visit ? group("people", "靠近她", "pair", () =>
    page("邀请", draft("hug","请她抱我",askResident.hug), draft("pat","请她摸头",askResident.pat),
      draft("kiss","请她亲我",askResident.kiss), partner ? stop : talk)) : group("people", "靠近她", "pair", () =>
    page(
      "互动",
      touch("hug", "抱抱"),
      touch("pat", "摸头"),
      touch("kiss", "亲脸颊"),
      partner ? stop : pose,
    ),
  );
  const lean = visit ? group("lean","在沙发坐", "seat", () =>
    page("靠坐",sit,mine,invite("sofa"),talk)) : group("lean", "坐近一点", "seat", () =>
    page(
      "靠坐",
      invite("sofa"),
      cue("lean", "靠在一起", "pair", "sofa:lean"),
      cue("apart", "各坐一边", "seat", "sofa:pair"),
      mapped("pair", "sofa", true),
    ),
  );
  const pillow = s.sofa?.pillow;
  const lap = visit ? group("lap","小憩与膝枕","moon",() =>
    page("小憩", me?.task==="nap" ? cue("rise","醒来","rise","activity:task:0:idle") : cue("nap","我打个盹","moon","activity:task:0:nap"),
      draft("askHer","请她靠过来","想靠在我腿上歇一会儿吗？"),draft("askMe","想靠在她身边","我可以枕在你腿上休息吗？"),sit)) : group("lap", "膝枕", "moon", () =>
    pillow
      ? page(
          "膝枕",
          cue("rise", "坐起来", "rise", "sofa:rise"),
          pillow.phase === "resting"
            ? group("stroke", "摸摸头", "pat", () =>
                page(
                  "摸头",
                  ...["once", "still", "stay", "stop"].map((mode) =>
                    cue(mode, modeNames[mode] ?? "收手", "pat", "sofa:pat:" + pillow.guest + ":" + mode),
                  ),
                ),
              )
            : talk,
          pages,
          songs,
        )
      : page(
          "膝枕",
          draft("invite", "先问问她", "要不要枕在我腿上休息一会儿？"),
          cue("her", "她枕着我", "moon", "sofa:pillow:1"),
          cue("me", "我枕着她", "moon", "sofa:pillow:0"),
          pages,
        ),
  );
  const pad =
    hit.kind === "pillow" && [0, 1].includes(hit.key)
      ? hit.key
      : (s.sofa?.pads?.find((p) => p.who === 0)?.id ?? 0);
  const cushion = group("pillow", "抱枕", "seat", () =>
    page(
      "抱枕",
      cue("hold", "抱在怀里", "seat", "sofa:lap:0:" + pad),
      cue("back", "垫在背后", "seat", "sofa:back:0:" + pad),
      visit ? draft("pass","递给她？","要我把抱枕递给你吗？") : cue("pass", "递给她", "pair", "sofa:give:0"),
      cue("put", "放回去", "seat", "sofa:put:0"),
    ),
  );
  const shared = s.sofa?.people?.every((p) => p.cover);
  const sheet = group("sheet", "抱枕与毯", "pillowShape", () =>
    page(
      "抱枕与毯",
      cushion,
      cue("cover", s.sofa?.people?.[0]?.cover ? "掀开毯子" : "盖上毯子", "moon", "sofa:cover:0"),
      visit ? draft("share","一起盖毯？","一起盖毯子吗？") : cue("share", shared ? "收起搭毯" : "一起盖毯", "pair", shared ? "sofa:fold" : "sofa:share"),
      mapped("room", "sofa", false, "沙发详情"),
    ),
  );
  const sofa = group("sofa", "沙发时光", "seat", () => page("沙发", lean, lap, sheet, pages));
  const role = nightRole(s, 0);
  // Derive the scope from the very same rule as localScene, never a
  // hard-coded rehearsal badge on an action that belongs to the visitor.
  const own = (id, label, icon, cmd) => cue(id, label, icon, cmd, !personalNightCue(s, cmd));
  const wake = own("wake", "早起洗漱", "cup", "activity:groom:0:morning");
  const bedtime = own("bedtime", "睡前洗漱", "moon", "activity:groom:0:bedtime");
  const wash = group("wash", "洗漱", "cup", () =>
    page(
      "洗漱",
      wake,
      bedtime,
      bath,
      role?.groom
        ? own("stop", "停止洗漱", "stop", "activity:stopGroom:0")
        : mapped("me", "carry", false, "作息详情"),
    ),
  );
  const bath = group("bath", "淋浴", "cup", () =>
    page(
      "淋浴",
      role?.id === "wash"
        ? cue("leave", "洗好了", "rise", "activity:leave:0")
        : cue("solo", "去洗澡", "cup", "activity:task:0:wash"),
      invite("wash"),
      visit ? wake : a?.id === "wash" ? end : mapped("pair", "wash", true, "一起洗漱"),
      bedtime,
    ),
  );
  const job = residentJob(s);
  const sleeping = job?.[0] === "sleep";
  const watch = node("quiet", "只看房间", "quiet", p => p.quiet());
  const night = group("rest", role?.id === "sleep" ? "休息中" : "睡觉", "moon", () => {
    if (role?.id === "sleep") {
      return page(
        "休息",
        own("leave", role.phase === "going" ? "先不睡了" : "轻轻起床", "rise", "activity:leave:0"),
        own("water", "倒水再回", "cup", "activity:break:0"),
        wake,
        partner ? stop : personalNight(s) ? watch : s.house?.local ? restore : end,
      );
    }
    if ((visit && !local) || personalNight(s)) {
      // A sleep already in progress is neither a joint command nor a
      // request. Lie down on the free side; leave her own clock running.
      const edge = seat === "bed"
        ? cue("rise", "离开床边", "rise", "walkOut", false)
        : cue("bedSeat", "坐在床边", "seat", "myBedSeat", false);
      return page(
        sleeping ? "她在休息" : "就寝",
        own("alone", sleeping ? "在她身边睡" : "我先睡", "moon", "activity:task:0:sleep"),
        sleeping || job === undefined ? watch : draft("invite", "邀她一起睡", invitation.sleep),
        edge,
        wash,
      );
    }
    return page(
      "就寝",
      cue("alone", "我先睡", "moon", "activity:task:0:sleep"),
      s.house?.local ? restore : s.house ? watch : invite("sleep"),
      a?.id === "sleep" ? end : mapped("pair", "sleep", true, "一起睡"),
      wash,
    );
  });
  // Four spokes throughout. Only a typed capability projected by the live
  // writer may become a real action; rehearsal never falls through to it.
  const home = !local && s.house?.objectsGranted && s.house.dwelling;
  const live = visit && home?.visitor && home?.cups && s.now-s.house.receivedAt<=32;
  const labels = { brew:"给自己泡茶", drink:"喝一口", refill:"给她续杯",
    climate:"开空调", climate_off:"关空调", cook:"做饭", meal:"吃我的这份", clear:home?.plates?.every(x=>x===1)?"撤下整餐":"收空碗",
    laundry:"晾毛巾", collect:"收毛巾", lamp_bright:"调亮", lamp_dim:"调暗", lamp_off:"关灯",
    curtain_open:"拉开", curtain_close:"合上", curtain_auto:"随天光" };
  function edges(targets,icon){
    if(!live)return [];
    return hd0Shared.filter(d => home.visitor.includes(d.id) &&
      targets.includes(hd0SkillObject(d.id)?.id)).map(({id,label}) =>
        node(id, labels[id] ?? ({check:"看看土壤",water:"浇水",wipe:"擦叶"})[id.split("_")[0]] ?? label,
          icon, p => p.serve({skill:id,revision:s.house.revision,serial:home.rev}), "world"));
  }
  function projected(name,targets,icon,legacy,extras=[]){
    if(!visit)return legacy;
    const actions=edges(targets,icon);
    const fillers=[...extras,talk,node("backlog","对话回顾","memory",p=>p.history()),
      node("still","静静看看","quiet",p=>p.quiet())];
    const state = node("state",live ? "暂时不可用" : "物件未同步",icon,()=>
      feedback(s,live ? "这件物品现在没有可做的操作" : "还没同步这件物品，请稍后再试"));
    return page(name,...[...(actions.length ? actions : [state]),...fillers,mine].slice(0,4));
  }
  const decorate=(item,targets,extras=[])=>!live&&!visit?item:{...item,open:()=>{
    const old=item.open();
    return projected(old.name,targets,item.icon,old,extras);
  }};
  const teaState = s.tea;
  const suspended = (kind, what) => page(what+"已暂停",
    cue("stow","收好"+what,"home",kind+":stow",false), talk);
  const teaDemo = group("tea", teaState?.phase === "served" ? "喝茶" : "烧水泡茶", "cup", () => {
    const details = mapped("chores", "tea", false, "看茶壶");
    if (!teaState)
      return page(
        "泡茶",
        cue("brew", "我来泡", "cup", "tea:brew:0"),
        draft("invite", "邀她喝茶", "我想泡两杯茶，要一起喝吗？"),
        cue("guest", "她来泡", "pair", "tea:brew:1"),
        details,
      );
    if (teaState.phase === "served")
      return page(
        "喝茶",
        cue("sip", "喝一口", "cup", "tea:sip:0"),
        cue("both", "一起喝", "pair", "tea:sip:both"),
        cue("clear", "收茶具", "home", "tea:clear"),
        details,
      );
    return page(
      "烧水",
      teaState.stopped
        ? cue("resume", "继续", "cup", "tea:resume")
        : cue("pause", "暂停", "pause", "tea:pause"),
      details,
      talk,
      pages,
    );
  });
  const tea = visit && teaState?.stopped ? group("tea","收茶具","cup",()=>suspended("tea","茶具"))
    : !visit && !live ? teaDemo : group("tea","茶具","cup",()=>
    projected(live ? "我 "+home.cups[0]+" · 她 "+home.cups[1]+" ml" : "茶具",["tea"],"cup",teaDemo.open(),
      [draft("invite","邀她喝茶","要一起喝杯茶吗？")]));
  const m = s.meal,
    clean = m?.cleanup;
  const mealDemo = group(
    "meal",
    m?.phase === "done" && clean?.phase !== "clean" ? "餐后清理" : "做饭与吃饭",
    "meal",
    () => {
      const details = mapped("chores", "meal", false, "餐食详情");
      if (!m || clean?.phase === "clean")
        return page(
          "做饭",
          cue("cook", "我做饭", "meal", "meal:cook:0"),
          draft("invite", "问问她", "一起吃饭吗？"),
          cue("guest", "她做饭", "pair", "meal:cook:1"),
          details,
        );
      if (m.phase === "done" && !clean)
        return page(
          "收拾",
          cue("wash", "我来洗碗", "cup", "meal:wash:0"),
          cue("team", "一起收拾", "pair", "meal:team:0"),
          cue("guest", "她洗碗", "cup", "meal:wash:1"),
          details,
        );
      if (m.phase === "eat" && !m.stopped)
        return page(
          "吃饭",
          m.auto
            ? cue("slow", "慢慢吃", "pause", "meal:slow")
            : cue("bite", "吃一口", "meal", "meal:bite:0"),
          !m.auto ? cue("auto", "接着吃", "meal", "meal:auto") : talk,
          tea,
          details,
        );
      return page(
        "餐食",
        (clean ?? m).stopped
          ? cue("resume", "继续", "meal", "meal:resume")
          : cue("pause", "暂停", "pause", "meal:pause"),
        details,
        talk,
        tea,
      );
    },
  );
  const myMealReady=live&&home.visitor.includes("meal");
  const meal=visit&&m?.stopped&&!clean?group("meal","收餐具","meal",()=>suspended("meal","餐具"))
    : !visit&&!live?mealDemo:group("meal",myMealReady?"我的饭好了":"餐桌与做饭","meal",()=>{
    const labels=["已收","有饭","吃好了"];
    const title=live&&home.plates?"我 · "+labels[home.plates[0]]+"　她 · "+labels[home.plates[1]]:"做饭与吃饭";
    return projected(title,["stove","dishes","sink"],"meal",mealDemo.open(),
      [draft("invite","问问她","一起吃饭吗？")]);
  });
  const key = hit.kind === "home" ? String(hit.key).split(":")[1] : null;
  const potDemo = (p) =>
    page(
      p.name,
      ...["care", "check", "water", "wipe"].map((op, i) =>
        cue(op, ["照顾这盆", "看看土壤", "浇水", "擦叶"][i], "plant", "plant:" + op + ":0:" + p.id),
      ),
    );
  const potSection = p=>projected(p.name,["plant."+p.id],"plant",potDemo(p));
  const pot = plots.find((p) => p.id === key);
  const plants = group("plants", "照料植物", "plant", () =>
    s.plants?.job
      ? page(
          "照料",
          s.plants.job.phase === "held"
            ? cue("giveBack", "放回水壶", "cup", "plant:return")
            : cue("stop", "暂停照料", "stop", "plant:stop"),
          mapped("chores", "plant", false, "植物详情"),
          talk,
          pages,
        )
      : pot
        ? potSection(pot)
        : page("绿植", ...plots.map((p) => group(p.id, p.where + p.name, "plant", () => potSection(p)))),
  );
  function laundryFor(item) {
    const current = s.laundry?.items?.[item.id];
    const hanging = current?.at === "line";
    const pending = s.laundry?.job;
    if (visit && item.id === "towel")
      return projected("共享白毛巾", ["rack"], "home", null, [mapped("me", "walk")]);
    const detail = { ...mapped("chores", "laundry", false, "晾晒详情"),
      run: () => inspect("home", "laundry:" + item.id) };
    return page(
      item.name,
      pending
        ? pending.phase === "held"
          ? cue("retry", "再试放回", "home", "laundry:retry", !visit)
          : cue("stop", "停下洗晒", "stop", "laundry:stop", !visit)
        : hanging
          ? current.wet > 0
            ? node("drying", "晾晒中", "air",
                () => feedback(s, "湿度 " + Math.ceil(current.wet * 100) + "% · 还没干透，再晾一会儿"))
            : cue("collect", "收下叠好", "home", "laundry:collect:0:" + item.id)
          : cue("wash", item.id === "shirt" ? "洗衣服并晾上" : "洗好晾上", "cup", "laundry:wash:0:" + item.id),
      hanging
        ? cue("air", s.laundry.air ? "正常通风" : "加强通风", "air", "laundry:air")
        : item.use ? cue("use", item.use, "home", "laundry:use:0:" + item.id)
          : cue("hang", "直接晾晒", "home", "laundry:hang:0:" + item.id),
      detail,
      mapped("me", "walk"),
    );
  }
  const linenItem = hit.kind === "home" && String(hit.key).startsWith("laundry:")
    ? linens.find((p) => p.id === key) : null;
  const laundryList = () => page("洗晒", ...linens.map(p => group(p.id,
    p.id === "shirt" ? "衣服 · 短袖" : p.name, "home", () => laundryFor(p))));
  const linen = group("linen", "洗晒衣物", "home", () =>
    linenItem ? laundryFor(linenItem) : laundryList());
  const living = group("living", "做家务", "cup", () => page("日常", tea, meal, plants, linen));
  const drapeDemo = group("drape", "拉窗帘", "moon", () =>
    page(
      "窗帘",
      ...["open", "half", "closed", "auto"].map((op, i) =>
        cue(op, ["拉开", "半开", "合上", "随天色"][i], "moon", "home:curtain:" + op),
      ),
    ),
  );
  const drape=decorate(drapeDemo,["curtain"]);
  const airDemo = group("air", "空调", "air", () => {
    const c = s.climate;
    const set = (id, label, delta) =>
      cue(
        id,
        label,
        "air",
        [
          "climate",
          "apply",
          0,
          c?.mode ?? "cool",
          Math.max(18, Math.min(30, (c?.setting ?? 25) + delta)),
          c?.fan ?? "auto",
          c?.wind ?? "swing",
          c?.timer ?? 0,
        ].join(":"),
      );
    return page(
      "空调",
      c?.job
        ? cue("stop", "停止", "stop", "climate:stop")
        : c?.power
          ? cue("off", "关机", "stop", "climate:off:0")
          : set("on", "开机", 0),
      set("down", "调低一度", -1),
      set("up", "调高一度", 1),
      mapped("space", "climate", false, "空调详情"),
    );
  });
  const air=decorate(airDemo,["cooler"]);
  const nightLamp = group("night", "床头灯", "light", () =>
    page(
      "床头灯",
      cue("left", "左灯", "light", "prop:lamp:0", false),
      cue("right", "右灯", "light", "prop:lamp:1", false),
      night,
      mapped("room", "nightstand"),
    ),
  );
  const zone =
    hit.kind === "light" && Object.hasOwn(zones, hit.key)
      ? hit.key
      : ({ kitchen: "kitchen", shower: "bath", basin: "bath", balcony: "balcony" }[hit.kind] ?? "floor");
  const lightsDemo = group("lights", "调灯光", "light", () =>
    page(
      zones[zone][0],
      ...[0, 1, 2].map((k) =>
        cue("level" + k, k ? zones[zone][k] : "熄灯", "light", "home:light:" + zone + ":" + k, false),
      ),
      mapped("space", "lights", false, "全屋灯光"),
    ),
  );
  const lights=zone==="floor"?decorate(lightsDemo,["lamp"]):lightsDemo;
  const sky = mapped("space", "reality", false, "天气与时间");
  const space = group("space", "居住环境", "moon", () => page("环境", lights, drape, air, sky));
  const things = group("things", "家里", "home", () =>
    page(
      "家里",
      living,
      group("kitchen", "厨房与水", "cup", () =>
        page("厨房", getWater, mapped("chores", "memo"), mapped("chores", "water"), meal),
      ),
      group("station", "起居", "seat", () =>
        page(
          "起居",
          sofa,
          bedside,
          computer,
          group("books", "书与唱片", "book", () =>
            page(
              "书与唱片",
              mapped("room", "library"),
              songs,
              pages,
              mapped("chores", "plant", false, "植物详情"),
            ),
          ),
        ),
      ),
      space,
    ),
  );
  const quick = hit.kind==="resident" && edges(["tea"],"cup").find(a=>a.id==="refill");
  // A picked dish is not the kitchen menu. In particular her portion
  // cannot become "eat mine" or "clear the whole meal" by ID coincidence.
  function portion(){
    const slot=hit.slot, plate=home?.plates?.[slot];
    const skill=plate===2 ? "clear" : plate===1 && slot===0 ? "meal" : null;
    if(live && skill && home.visitor.includes(skill))
      return node(skill,labels[skill],"meal",p=>p.serve({
        skill,slot,revision:s.house.revision,serial:home.rev,
      }),"world");
    const note=!live ? "餐具未同步" : !plate ? "这只碗已收走" :
      !skill ? "这是她的饭" : "这只碗暂不可用";
    return node("portion",note,"meal",()=>feedback(s,note));
  }
  const remote=remoteState(s);
  function remoteControl(){
    const label=remote.phase==="putting" ? "正在放回" : remote.phase==="taking" ? "取消拿取" :
      remote.phase==="held" ? "放回遥控器" : a?.id==="tv" ? "拿起遥控器" : "拿遥控器看电视";
    return node("control",label,"tv",p=>{
      if(remote.phase==="putting")return feedback(s,"遥控器正在放回茶几");
      if(remote.phase==="rest" && (!remoteAvailable(s) || (a && a.id!=="tv")))
        return feedback(s,"先结束手头的活动，再拿遥控器");
      if(!a) p.perform("personal:tv");
      if(s.daily?.id==="tv")p.perform("life:press");
    });
  }
  const replacements = {
    ...(linenItem ? { linenNow: laundryFor(linenItem).items[0] } : {}),
    ...(hit.kind==="pillow" && hit.key!==2 && visit && a?.id==="tv" && a.solo ? {
      // The viewing session owns the hands. Offer its actual exit, not
      // pillow commands which sofaLocked would swallow without feedback.
      pillow:soloScreen("tv"),
      padBack:remoteControl(),
      padReturn:tv,
    } : hit.kind==="pillow" && hit.key!==2 ? {
      pillow:cue("hold","抱在怀里","seat","sofa:lap:0:"+pad),
      padBack:cue("back","垫在背后","seat","sofa:back:0:"+pad),
      padReturn:s.sofa?.pads?.[pad]?.who===0
        ? cue("put","放回去","seat","sofa:put:0")
        : node("padState",s.sofa?.pads?.[pad]?.who===1?"她正在用":"已在沙发上","seat",
          ()=>feedback(s,"这只抱枕不在你手里")),
    } : {pillow:cushion}),
    ...(bookIndex!==null ? {
      shelf:physicalBook(),
      thisVolume:control("thisVolume","书籍详情","book","library",bookIndex),
    } : {}),
    decoration:node("decoration","床头摆书","book",()=>feedback(s,"这是摆设。想读书，可以从书架挑一本。")),
    ...(hit.kind==="dish"?{portion:portion()}:{}),
    ...(hit.kind==="remote"?{control:remoteControl()}:{}),
    handset:node("handset",hit.held?"她正在使用":s.itemTrip?.hand==="phone"?"放回手机":"拿起手机","quiet",
      ()=>hit.held?feedback(s,"她正在用自己的手机"):handAction(s,"phone")),
    mug:node("mug","喝一口咖啡","cup",()=>handAction(s,hit.key==="desk"?"desk":"table")),
    ...(quick ? {memory:quick}:{}),
    ...(myMealReady&&hit.kind==="sofa"?{quiet:edges(["dishes"],"meal")[0]}:{}),
    pages,
    walk: places(0),
    personal,
    people,
    more: company,
    things,
    living,
    sofa,
    sheet,
    lean,
    bedside: movable ? movingBook : bedside,
    songs,
    deskSeat: cue("deskSeat", "坐到桌前", "seat", "myDeskSeat", false),
    bedSeat: cue("bedSeat", "坐到床边", "seat", "myBedSeat", false),
    tv,
    game,
    computer,
    screen: web,
    rest: night,
    wash,
    bath,
    wake,
    bedtime,
    tea,
    meal:hit.kind==="dish" ? {...meal,id:"mealMenu"} : meal,
    linen,
    plants,
    space,
    drape,
    air,
    lights,
    memo: mapped("chores", "memo"),
    sky: { ...sky, id: "sky" },
    fill: getWater,
    night: nightLamp,
    balcony: cue("balcony", "去阳台", "walk", "myBalcony", false),
  };
  return {
    page: page(
      card.name,
      ...card.choices.map(
        (item) =>
          replacements[item.id] ?? {
            ...item,
            base: true,
            scope: ["ask", "invite"].includes(item.id)
              ? "draft"
              : !visit && ["put", "take", "sip"].includes(item.id)
                ? "local"
                : "",
          },
      ),
    ),
    // Never use raw page content or private room data as UI keys.
    guard: [
      local, visit, sleeping,
      !!partner,
      live ? [home.rev,s.house.revision] : null,
      seat,
      bookID, contact,
      me?.task,
      origin,
      bookIndex!==null ? [s.house?.layout,bookTop,s.library && topBook(s.library)] : null,
      hit.kind==="pillow" ? s.sofa?.pads?.map(p=>[p.who,p.at,p.t<1]) : null,
      disc?.selected,
      disc?.side,
      pillow?.guest,
      pillow?.phase,
      a?.id,
      ["phone","coffee"].includes(hit.kind)?s.itemTrip?.claim.id:null,
      hit.kind==="remote" || hit.kind==="pillow" && a?.id==="tv"
        ? [remote.phase,a?.serial,remoteAvailable(s)] : null,
      role?.id,
      liveInteraction(s, "hug"),
      liveInteraction(s, "pat"),
      liveInteraction(s, "kiss"),
    ],
  };
}
function walk(s, card, trail) {
  if (!Array.isArray(trail) || trail.length > 9) return;
  const tree = catalogue(s, card);
  let sheet = tree.page;
  for (const id of trail) {
    const item = sheet.items.find((it) => it.id === id);
    if (!item?.open) return;
    sheet = item.open();
  }
  // Recheck the same visible spokes on dispatch, including old menu paths.
  if (visiting(s)) {
    const asleep = residentJob(s)?.[0] === "sleep";
    sheet = { ...sheet, items:sheet.items.map(item => {
      if (item.scope === "local" && (ownCue(item.cmd) || personalNightCue(s,item.cmd)))
        return { ...item, scope:"" };
      if (item.scope === "local" || (asleep && item.scope === "draft"))
        return node(item.id, asleep ? "她在休息" : "说句话", asleep ? "quiet" : "talk",
          p => asleep ? p.quiet() : p.compose());
      return item;
    }) };
  }
  const choices = sheet.items.map(({ id, label, icon, open, scope, source }) => ({
    id,
    label,
    icon,
    branch: !!open,
    scope,
    source: source ?? { living: "room.chores", space: "room.space" }[id],
  }));
  const token = JSON.stringify([card.token, trail, tree.guard, sheet.name, choices]);
  return { sheet, view: { name: sheet.name, choices, token } };
}
export function expandRain(s, card, trail = []) {
  return walk(s, card, trail)?.view;
}
export function dispatchOrbit(s, card, trail, id, expected, ports, useBase) {
  const next = walk(s, card, trail);
  if (!next || next.view.token !== expected) return false;
  const choice = next.sheet.items.find((v) => v.id === id);
  if (!choice || choice.open) return false;
  if (choice.base) return useBase(s, card, id, ports);
  choice.run(ports);
  return true;
}
