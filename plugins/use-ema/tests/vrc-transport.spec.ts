import { EventEmitter } from "node:events";
import { execFileSync } from "node:child_process";
import { win32 as path } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runWorld } from "../../../scripts/expression/vrchat/world.mjs";
import {
  windowsDesktop,
  parseProbe,
  profilePolicy,
  type DesktopHost,
  type Snapshot,
} from "../src/services/vrc-transport.js";

// Never read real processes, registry, accounts, executable files or sockets.
const child = { execFile: vi.fn(), spawn: vi.fn() };
const desktop = windowsDesktop(child);

const launcher = String.raw`C:\Steam\steamapps\common\VRChat\launch.exe`;
const client = path.join(path.dirname(launcher), "VRChat.exe");
const flags = [
  "--profile=1",
  "--no-vr",
  "--fps=30",
  "-screen-fullscreen",
  "0",
  "-screen-width",
  "1280",
  "-screen-height",
  "720",
  "--osc=19020:127.0.0.1:19021",
];
const fake = (...stages: Snapshot["stage"][]): DesktopHost => ({
  probe: vi.fn(async () => ({ stage: stages.shift() ?? "unknown", launcher })),
  open: vi.fn(async () => {}),
});
const enter = (mode: string, host: DesktopHost) => runWorld([mode], host, "win32");

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("Windows VRC transport", () => {
  it.runIf(process.platform === "win32")(
    "classifies only synthetic process and listener evidence",
    async () => {
      const proc = (...opts: string[]) => ({
        Name: "VRChat.exe",
        ExecutablePath: client,
        CommandLine: [`"${client}"`, ...opts].join(" "),
      });
      const primary = proc(),
        bound = proc(...flags);
      const fixtures = [
        { stage: "ready", processes: [] },
        { stage: "primary", processes: [primary] },
        { stage: "primary", processes: [proc("--profile=0", "--no-vr")] },
        { stage: "primary", processes: [proc("--osc=9000:127.0.0.1:9001")] },
        { stage: "running", processes: [bound] },
        {
          stage: "running",
          processes: [proc(...flags.map((s) => `"${s}"`)), primary],
          port: 19020,
        },
        { stage: "unknown", processes: [{ ...bound, CommandLine: null }] },
        { stage: "unknown", processes: [bound, { ...primary, ExecutablePath: "" }] },
        { stage: "unknown", processes: [proc('--profile="1"')] },
        { stage: "unknown", processes: [proc('--profile=1"')] },
        {
          stage: "unknown",
          processes: [proc('"note --profile=1 --no-vr --osc=19020:127.0.0.1:19021"')],
        },
        { stage: "starting", processes: [{ Name: "launch.exe" }] },
        { stage: "starting", processes: [primary, { Name: "start_protected_game.exe" }] },
        ...[19020, 19021].map((port) => ({ stage: "conflict", processes: [primary], port })),
        ...[
          [primary, primary],
          [bound, bound],
          [bound, proc("--profile=3")],
          [proc("--profile=1")],
          [proc("--profile=0", "--profile=1")],
          [proc("--profile=1", "--no-vr", "--osc=9000:127.0.0.1:9001")],
          [proc("--profile=1", flags.at(-1)!)],
          [proc("--osc=19020:127.0.0.1:9001")],
          [proc("--osc=9000:127.0.0.1:19021")],
          [proc("--osc=0:host:0")],
          [proc("--osc")],
          [proc(...flags, "--osc")],
          [{ ...bound, ExecutablePath: "other" }],
        ].map((processes) => ({ stage: "conflict", processes })),
      ];
      // Run just the same pure PowerShell policy, not the acquisition script.
      const script = String.raw`
$ErrorActionPreference='Stop'
$cases=[Console]::In.ReadToEnd() | ConvertFrom-Json
foreach ($case in $cases) {
  $exe=$case.exe
  $client=$case.client
  $processes=$case.processes
  $listeners=@(@{ Port=$case.port })
  ${profilePolicy}
}`;
      const stdout = execFileSync(
        path.join(
          process.env.SystemRoot!,
          "System32",
          "WindowsPowerShell",
          "v1.0",
          "powershell.exe",
        ),
        ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
        {
          input: JSON.stringify(
            fixtures.map(({ stage, ...fixture }) => ({ ...fixture, client, exe: launcher })),
          ),
          encoding: "utf8",
          windowsHide: true,
          timeout: 8000,
        },
      );
      expect(
        stdout
          .trim()
          .split(/\r?\n/)
          .map((row) => JSON.parse(row)),
      ).toEqual(fixtures.map(({ stage }) => ({ launcher, stage })));
    },
    12000,
  );

  it("requires a normalized Steam launcher with both executable files", () => {
    const json = (file: string) => JSON.stringify({ launcher: file, stage: "ready" });
    const exists = vi.fn((file: string) => [launcher, client].includes(file));
    expect(parseProbe("\uFEFF" + json(launcher), exists)).toEqual({ launcher, stage: "ready" });
    expect(exists.mock.calls).toEqual([[launcher], [client]]);
    expect(parseProbe(json(launcher), (file) => file === launcher)).toEqual({ stage: "missing" });
    for (const file of [
      launcher + " --extra",
      launcher.replace("Steam", "Steam\\..\\other"),
      launcher.replace("steamapps", "other"),
      "launch.exe",
    ])
      expect(parseProbe(json(file), () => true)).toEqual({ stage: "missing" });
    expect(parseProbe('{"stage":"bad"}', exists)).toEqual({ stage: "unknown" });
  });

  it.runIf(process.platform === "win32")(
    "makes no second attempt when Windows withholds evidence",
    async () => {
      child.execFile.mockImplementationOnce((_exe, _args, _opts, done) =>
        done(null, { stdout: JSON.stringify({ launcher, stage: "unknown" }) }),
      );
      expect(await desktop.probe()).toEqual({ stage: "unknown" });
      expect(child.execFile).toHaveBeenCalledTimes(1);
      expect(path.basename(child.execFile.mock.calls[0][0])).toBe("powershell.exe");
      expect(child.spawn).not.toHaveBeenCalled();
    },
  );

  it("uses only the fixed Profile 1 desktop command and isolated OSC endpoints", async () => {
    const mock = Object.assign(new EventEmitter(), { unref: vi.fn() });
    child.spawn.mockImplementationOnce(() => {
      queueMicrotask(() => mock.emit("spawn"));
      return mock;
    });
    await desktop.open(launcher);
    expect(child.spawn).toHaveBeenCalledExactlyOnceWith(launcher, flags, {
      cwd: path.dirname(launcher),
      shell: false,
      stdio: "ignore",
    });
    expect(mock.unref).toHaveBeenCalledOnce();
  });
});

