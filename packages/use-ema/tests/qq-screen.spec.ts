import { expect, it, vi } from "vitest";
import { tmpdir } from "node:os";
import { routePin } from "../src/services/qq-delivery.mjs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { actorDigest, sharedRoute, type EmaGlobalConfig, type EmaInput } from "@prism-shadow/EverMemoryArchive";
import type { ActorPort } from "../src/services/actor-host.js";
import { responseAccess } from "../src/services/inbox-receipts.js";
import { readQQScreen } from "../src/services/qq-screen.js";
import { contactFor } from "../src/services/shared-turn.js";

const id = "offline", channel = "qqbot:group:groupLink";
function config(personasDir:string) {
  return {
    personasDir,
    activities: { personas: { [id]: { world: "qqbot", channelId: channel, allowRouteDrift: false } } },
    world: { bindings: { qqbot: id }, qqbot: {
      appId: "example", defaultPersona: id, observerBotUserId: "system",
      observerGroups: ["group"], observerGroupMap: { groupLink: "group" }, observerUserMap: { official: "visitor" },
    } },
  } as unknown as EmaGlobalConfig;
}

function managed(dir:string){
    const role=join(dir,id), root=join(dir,"spaces"), key=actorDigest(role), space=join(root,key);
    const actors={status:()=>({state:"online" as const}),space:()=>root,port:()=>undefined,ownsClock:()=>true};
    const cfg=config(dir), begin=Date.now()-1000;
    const grant={v:1,key,actor:id,project:"default_project",space:"studio:chat",source:actorDigest(join(dir,"state"))};
    mkdirSync(role);
    mkdirSync(space,{recursive:true,mode:0o700});
    const write=(file:string,data:object)=>writeFileSync(join(space,file),JSON.stringify(data),{mode:0o600});
    write("grant.json",grant);
    write("shared-access.json",{...grant,route:sharedRoute(contactFor("qqbot",channel,id,cfg)!),since:begin-1});
    return {role,space,actors,cfg,begin,grant,write};
}

it("reuses the live QQ device or the first World offer without requiring an actor choice",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"ema-reply-"));
  try {
    const {role,actors,cfg,begin,grant,write}=managed(dir);
    const publish=(media:readonly string[],device?:object)=>write("experience.json",{...grant,at:begin,current:{},writer:true,media,device});
    const phases:string[]=[];
    const port={directory:role,source:grant.source,async world(request:object){
      const {via,phase}=(request as {session:{via:string;phase:string}}).session;
      const device={world:"qqbot",via,phase,begin,until:begin+33000};
      phases.push(via+":"+phase);
      publish([],device); // Opening and using the device occupies it.
      return {ok:true,delay:0,device};
    }} as ActorPort;
    const access=responseAccess(()=>({personaId:id,latestCfg:cfg}),dir,{...actors,port:()=>port});
    const gate=access.bind("qqbot");
    const start=()=>access.begin(id,[{id:"sample",world:"qqbot",partId:channel,
      sender:{id:"official",name:"Fixture"},content:"你好",timestamp:begin}],vi.fn());
    const held={world:"qqbot",via:"computer",phase:"posted",begin,until:begin+26000};
    for(const [media,device,expected] of [
      [["phone","computer"],undefined,"phone"],
      [["computer","phone"],undefined,"computer"],
      [["phone","computer"],held,"computer"],
      [["phone"],held,"phone"],
      [["phone","computer"],{...held,until:begin+1},"phone"],
    ] as const){
      publish(media,device);
      const turn=start();
      expect(turn.canReply).toBe(true);
      expect(turn.hint).not.toMatch(/via|phone|computer|QQ 设备|mcp__ema/);
      const action=await gate.prepare(channel,true);
      expect(gate.available(channel)&&action.valid()).toBe(true);
      expect(phases).toEqual([expected+":opening",expected+":active"]);
      await action.posted();
      expect(phases.pop()).toBe(expected+":posted");
      phases.length=0;
      turn.close();
      expect(action.valid()).toBe(false);
    }
    publish(["phone"]);
    const turn=start();
    await expect(gate.prepare(channel,false)).rejects.toThrow("open window");
    await expect(gate.prepare(channel,true,"computer")).rejects.toThrow("No available reply device");
    publish([],held);
    await expect(gate.prepare(channel,true)).rejects.toThrow("No available reply device");
    turn.close();
    const busy=start();
    expect(busy.canReply).toBe(false);
    await expect(gate.prepare(channel,true)).rejects.toThrow("No available reply device");
    expect(phases).toEqual([]);
    busy.close();
  } finally {rmSync(dir,{recursive:true,force:true});}
});

