import { spawn } from "node:child_process";
import { residentCommand, residentScript } from "./resident.mjs";

// Only a saved Studio bubble can be synthesized on the host.
async function renderOnHost(penguin, residentId) {
  try {
    process.stdin.setEncoding("utf8");
    let data = "";
    for await (const chunk of process.stdin) data += chunk;
    const { messageId } = JSON.parse(data);
    if (!messageId) throw Error();
    const { client, baseUrl } = await penguin();
    // Exactly one POST. No redirect, auth replay, fallback synthesis or chat event.
    const path = `/api/plugins/@penguinharness/use-ema/personas/${encodeURIComponent(residentId)}/messages/${encodeURIComponent(messageId)}/playback`;
    const r = await fetch(baseUrl + path, {
      method: "POST", headers: client.headers({ "content-type": "application/json" }), body: "{}",
      redirect: "error", signal: AbortSignal.timeout(52000),
    });
    if (!r.ok || !r.headers.get("content-type")?.startsWith("audio/mpeg")) throw Error();
    const bytes = Buffer.from(await r.arrayBuffer());
    if (!bytes.length || bytes.length > 4194304) throw Error();
    process.stdout.write(bytes);
  } catch { process.exitCode = 1; }
}

const limit = 4194304;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function voiceBridge(host, { exchange, launch = spawn } = {}) {
  const args = residentCommand(host).slice(0, -1);
  args.push(residentScript(renderOnHost));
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
    register(client, id, { messageId }) {
      if (closed || !uuid.test(client) || live.has(id)) return false;
      if (!uuid.test(id) || typeof messageId !== "string" || !messageId.trim() || messageId.length > 160) return false;
      if (live.size >= 32) drop(live.keys().next().value);
      const timer = setTimeout(() => drop(id), 120000);
      timer.unref();
      live.set(id, { client, timer, source: { messageId } });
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