describe("VRC foreground entry", () => {
  it("rejects unexpected arguments and unsupported platforms before inspection", async () => {
    const host = fake("ready");
    for (const args of [[], ["--open"], ["--home", "extra"]])
      expect((await runWorld(args, host, "win32")).code).toBe(64);
    expect((await runWorld(["--home"], host, "linux")).code).toBe(69);
    expect(host.probe).not.toHaveBeenCalled();
    expect(host.open).not.toHaveBeenCalled();
  });
  it("only observes for attach/login; never infers home or an account", async () => {
    for (const mode of ["--attach", "--observe-login", "--home"]) {
      const host = fake("running");
      const result = await enter(mode, host);
      expect(result).toEqual({
        code: 0,
        status: {
          phase: mode === "--observe-login" ? "login_required" : "client_running",
          world: "vrc",
          homeConfirmed: false,
          localFavorites: 0,
        },
      });
      expect(host.open).not.toHaveBeenCalled();
    }
    for (const mode of ["--attach", "--observe-login"]) {
      const host = fake("ready");
      expect((await enter(mode, host)).code).toBe(75);
      expect(host.open).not.toHaveBeenCalled();
    }
  });
  it("never launches on an incomplete, conflicting or changing census", async () => {
    for (const stage of ["missing", "starting", "unsupported", "unknown", "conflict"] as const) {
      for (const host of [fake(stage), fake("primary", stage)]) {
        expect((await enter("--home", host)).code).toBe(75);
        expect(host.open).not.toHaveBeenCalled();
      }
    }
    for (const host of [fake("primary", "ready"), fake("ready", "primary")]) {
      expect((await enter("--home", host)).code).toBe(75);
      expect(host.open).not.toHaveBeenCalled();
    }
  });
  it("rechecks then waits for four consecutive observations; it never retries a spawn", async () => {
    vi.useFakeTimers();
    for (const stage of ["ready", "primary"] as const) {
      const host = fake(
        stage,
        stage,
        "running",
        "unknown",
        "running",
        "running",
        "running",
        "running",
      );
      const result = enter("--home", host);
      await vi.advanceTimersByTimeAsync(5000);
      expect(await result).toMatchObject({
        code: 0,
        status: { phase: "client_running", homeConfirmed: false },
      });
      expect(host.probe).toHaveBeenCalledTimes(8);
      expect(host.open).toHaveBeenCalledExactlyOnceWith(launcher);
    }
    const host = fake("primary", "primary");
    const timeout = enter("--home", host);
    await vi.advanceTimersByTimeAsync(111000);
    expect(await timeout).toMatchObject({ code: 75, status: { phase: "unavailable" } });
    expect(host.open).toHaveBeenCalledTimes(1);
  });
});