it("the plugin reads the managed device from this actor's grant, not an installed script",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"ema-screen-"));
  try {
    const {space,actors,cfg,begin,grant,write}=managed(dir);
    write("experience.json",{...grant,at:begin,device:{world:"qqbot",via:"phone",phase:"active",begin,until:begin+33000}});
    const live={configured:true,gatewayState:"ready",appId:"example",defaultPersona:id};
    const page={world:"qqbot",channelId:channel,items:[]};
    const read=vi.fn(async (uri:string)=>uri.endsWith("/status")?live:page);
    const input={id,via:"phone",begin,pin:routePin(id,"example",channel,"group")};
    const screen=()=>readQQScreen(()=>cfg,input,read,actors);
    expect(await readQQScreen(()=>cfg,{...input,pin:"wrong"},read,actors)).toEqual({ok:false});
    expect(read).not.toHaveBeenCalled();
    expect(await screen()).toEqual({ok:true,via:"phone",begin,rows:[]});
    expect(read.mock.calls.map(([path])=>path)).toEqual(["/world/qqbot/status","/world/qqbot/channels/"+encodeURIComponent(channel)+"/items?limit=30"]);
    live.appId="other";
    expect(await screen()).toEqual({ok:false});
    live.appId="example";
    read.mockImplementationOnce(async()=>{unlinkSync(join(space,"shared-access.json"));return live;});
    expect(await screen()).toEqual({ok:false});
    expect(read).toHaveBeenCalledTimes(4);
  } finally {rmSync(dir,{recursive:true,force:true});}
});

