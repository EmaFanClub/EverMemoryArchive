import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { pipe } from "../../ema-world-room-hd0/resident/protocol.mjs";
import { openResidentRoom } from "../../ema-world-room-hd0/resident/resident-room.js";
import { residentIdentity } from "../../ema-world-room/runtime/server/identity.mjs";

// Windows has named pipes but no Unix socket inode. Only substitute its
// filesystem metadata; the actual socket, greeting and request framing run.
const windows = process.platform === "win32";
vi.mock("node:fs", async load => {
  const fs = await load<typeof import("node:fs")>();
  if (process.platform !== "win32") return fs;
  return { ...fs, realpathSync: (p: string) => p, lstatSync: () => undefined, chmodSync() {} };
});
vi.mock("../../ema-world-room-hd0/resident/io.ts", async load => {
  const io = await load<Record<string, unknown>>();
  return process.platform === "win32" ? { ...io, owned: (p: string) => p.startsWith("\\\\.\\pipe\\ema-") } : io;
});

let home: string, close: (() => Promise<void>) | undefined;
beforeEach(() => {
  home = windows ? "\\\\.\\pipe\\ema-" + randomUUID() : realpathSync(mkdtempSync(join(tmpdir(), "ema-room-")));
});
afterEach(async () => {
  await close?.();
  close = undefined;
  if (!windows) rmSync(home, { recursive: true });
});

it.each(["watch", "monitor"])("keeps the %s socket read-only even after subscribing", async mode => {
  const open = vi.fn(), stop = vi.fn();
  close = await openResidentRoom(home, { open, watch(send) {
    send({ activity: "reading" });
    return stop;
  } });
  await using viewer = createConnection(pipe(home));
  const ready = once(viewer, "data");
  viewer.write(mode + "\n");
  await ready;
  const closed = once(viewer, "close");
  viewer.write("encounter\n");
  await closed;
  await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce());
  expect(open).not.toHaveBeenCalled();
});

// The owner runs unchanged as a CLI. Its Windows-only preloader supplies the
// missing Unix metadata and maps the checked path to this test's named pipe.
const namedPipe=String.raw`
  import fs from "node:fs";
  import net from "node:net";
  import {syncBuiltinESMExports} from "node:module";
  const {TEST_HOME:home,TEST_SOCKET:path,TEST_PIPE:pipe}=process.env;
  const stat=fs.lstatSync, connect=net.createConnection;
  process.getuid=()=>0;
  fs.lstatSync=(p,...args)=>{
    const s=stat(p,...args);
    if(p===home||p===path){s.mode&=~0o077;s.uid=0;}
    if(p===path){
      const fault=process.env.TEST_SOCKET_FAULT;
      s.isSocket=()=>fault!=="regular";
      if(fault==="owner")s.uid=1;
      if(fault==="public")s.mode|=0o066;
    }
    return s;
  };
  net.createConnection=p=>{
    if(p!==path) throw Error("wrong socket");
    return connect(pipe);
  };
  syncBuiltinESMExports();
`;

