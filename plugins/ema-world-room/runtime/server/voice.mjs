import { residentIdentity } from "./identity.mjs";
import { spawn } from "node:child_process";
import { residentCommand } from "./resident.mjs";

// Runs on the existing host. Only an opaque Studio bubble id or the actor's
// short-lived, public room line can reach this point. Never a browser draft.
async function renderOnHost(residentId) {
  try {
    process.stdin.setEncoding("utf8");
    let data = "";
    for await (const chunk of process.stdin) data += chunk;
    const { messageId, remark } = JSON.parse(data);
    const { pathToFileURL } = await import("node:url");
    const home = process.env.HOME;
    let bytes;
    if (messageId) {
      const { resolveConnection, defaultMessages, ServerClient } = await import(pathToFileURL(
        home + "/.penguin/lib/node_modules/@prismshadow/penguin-server/dist/cli/index.js",
      ));
      const ui = defaultMessages();
      const conn = await resolveConnection({ autoStart: false }, ui);
      if (!conn.loopback || conn.autoStarted ||
          !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(conn.baseUrl)) throw Error();
      const client = new ServerClient(conn, ui);
      // Exactly one POST. No redirect, auth replay, fallback synthesis or chat event.
      const r = await fetch(conn.baseUrl + "/api/plugins/@penguinharness/use-ema/persona/voice", {
        method: "POST", headers: client.headers({ "content-type": "application/json" }),
        body: JSON.stringify({ id: residentId, messageId }),
        redirect: "error", signal: AbortSignal.timeout(52000),
      });
      if (!r.ok || !r.headers.get("content-type")?.startsWith("audio/mpeg")) throw Error();
      bytes = Buffer.from(await r.arrayBuffer());
    } else {
      // An in-room aside isn't a Studio turn. Use the very same EMA adapter
      // and voice config without creating a fake bubble or modifying memory.
      const { readFileSync } = await import("node:fs");
      const packages = home + "/work/org/ema/EverMemoryArchive/packages/";
      const { loadEmaGlobalConfigFromText } = await import(pathToFileURL(packages + "ema-penguin/dist/project.js"));
      const { MiniMaxTtsSynthesizer, sanitizeTextForMiniMaxTts } =
        await import(pathToFileURL(packages + "ema-cognition/dist/senses/minimax-tts.js"));
      const file = home + "/.penguin/data/projects/default_project/agents/system_agent/app/data/ema/config.toml";
      const config = loadEmaGlobalConfigFromText(readFileSync(file, "utf8"), file).senses?.tts;
      if (!config || typeof remark !== "string" || Array.from(remark).length > 108) throw Error();
      const tts = new MiniMaxTtsSynthesizer({ config });
      if (!tts.isConfigured) throw Error();
      const maxChars = Math.min(108, tts.getPublicStatus().maxChars);
      const text = sanitizeTextForMiniMaxTts(remark, { maxChars, allowOfficialTags: false });
      if (!text || Array.from(remark).length > maxChars) throw Error();
      const out = await tts.synthesize({ text, outputFormat: "mp3" });
      if (out.format !== "mp3") throw Error();
      bytes = Buffer.from(out.bytes);
    }
    if (!bytes.length || bytes.length > 4194304) throw Error();
    process.stdout.write(bytes);
  } catch { process.exitCode = 1; }
}

const limit = 4194304;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function voiceBridge(host, { exchange, launch = spawn } = {}) {
  const code = "await (" + renderOnHost.toString() + ")(" + JSON.stringify(residentIdentity.id) + ")";
  const args = residentCommand(host).slice(0, -1);
  args.push("PATH=/opt/node/node-v24.5.0-linux-x64/bin:$HOME/.local/bin:$HOME/.penguin/data/bin:$PATH " +
    "node --input-type=module -e '" + code.replaceAll("'", "'\\''") + "'");
  const live = new Map(), children = new Set();
  let closed = false, inflight = 0;
  function once(source) {
    return new Promise(resolve => {
      const child = launch("ssh", args, {
        stdio: ["pipe", "pipe", "ignore"], shell: false, windowsHide: true, timeout: 60000,
      });
      children.add(child);
      let n = 0;
      const chunks = [];
      const fail = () => { child.kill(); resolve(null); };
      child.on("error", fail);
      child.stdin.on("error", fail);
      child.stdout.on("error", fail);
      child.stdout.on("data", b => {
        n += b.length;
        if (n > limit) return fail();
        chunks.push(b);
      });
      child.on("close", code => {
        children.delete(child);
        resolve(code === 0 ? Buffer.concat(chunks) : null);
      });
      child.stdin.end(JSON.stringify(source) + "\n");
    });
  }
  function drop(id) {
    clearTimeout(live.get(id)?.timer);
    live.delete(id);
  }
  return {
    register(client, id, { messageId, remark }) {
      if (closed || !uuid.test(client) || live.has(id)) return false;
      const chat = uuid.test(id) && typeof messageId === "string" && messageId.trim() && messageId.length <= 160;
      const aside = /^encounter:[1-9]\d*$/.test(id) && typeof remark === "string" &&
        !!remark.trim() && Array.from(remark).length <= 108 && !/[\p{C}<>{}\[\]/*@]/u.test(remark);
      if (!chat && !aside) return false;
      if (live.size >= 32) drop(live.keys().next().value);
      const timer = setTimeout(() => drop(id), chat ? 120000 : 12000);
      timer.unref();
      live.set(id, { client, timer, source: chat ? { messageId } : { remark } });
      return true;
    },
    revoke(client) {
      for (const [id, item] of live) if (item.client === client) drop(id);
    },
    async take(x) {
      const item = live.get(x?.id);
      if (closed || !item || x.client !== item.client || x.confirm !== true ||
          Object.keys(x).length !== 3) return null;
      drop(x.id); // A timeout or a disconnect is NOT permission to retry a paid call.
      if (inflight >= 2) return null;
      inflight++;
      try {
        const audio = await (exchange ?? once)(item.source);
        return !closed && Buffer.isBuffer(audio) && audio.length && audio.length <= limit ? audio : null;
      } catch { return null; }
      finally { inflight--; }
    },
    close() {
      closed = true;
      for (const id of live.keys()) drop(id);
      for (const child of children) child.kill();
    },
  };
}
