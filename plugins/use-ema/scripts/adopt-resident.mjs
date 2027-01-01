// One-time, offline transfer of a provisioned resident. Never import a persona,
// create a grant, start a turn, or guess an identity from a directory name.
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual as equal } from "node:util";
import { parse } from "smol-toml";
import { ActorReader } from "@prism-shadow/ema-transcript/reader.js";
import { restorableClock } from "@prism-shadow/ema-cognition/attention.js";
import { acquireRuntimeLease, readRuntimeCheckpoint } from "@prism-shadow/ema-penguin/runtime-lease.js";
import { actorBinding } from "../src/services/actor-binding.ts";
import { installation } from "../../ema-world-room-hd0/resident/identity.ts";
import { digest, owned, read } from "../../ema-world-room-hd0/resident/io.ts";
import { worldCheckpoint } from "../../ema-world-room-hd0/runtime/checkpoint.mjs";
import { installedLibrary } from "../../ema-world-room-hd0/runtime/reading-habitat.mjs";
import { Scene } from "../../ema-world-room-hd0/runtime/scene.mjs";

const root = homedir();
const project = join(root, ".penguin/data/projects/default_project");
const app = join(project, "agents/system_agent/app/data/ema");
const share = join(root, ".local/share");
const toml = file => parse(readFileSync(file, "utf8"));
function check(value, reason) { if (!value) throw new Error(reason); }

function residentPaths(resident, id) {
  check(/^ema-[a-z0-9]+(?:-[a-z0-9]+)*-life$/.test(resident), "resident");
  const code = join(share, resident, "current/life");
  const residentId = installation(code);
  check(residentId.installed && residentId.actor === id, "installation");
  const home = join(share, resident, "state"), role = join(root, residentId.persona);
  const cfg = toml(join(app, "config.toml")), agentId = id.replaceAll("-", "_");
  const agent = join(project, "agents", agentId, "agent_state");
  check(home === join(root, residentId.state) && role === join(cfg.personas_dir, id) &&
    cfg.app_data_dir === project && toml(join(role, "persona.toml")).persona.id === id &&
    !["default_agent","system_agent"].includes(agentId) && lstatSync(join(agent, "system_config.yaml")).isFile() &&
    lstatSync(join(agent, "skills/ema-world/SKILL.md")).isFile() &&
    !existsSync(join(agent,"skills/ema-teacher/SKILL.md")), "identity");
  check([role, home, app, agent].every(d => realpathSync(d) === d) && owned(home, true) &&
    owned(join(home, "writer.sqlite"), false, null), "archive");
  const grant = actorBinding(role, "default_project", "studio:chat", join(share, "ema/actor-spaces"));
  check(grant?.source === digest(home), "grant");
  const file = join(code, "outside-grant.json");
  const contact = existsSync(file) ? read(file) : null;
  if (contact) check(owned(file, false, 1024), "contact");
  return { id, agentId, resident, role, home, cfg, contact, source: grant.source,
    owner: join(app, "actors", id), marker: join(role, ".creation.json") };
}

function idle(cfg, saved) {
  const db = new DatabaseSync(join(cfg.world.data_dir,"input-batcher.sqlite"), { readOnly: true });
  try {
    const { n } = db.prepare("SELECT count(*) n FROM input_queue WHERE status IN ('pending','batched')").get();
    return n === 0 && saved.pending === false && !saved.outbound && saved.course?.last?.result !== "attempt";
  } finally { db.close(); }
}

// Restore in memory. Never write a mark, advance the clock, open a gate or
// substitute a different edition for an unavailable chapter.
async function checkScene({ home, id }, saved, readChapter) {
  const library = installedLibrary(home, saved, id);
  check(library, "library");
  const reader = join(home, "reader"), marks = join(reader, "marks.json");
  const legacy = !Object.hasOwn(saved, "bookmarks") && existsSync(reader);
  if (legacy)
    check(realpathSync(reader) === reader && owned(reader, true) &&
      (!existsSync(marks) || owned(marks, false, null)), "library");
  const now = Date.now()/1000;
  if (saved.link && !readChapter) throw Error("chapter_check_required");
  const scene = new Scene(home, now, { library, book: library.book, fetch: readChapter ? globalThis.fetch : null });
  const world = worldCheckpoint(saved);
  await scene.restore(structuredClone(world), now, library);
  check(!scene.lost && !scene.catalogChanged && scene.r.book.edition === saved.edition, "edition");
  check(scene.activity === saved.activity && (scene.r.cursor.a === saved.at ||
    legacy && existsSync(marks) && scene.r.pages.some(page => page.lines.some(row => row.a === saved.at))), "cursor");
  // Old readers could persist a later line than the last World snapshot.
  const { bookmarks, habitat, at, clock, end } = scene.checkpoint();
  delete world.pending;
  return { ...world, bookmarks, habitat: { ...saved.habitat, marks: habitat.marks }, at, clock, end };
}