describe("the installed owner and the live resident socket", () => {
  const { id, service } = residentIdentity;
  let root: string, current: string, marker: string, state: string;

  beforeAll(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "ema-bind-")));
    const base = join(root, ".local/share", service);
    current = join(base, "current");
    marker = join(current, "life/installed-resident");
    state = join(base, "state");
    mkdirSync(state, { recursive: true, mode: 0o700 });
    if (windows) writeFileSync(pipe(state), "");
    await build({
      entryPoints: [fileURLToPath(new URL("../../ema-world-room-hd0/resident/owner.mjs", import.meta.url))],
      outfile: join(current, "life/owner.mjs"), platform: "node", target: "node24", format: "esm", bundle: true,
    });
    writeFileSync(join(current, "life/identities.json"), JSON.stringify({
      [id]: { service, root: "fixtures/" + id }, other: { service, root: "fixtures/other" },
    }));
  });
  afterAll(() => { if (root) rmSync(root, { recursive: true, force: true }); });
  beforeEach(() => { writeFileSync(marker, id); });

  function owner(args: string[], env: NodeJS.ProcessEnv = {}) {
    const preload = windows ? ["--import", "data:text/javascript," + encodeURIComponent(namedPipe)] : [];
    return spawn(process.execPath, ["--no-warnings", ...preload, "life/owner.mjs", ...args], {
      cwd: current, windowsHide: true, timeout: 4000,
      env: {
        ...process.env, HOME: root, USERPROFILE: root, EMA_EXPECTED_SERVICE: service, EMA_EXPECTED_ACTOR: id,
        TEST_HOME: state, TEST_SOCKET: pipe(state), TEST_PIPE: pipe(home), TEST_SOCKET_FAULT: "", ...env,
      },
    });
  }

  async function run(args: string[], env = {}, onFrame?: (stdin: NodeJS.WritableStream) => void) {
    const cli = owner(args, env), out: Buffer[] = [], err: Buffer[] = [];
    cli.stdout.on("data", b => out.push(b));
    cli.stderr.on("data", b => err.push(b));
    cli.stdin.on("error", () => {});
    if (onFrame) cli.stdout.once("data", () => onFrame(cli.stdin));
    if (!args.length) cli.stdin.end("private input\n");
    const [code] = await once(cli, "close");
    return { code, out: Buffer.concat(out).toString(), err: Buffer.concat(err).toString() };
  }

  const refused = { code: 1, out: "", err: "" };
  it("refuses an uninstalled actor, bare input and ambiguous modes without opening a session", async () => {
    const open = vi.fn(), watch = vi.fn();
    close = await openResidentRoom(windows ? home : state, { open, watch });
    for (const args of [[], ["--monitor"], ["--watch", "--encounter"], ["--encounter", "other"]])
      expect(await run(args)).toEqual(refused);
    rmSync(marker);
    expect(await run(["--watch"])).toEqual(refused);
    expect(open).not.toHaveBeenCalled();
    expect(watch).not.toHaveBeenCalled();
  });

  it.each(["--watch", "--encounter"])("refuses a mismatched service or actor for %s", async mode => {
    const open = vi.fn(), watch = vi.fn();
    close = await openResidentRoom(windows ? home : state, { open, watch });
    expect(await run([mode], { EMA_EXPECTED_SERVICE: "ema-other-life" })).toEqual(refused);
    expect(await run([mode], { EMA_EXPECTED_ACTOR: "other" })).toEqual(refused);
    expect(open).not.toHaveBeenCalled();
    expect(watch).not.toHaveBeenCalled();
  });

  it("refuses an unsafe local endpoint before subscribing or sending private input", async () => {
    const open = vi.fn(), watch = vi.fn();
    close = await openResidentRoom(windows ? home : state, { open, watch });
    if (windows) {
      for (const fault of ["owner", "public", "regular"])
        expect(await run(["--watch"], { TEST_SOCKET_FAULT: fault })).toEqual(refused);
    } else {
      chmodSync(pipe(state), 0o666);
      expect(await run(["--watch"])).toEqual(refused);
      chmodSync(pipe(state), 0o600);
      chmodSync(state, 0o755);
      try { expect(await run(["--encounter"])).toEqual(refused); }
      finally { chmodSync(state, 0o700); }
    }
    expect(open).not.toHaveBeenCalled();
    expect(watch).not.toHaveBeenCalled();
  });

  it("withdraws a public view on EOF, a write attempt or a change of resident", async () => {
    const open = vi.fn(), stop = vi.fn();
    let publish: (frame: object) => void;
    close = await openResidentRoom(windows ? home : state, { open, watch(send, monitor) {
      publish = send;
      send({ activity: "reading" });
      return () => stop(monitor);
    } });
    const initial = { code: 1, out: JSON.stringify({ activity: "reading" }) + "\n", err: "" };
    expect(await run(["--watch"], {}, stdin => stdin.end())).toEqual(initial);
    expect(await run(["--watch"], {}, stdin => stdin.write("private input\n"))).toEqual(initial);
    expect(await run(["--watch", "--monitor"], {}, () => {
      writeFileSync(marker, "other");
      publish({ activity: "private" });
    })).toEqual(initial);
    await vi.waitFor(() => expect(stop.mock.calls).toEqual([[false], [false], [true]]));
    expect(open).not.toHaveBeenCalled();
  });

  it("ends the installed interactive session on EOF without inventing a visit", async () => {
    const watch = vi.fn(), onEvent = vi.fn(), detach = vi.fn();
    close = await openResidentRoom(windows ? home : state, { watch, open: () => ({ onEvent, close: detach }) });
    const result = await run(["--encounter"], {}, stdin => stdin.end());
    expect(result.code).toBe(0);
    expect(result.err).toBe("");
    await vi.waitFor(() => expect(detach).toHaveBeenCalledOnce());
    expect(onEvent).not.toHaveBeenCalled();
    expect(watch).not.toHaveBeenCalled();
  });
});

it.skipIf(windows)("requires an owned private home, refuses a regular file and removes only its socket", async () => {
  const port = { open: vi.fn(), watch: vi.fn() };
  chmodSync(home, 0o755);
  await expect(openResidentRoom(home, port)).rejects.toThrow("invalid_binding");
  chmodSync(home, 0o700);
  close = await openResidentRoom(home, port);
  expect(lstatSync(pipe(home)).mode & 0o777).toBe(0o600);
  await close();
  expect(existsSync(pipe(home))).toBe(false);
  writeFileSync(pipe(home), "keep");
  await expect(openResidentRoom(home, port)).rejects.toThrow("invalid_binding");
  expect(readFileSync(pipe(home), "utf8")).toBe("keep");
});
