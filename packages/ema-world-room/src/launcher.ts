import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

// Provisioned by the owner, never read from the room, avatar or HTTP request.
// Neither the executable, arbitrary arguments nor an environment come from a grant.
export type Program = {
  runtime: "penguin-v1"; path: string; hash: string; host: string;
  assets?: string; features?: string[];
};
const switches = ["notice-visit", "affection", "world-actions", "world-attention", "real-world"];
const allowed = new Set([...switches, "share-life", "share-sky"]);

export async function launchPlan(program: Program, endpoint: string, actor: string) {
  if (typeof actor !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(actor) ||
      program.runtime !== "penguin-v1" ||
      Object.keys(program).some(k => !["runtime","path","hash","host","assets","features"].includes(k)) ||
      typeof program.host !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,126}$/.test(program.host) ||
      typeof program.path !== "string" || !isAbsolute(program.path) ||
      typeof program.hash !== "string" || !/^[a-f0-9]{64}$/.test(program.hash)) throw Error("launcher");
  const entry = program.path;
  const parts = relative(join(dirname(endpoint), "room-code"), entry).split(sep);
  if (parts.length !== 5 || !/^[A-Za-z0-9_-]{1,96}$/.test(parts[0]) ||
      parts.slice(1).join("/") !== "scripts/expression/room/start.mjs" ||
      await realpath(entry) !== entry) throw Error("room host");
  const stat = await lstat(entry);
  if (!stat.isFile() || stat.size > 1024 * 1024 ||
      createHash("sha256").update(await readFile(entry)).digest("hex") !== program.hash)
    throw Error("room host changed");

  const features = program.features ?? [];
  if (!Array.isArray(features) || features.length > allowed.size ||
      features.some(f => !allowed.has(f)) || new Set(features).size !== features.length ||
      features.includes("world-attention") && !(features.includes("world-actions") && features.includes("notice-visit")) ||
      features.includes("share-sky") && !features.includes("real-world") ||
      features.some(f => f.startsWith("share-")) && !features.includes("world-attention")) throw Error("features");
  const cwd = dirname(entry);
  const args = [entry, "--host", program.host, "--together", "--studio-chat"];
  for (const flag of switches) if (features.includes(flag)) args.push("--" + flag);
  for (const part of ["life", "sky"]) if (features.includes("share-" + part))
    args.push("--share-" + part + "-with", actor);
  if (program.assets !== undefined) {
    const path = program.assets;
    if (typeof path !== "string" || !isAbsolute(path) || await realpath(path) !== path ||
        !(await lstat(path)).isDirectory()) throw Error("owner assets");
    args.push("--assets", path);
  }

  const env: NodeJS.ProcessEnv = {
    ELECTRON_RUN_AS_NODE: "1", EMA_ROOM_ACTOR: actor, EMA_ROOM_VISIT_FILE: endpoint,
  };
  // Do not inherit a developer's NODE_OPTIONS, room overrides or model credentials.
  for (const key of ["SystemRoot","SystemDrive","WINDIR","ComSpec","ProgramData","ProgramFiles","ProgramFiles(x86)",
    "LOCALAPPDATA","APPDATA","USERPROFILE","HOME","HOMEDRIVE","HOMEPATH","USERNAME","TEMP","TMP",
    "TMPDIR","SSH_AUTH_SOCK","PATH","PATHEXT","LANG","LC_ALL"]) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  // The only external program used by a paired Windows room is OpenSSH.
  if (process.platform === "win32" && env.SystemRoot && env.PATH) {
    const system = join(env.SystemRoot, "System32");
    env.PATH = [join(system, "OpenSSH"), system, env.SystemRoot].join(";");
  }
  if (features.includes("real-world"))
    env.EMA_ROOM_REALITY_FILE = resolve(cwd, "../../../.ema/room/real-world.json");
  return {cwd, args, env};
}

// The child signals its own loopback listener over IPC. Never scrape its
// stdout (it contains a private bookmark) or treat a listening port as proof.
export async function startRoom(program: Program, endpoint: string, actor: string, port: number) {
  const plan = await launchPlan(program, endpoint, actor);
  await new Promise<void>((done, reject) => {
    const child = spawn(process.execPath, plan.args, {
      cwd: plan.cwd, env: plan.env, stdio: ["ignore","ignore","ignore","ipc"],
      detached: true, windowsHide: true, shell: false,
    });
    const timer = setTimeout(fail, 35000);
    function stopWaiting() {
      clearTimeout(timer);
      child.off("exit", fail).off("error", fail).off("message", ready);
    }
    function fail() {
      stopWaiting();
      const failed = () => reject(Error("room start"));
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) return failed();
      // Release the listener before a retry can race the dying process.
      child.once("exit", failed).once("error", failed);
      if (!child.kill("SIGKILL")) failed();
    }
    function ready(msg: unknown) {
      const ack = msg as {type?: string; port?: number} | null;
      if (ack?.type !== "ema-room-ready" || ack.port !== port) return fail();
      stopWaiting();
      if (child.connected) child.disconnect();
      child.unref();
      done();
    }
    child.once("exit", fail).once("error", fail).once("message", ready);
  });
}