// A real single writer and AF_UNIX gate, but no model, gateway, network or user data.
it.skipIf(process.platform !== "linux")("reads the bound QQ conversation only on the acknowledged physical device", async () => {
  const home = mkdtempSync("/tmp/ema-qq-");
  vi.stubEnv("HOME", home);
  const personasDir = join(home, ".penguin/data/projects/default_project/agents/system_agent/app/data/ema/fixtures");
  const dir = join(personasDir, id), state = join(home, ".local/share/ema-offline-life/state");
  const key = actorDigest(dir), space = join(home, ".local/share/ema/actor-spaces", key);
  const shared = join(space, "shared-access.json");
  const cfg = config(personasDir);
  try {
    mkdirSync(dir, { recursive: true });
    mkdirSync(space, { recursive: true, mode: 0o700 });
    const grant = { v: 1, key, actor: id, project: "default_project", space: "studio:chat", source: actorDigest(state) };
    const route = contactFor("qqbot", channel, id, cfg)!;
    const since = Date.now() - 5000;
    writeFileSync(join(space, "grant.json"), JSON.stringify(grant), { mode: 0o600 });
    writeFileSync(shared, JSON.stringify({ ...grant, route: sharedRoute(route), since, offset: 480, activities: ["read"] }),
      { mode: 0o600 });
    const proc = spawn(process.execPath, ["--no-warnings", "--import", "../tests/resolve.mjs", "../tests/writer.mjs"], {
      cwd: fileURLToPath(new URL("../../ema/runtime/actor/", import.meta.url)),
      env: { HOME: home },
    });
    const exit = once(proc, "exit");
    let errors = "";
    proc.stderr.on("data", data => { errors += data; });
    try {
      await Promise.race([once(proc.stdout, "data"), exit.then(() => { throw Error(errors); })]);
      const snapshot = () => JSON.parse(readFileSync(join(space, "experience.json"), "utf8"));
      const body = () => JSON.parse(readFileSync(join(state, "now.json"), "utf8"));
      expect(snapshot().current.place).toBe("sofaWindow");
      const peer: EmaInput = { id: "fake-input", world: "qqbot", partId: channel,
        sender: { id: "official", name: "Fixture" }, content: "花开了吗？", timestamp: Date.now() };
      const access = responseAccess(() => ({ personaId: id, latestCfg: cfg }), personasDir);
      const port = access.bind("qqbot");
      const phone = vi.fn();
      const mixed = access.begin(id, [peer,{...peer,sender:{id:"unbound",name:"stranger"}}], phone);
      expect(mixed.hint).toBe("");
      expect(access.begin(id,[{...peer,metadata:{targetPersona:"other"}}],phone).hint).toBe("");
      expect(access.begin(id,[{...peer,partId:"qqbot:group:elsewhere"}],phone).hint).toBe("");
      const turn = access.begin(id, [peer], phone);
      expect(turn.hint).toContain("正在休息");
      expect(turn.hint).toContain("不是镜头画面");
      expect(turn.hint).not.toMatch(/sofaWindow|沙发|Synthetic|Fixture|花开了吗/);
      expect(turn.canReply).toBe(true);
      expect(turn.hint).not.toMatch(/via|phone|computer|QQ 设备|mcp__ema/);
      const before = Date.now();
      const [lease] = await Promise.all([
        port.prepare(channel, true, "computer"),
        vi.waitFor(() => {
          expect(snapshot().device).toMatchObject({ world: "qqbot", via: "computer", phase: "opening" });
          expect(snapshot().current.place).toBe("sofaWindow");
        }, { timeout: 2300, interval: 30 }),
      ]);
      expect(Date.now() - before).toBeGreaterThanOrEqual(3000);
      expect(lease.valid()).toBe(true);
      expect(snapshot().current.place).toBe("desk");
      const { begin } = snapshot().device;
      expect(body().home.device).toMatchObject({ world: "qqbot", via: "computer", phase: "active", begin });
      await lease.posted();
      turn.close();
      expect(lease.valid()).toBe(false);
      expect(phone).not.toHaveBeenCalled();
      expect(body().home.device).toEqual(snapshot().device);
      expect(snapshot().device).toMatchObject({ begin, phase: "posted" });

      const own: EmaInput = { ...peer, id: "fake-ack", sender: { id: "bot:example", name: "Fixture" },
        metadata: { direction: "outbound" }, timestamp: Date.now(), content: "开了一朵。" };
      const request = { id, via: "computer" as const, begin };
      const items: EmaInput[] = [
        own, { ...own, id: "draft", metadata: { direction: "outbound", draft: true } },
        { ...peer, id: "expired", timestamp: since - 1 }, { ...peer, id: "wrong-channel", partId: channel + "-other" },
        { ...peer, id: "unbound", sender: { id: "stranger", name: "Fixture" } },
        { ...own, id: "echo", metadata: {} }, { ...peer, id: "recalled", metadata: { recalled: true } },
        peer, peer,
      ];
      const live = { configured:true, gatewayState:"ready", defaultPersona:id, appId:"example" };
      const read = vi.fn(async (uri: string) => uri.endsWith("/status") ? live : { world: "qqbot", channelId: channel, items });
      expect(await readQQScreen(()=>cfg, request, read)).toEqual({
        ok: true, via: "computer", begin, rows: [
          { side: "peer", at: peer.timestamp, text: peer.content },
          { side: "self", at: own.timestamp, text: own.content },
        ],
      });
      expect(read).toHaveBeenCalledTimes(2);
      expect(read.mock.calls[1][0]).toBe("/world/qqbot/channels/" + encodeURIComponent(channel) + "/items?limit=30");
      expect(await readQQScreen(()=>cfg, { ...request, via: "phone" }, read)).toEqual({ ok: false });
      expect(await readQQScreen(()=>cfg, { ...request, begin: begin - 1 }, read)).toEqual({ ok: false });
      expect(await readQQScreen(()=>cfg, { ...request, channel }, read)).toEqual({ ok: false });
      // Revoke during the read. Already-returned rows cannot escape the old binding.
      expect(await readQQScreen(()=>cfg, request, async uri => {
        if (uri.endsWith("/status")) return live;
        unlinkSync(shared);
        return { world: "qqbot", channelId: channel, items };
      })).toEqual({ ok: false });
      expect(() => readFileSync(shared)).toThrow();
      expect(await readQQScreen(()=>cfg, request, read)).toEqual({ ok: false });
      expect(read).toHaveBeenCalledTimes(2);
    } finally {
      proc.kill();
      await exit;
    }
  } finally {
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  }
}, 15000);
