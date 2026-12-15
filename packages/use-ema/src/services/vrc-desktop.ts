/**
 * Desktop-only VRC capability on Penguin's authenticated local use-ema route.
 * Nothing supplied by a page, actor or world is interpreted as a path, argument
 * or destination. A process is evidence of a window, never of an account.
 */
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { VrcWorld } from "@prism-shadow/EverMemoryArchive";

type Stage =
  | "ready"
  | "primary"
  | "running"
  | "starting"
  | "missing"
  | "unsupported"
  | "conflict"
  | "unknown"
  | "failed"
  | "expired";
type Snapshot = { stage: Stage; launcher?: string };
export interface DesktopHost {
  probe(): Promise<Snapshot>;
  open(exe: string): Promise<void>;
}
const args = [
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

// Only emit the registered executable and counts. Never print a command line,
// a player's identity or the URL of a private instance.
const inspect = String.raw`
$ErrorActionPreference='Stop'
$exe=Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Steam\steamapps\common\VRChat\launch.exe'
$key='Registry::HKEY_CLASSES_ROOT\vrchat\shell\open\command'
if (Test-Path -LiteralPath $key) {
  $reg=(Get-Item -LiteralPath $key).GetValue('')
  if ($reg -match '^"([A-Z]:\\[^"]+\\steamapps\\common\\VRChat\\launch\.exe)"\s') { $exe=$Matches[1] }
}
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$client=Join-Path (Split-Path -Parent $exe) 'VRChat.exe'
$primary=0;$fish=0;$blocked=$false;$incomplete=$false
foreach($proc in (Get-CimInstance Win32_Process -Filter "Name='VRChat.exe'")) {
  if (!$proc.ExecutablePath -or !$proc.CommandLine) { $incomplete=$true;continue }
  if ($proc.ExecutablePath -ne $client) { $blocked=$true;continue }
  $opts=@([regex]::Matches($proc.CommandLine,'(?i)(?<!\S)"?(--(?:profile|osc|no-vr)[^"\s]*)"?(?=\s|$)') | ForEach-Object {$_.Groups[1].Value})
  $profile=@($opts | Where-Object {$_ -like '--profile*'})
  $osc=@($opts | Where-Object {$_ -match '^--osc(=|$)'})
  if ($profile.Count -eq 1 -and $profile[0] -eq '--profile=1' -and $osc.Count -eq 1 -and $osc[0] -eq '--osc=19020:127.0.0.1:19021' -and $opts -contains '--no-vr') { $fish++;continue }
  if ($profile.Count -gt 1 -or ($profile.Count -and $profile[0] -ne '--profile=0') -or $osc.Count -gt 1 -or ($osc.Count -and ($osc[0] -notmatch '^--osc=\d+:[^:]+:\d+$' -or $osc[0] -match '(=|:)0*1902[01](:|$)'))) { $blocked=$true;continue }
  $primary++
}
$busy=@([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveUdpListeners() | Where-Object { $_.Port -in 19020,19021 }).Count
$starting=Get-Process -Name launch,start_protected_game -ErrorAction SilentlyContinue
$stage=if ($incomplete) {'unknown'} elseif ($blocked -or $fish -gt 1 -or $primary -gt 1) {'conflict'} elseif ($fish) {'running'} elseif ($starting) {'starting'} elseif ($busy) {'conflict'} elseif ($primary) {'primary'} else {'ready'}
@{launcher=$exe;stage=$stage} | ConvertTo-Json -Compress
`;

const desktop: DesktopHost = {
  async probe() {
    if (process.platform !== "win32") return { stage: "unsupported" };
    const sys = process.env.SystemRoot;
    if (!sys) return { stage: "unknown" };
    const exe = path.join(sys, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const { stdout } = await promisify(execFile)(
      exe,
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", inspect],
      { timeout: 8500, windowsHide: true, maxBuffer: 8192, encoding: "utf8" },
    );
    const { stage, launcher } = JSON.parse(stdout.trim().replace(/^\uFEFF/, ""));
    if (!["ready", "primary", "running", "conflict", "starting", "unknown"].includes(stage))
      return { stage: "unknown" };
    if (
      typeof launcher !== "string" ||
      !/^[A-Z]:\\(?:[^\\/:*?"<>|]+\\)*steamapps\\common\\VRChat\\launch\.exe$/i.test(launcher) ||
      path.win32.normalize(launcher) !== launcher ||
      !existsSync(launcher) ||
      !existsSync(path.join(path.dirname(launcher), "VRChat.exe"))
    )
      return { stage: "missing" };
    if (stage === "unknown") {
      // Where Windows omits the flags in Win32_Process, reuse the bundled
      // profile reader if an isolated local Python + psutil is available.
      const base = process.env.LOCALAPPDATA;
      const reader = fileURLToPath(new URL("./vrc-probe.py", import.meta.url));
      if (base && existsSync(reader)) {
        for (const v of ["314", "313", "312", "311", "310"]) {
          const py = path.join(base, "Programs", "Python", "Python" + v, "python.exe");
          if (!existsSync(py)) continue;
          try {
            const result = await promisify(execFile)(
              py,
              [
                "-I",
                "-B",
                "-X",
                "utf8",
                reader,
                "--desktop-status",
                path.join(path.dirname(launcher), "VRChat.exe"),
              ],
              { timeout: 4000, windowsHide: true, maxBuffer: 2048, encoding: "utf8" },
            );
            const state = result.stdout.trim();
            if (["primary", "ready", "running", "conflict", "starting"].includes(state))
              return { stage: state as Stage, launcher };
          } catch {
            /* Optional local profile reader unavailable. */
          }
        }
      }
      return { stage: "unknown" };
    }
    return { stage, launcher };
  },
  async open(exe) {
    await new Promise<void>((ok, fail) => {
      const p = spawn(exe, args, { cwd: path.dirname(exe), shell: false, stdio: "ignore" });
      p.once("error", fail);
      p.once("spawn", () => {
        p.unref();
        ok();
      });
    });
  },
};

export function createVrcDesktop(host: DesktopHost = desktop, now: () => number = Date.now) {
  let ticket:
    { value: string; until: number; origin: string; launcher: string; stage: Stage } | undefined;
  let opening = false,
    watching = false,
    failed = false;
  let probing: Promise<Snapshot> | undefined;
  const probe = () =>
    (probing ??= host.probe().finally(() => {
      probing = undefined;
    }));
  const world = new VrcWorld("local-companion");
  function reply(stage: Stage, code = 200, key?: string) {
    return Response.json(
      { stage, ...(key ? { ticket: key } : {}) },
      { status: code, headers: { "Cache-Control": "no-store" } },
    );
  }
  return async function handle(req: Request): Promise<Response> {
    const u = new URL(req.url);
    const verb = req.headers.get("x-ema-vrc");
    if (
      !["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) ||
      !["http:", "https:"].includes(u.protocol) ||
      u.search ||
      req.method !== "POST" ||
      req.headers.get("origin") !== u.origin ||
      req.headers.get("sec-fetch-site") !== "same-origin" ||
      req.headers.has("x-forwarded-host") ||
      req.headers.has("forwarded") ||
      (req.headers.get("content-length") ?? "0") !== "0" ||
      req.headers.has("transfer-encoding") ||
      (verb !== "prepare" && verb !== "open" && verb !== "status")
    )
      return reply("unsupported", 403);
    try {
      if (opening || watching) return reply("starting");
      if (verb === "open") {
        const grant = ticket;
        if (
          !grant ||
          grant.value !== req.headers.get("x-ema-ticket") ||
          grant.origin !== u.origin ||
          now() >= grant.until
        )
          return reply("expired", 409);
        ticket = undefined;
        failed = false;
        opening = true;
        try {
          const current = await host.probe();
          if (!["ready", "primary"].includes(current.stage)) return reply(current.stage);
          if (current.launcher !== grant.launcher || current.stage !== grant.stage)
            return reply("expired", 409);
          try {
            await host.open(grant.launcher);
          } catch {
            return reply("failed", 503);
          }
          // The launcher is not a login receipt. One shared watcher, never
          // relaunch a second process on a timeout or a second click.
          const visit = world.requestHome();
          watching = true;
          const until = now() + 95000;
          void world
            .openHome(visit, async () => {
              for (let i = 0; i < 36 && now() < until; i++) {
                await new Promise<void>((r) => {
                  const timer = setTimeout(r, 2300);
                  timer.unref?.();
                });
                const next = await probe();
                if (next.stage === "running") return true;
                if (next.stage === "conflict" || next.stage === "missing") return false;
              }
              return false;
            })
            .then((ok) => {
              failed = !ok;
              visit.dispose();
              watching = false;
            });
          return reply("starting");
        } finally {
          opening = false;
        }
      }
      const current = await probe();
      if (current.stage === "running") {
        failed = false;
        ticket = undefined;
        return reply("running");
      }
      if (opening || watching) return reply("starting");
      if (verb === "status" && failed) return reply("failed");
      if (
        verb === "prepare" &&
        current.launcher &&
        (current.stage === "ready" || current.stage === "primary")
      ) {
        const value = randomUUID();
        ticket = {
          value,
          until: now() + 60000,
          origin: u.origin,
          launcher: current.launcher,
          stage: current.stage,
        };
        return reply(current.stage, 200, value);
      }
      return reply(current.stage);
    } catch {
      return reply("unknown", 503);
    }
  };
}