function register(p, saved, world, lease, chat) {
  const { home, owner, marker, contact, id, agentId, resident, source } = p;
  check(!existsSync(join(home, "books.sock")) && idle(p.cfg, saved), "writer_or_input_active");
  const base = join(app, "actors");
  mkdirSync(base, { recursive: true, mode: 0o700 });
  check(realpathSync(base) === base, "owner_root");
  const instance = randomUUID(), created = [];
  function put(path, data) {
    writeFileSync(path, JSON.stringify(data), { flag: "wx", mode: 0o600, flush: true });
    created.push(path);
  }
  mkdirSync(owner, { mode: 0o700 });
  try {
    put(marker, { registered:true, instance, syncResult:{personaId:id,agentId} });
    if (contact) put(join(owner, "outside-grant.json"), { ...contact, instance });
    put(join(owner, "owner.json"), { instance, resident, enabled:false });
    const store = new ActorReader(p.role);
    check(equal(saved, lease.read()) && store.instance === instance && equal(chat, store.read()), "changed");
    const actor = Object.fromEntries(Object.entries(saved).filter(([k]) => !Object.hasOwn(world, k)));
    lease.commit(world, { ...actor, source });
  } catch (e) {
    for (const file of created.reverse()) unlinkSync(file);
    rmdirSync(owner);
    throw e;
  }
}

export async function adopt(mode, resident, id, option) {
  check(["check", "adopt", "verify"].includes(mode), "mode");
  const p = residentPaths(resident, id);
  if (p.contact) {
    const { audienceFor } = await import("../../ema-world-qqbot/src/pin.ts");
    check(audienceFor(id, p.cfg, p.contact), "contact");
  }
  const lease = mode === "adopt" ? acquireRuntimeLease(p.home, p.source) : null;
  const checkpoint = () => lease ? lease.read() : readRuntimeCheckpoint(p.home, p.source);
  try {
    const saved = checkpoint(), chat = new ActorReader(p.role).read();
    check(saved && restorableClock(saved) && saved.worldState?.v === 1 && saved.habitat && saved.dwelling, "checkpoint");
    check(chat?.personaId === id && chat.agentId === p.agentId, "chat_owner");
    let world;
    if (mode !== "verify") {
      check(!existsSync(p.marker) && !existsSync(p.owner) && !existsSync(join(app,"life",id)) &&
        !existsSync(join(p.role,"actor.sqlite")) && !Object.hasOwn(saved,"source"), "already_bound");
      world = await checkScene(p, saved, option === "--check-current-chapter");
      if (mode === "adopt") {
        check(equal(p, residentPaths(resident, id)), "changed");
        register(p, saved, world, lease, chat);
      }
    }
    const current = mode === "adopt" ? checkpoint() : saved;
    if (mode !== "check") {
      const record = read(join(p.owner, "owner.json")), store = new ActorReader(p.role);
      check(current.source === p.source && record.resident === resident &&
        record.instance === store.instance && store.instance, "ownership");
      const pin = join(p.owner, "outside-grant.json");
      check(p.contact ? equal(read(pin), { ...p.contact, instance:record.instance }) :
        !existsSync(pin), "contact_changed");
      if (mode === "adopt") check(equal(current, {errors:0, ...saved, ...world, source:p.source}) &&
        record.enabled === false, "state_changed");
    }
    return { mode, bound:current.source === p.source, idle:idle(p.cfg,current), messages:chat.messages.length,
      authorizedContact:!!p.contact, checkpoint:!!current.worldState,
      ...(mode !== "verify" && {sameEdition:saved.edition===current.edition}) };
  } finally { lease?.close(); }
}

if (import.meta.main) {
  process.umask(0o077);
  try { console.log(JSON.stringify(await adopt(...process.argv.slice(2)))); }
  catch (e) {
    const reason = /^[a-z_]{2,30}$/.test(e.message) ? e.message : e.code ?? "validation_failed";
    console.error(JSON.stringify({error:reason}));
    process.exitCode = 1;
  }
}
