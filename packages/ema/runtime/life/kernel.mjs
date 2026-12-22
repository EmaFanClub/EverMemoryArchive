// A private line protocol. The Python owner alone performs effects and persists state.
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";

// The parent drains an in-flight effect on group shutdown, then closes
// stdin. Do not strand the parent's last checkpoint by exiting first.
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => {});
let core = new URL("./life-kernel.mjs", import.meta.url);
if (process.argv[2] === "--checkout") {
  const { registerHooks } = await import("node:module");
  const src = new URL("../../src/", import.meta.url);
  // Node 24 strips types but does not rewrite NodeNext relative import suffixes.
  registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL?.startsWith(src.href) && /^\.\.?\/.*\.js$/.test(specifier)) {
        const js = new URL(specifier, context.parentURL);
        const ts = new URL(js.href.slice(0, -3) + ".ts");
        if (ts.href.startsWith(src.href) && !existsSync(js) && existsSync(ts)) return next(ts.href);
      }
      return next(specifier);
    },
  });
  core = new URL("life-kernel.ts", src);
}
const { execute } = await import(core.href);
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })[Symbol.asyncIterator]();
const send = frame => process.stdout.write(JSON.stringify(frame) + "\n");

// While awaiting an effect, service nested calls in stack order on the same pipe.
async function receive() {
  for (;;) {
    const line = await lines.next();
    if (line.done) process.exit(0);
    const frame = JSON.parse(line.value);
    if (frame[0] !== "call") return frame;
    await dispatch(frame[1], frame[2]);
  }
}

async function dispatch(op, input) {
  let tail = Promise.resolve();
  const effect = (name, args) => tail = tail.then(async () => {
    send(["effect", name, args]);
    const [kind, result] = await receive();
    if (kind !== "ok") throw Error("owner effect failed");
    return result;
  });
  try {
    const result = await execute(op, input, effect);
    await tail;
    send(["ok", result]);
  } catch (error) {
    await tail.catch(() => {});
    send([error instanceof RangeError || error instanceof TypeError ? "invalid" : "failed"]);
  }
}

await receive();
