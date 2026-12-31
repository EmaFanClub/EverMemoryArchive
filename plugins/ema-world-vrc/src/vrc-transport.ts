/**
 * One Windows capability shared by the local Studio route and foreground CLI.
 * No account reads, custom destinations, arbitrary flags or shell launch.
 */
import { execFile, spawn } from "node:child_process";
import { lstatSync } from "node:fs";
import { win32 as path } from "node:path";
import { promisify } from "node:util";

export type Stage =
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
export type Snapshot = { stage: Stage; launcher?: string };
export type Candidate = { stage: "primary" | "ready"; launcher: string };
export interface DesktopHost {
  probe(): Promise<Snapshot>;
  open(exe: string): Promise<void>;
}

const localOsc = "--osc=19020:127.0.0.1:19021";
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
  localOsc,
];

// Pure policy, also exercised against synthetic process lists. Only the stage
// and the official launcher path leave PowerShell, never process arguments.
export const profilePolicy = String.raw`
$busy=@($listeners | Where-Object { $_.Port -in 19020,19021 }).Count
$primary=0;$bound=0;$blocked=$false;$incomplete=$false;$starting=$false
foreach($proc in $processes) {
  if ($proc.Name -in 'launch.exe','start_protected_game.exe') { $starting=$true;continue }
  if ($proc.Name -ne 'VRChat.exe' -or !$proc.ExecutablePath -or [string]::IsNullOrWhiteSpace($proc.CommandLine)) { $incomplete=$true;continue }
  if ($proc.ExecutablePath -ne $client) { $blocked=$true;continue }
  $tokens=[regex]::Matches($proc.CommandLine,'(?<!\S)(?:"[^"]*"|[^"\s]+)(?=\s|$)')
  $opts=@($tokens | ForEach-Object {$_.Value.Trim('"')} | Where-Object {$_ -match '^--(?:profile|osc|no-vr)'})
  if ($opts.Count -ne [regex]::Matches($proc.CommandLine,'(?i)--(?:profile|osc|no-vr)').Count) { $incomplete=$true;continue }
  $profile=@($opts | Where-Object {$_ -like '--profile*'})
  $osc=@($opts | Where-Object {$_ -like '--osc*'})
  $desktop=@($opts | Where-Object {$_ -like '--no-vr*'})
  if ($desktop.Count -gt 1 -or ($desktop.Count -and $desktop[0] -cne '--no-vr')) { $blocked=$true;continue }
  if ($profile.Count -eq 1 -and $profile[0] -ceq '--profile=1' -and $osc.Count -eq 1 -and $osc[0] -ceq '${localOsc}' -and $desktop.Count) { $bound++;continue }
  if ($profile.Count -gt 1 -or ($profile.Count -and $profile[0] -cne '--profile=0') -or $osc.Count -gt 1) { $blocked=$true;continue }
  if ($osc.Count) {
    if ($osc[0] -cnotmatch '^--osc=([0-9]{1,5}):[^:\s]+:([0-9]{1,5})$') { $blocked=$true;continue }
    $ports=@([int]$Matches[1],[int]$Matches[2])
    if (@($ports | Where-Object {$_ -in 19020,19021 -or $_ -lt 1 -or $_ -gt 65535}).Count) { $blocked=$true;continue }
  }
  $primary++
}
$stage=if ($incomplete) {'unknown'} elseif ($blocked -or $bound -gt 1 -or $primary -gt 1) {'conflict'} elseif ($bound) {'running'} elseif ($starting) {'starting'} elseif ($busy) {'conflict'} elseif ($primary) {'primary'} else {'ready'}
@{launcher=$exe;stage=$stage} | ConvertTo-Json -Compress
`;

const inspect = String.raw`
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$exe=Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Steam\steamapps\common\VRChat\launch.exe'
$key='Registry::HKEY_CLASSES_ROOT\vrchat\shell\open\command'
if (Test-Path -LiteralPath $key) {
  $reg=(Get-Item -LiteralPath $key).GetValue('')
  if ($reg -notmatch '^"([A-Z]:\\[^"]+\\steamapps\\common\\VRChat\\launch\.exe)"\s') { throw 'Unrecognized launcher' }
  $exe=$Matches[1]
}
$client=Join-Path (Split-Path -Parent $exe) 'VRChat.exe'
$processes=Get-CimInstance Win32_Process -Filter "Name='VRChat.exe' OR Name='launch.exe' OR Name='start_protected_game.exe'"
$listeners=[Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveUdpListeners()
${profilePolicy}
`;

export function parseProbe(stdout: string, isFile: (file: string) => boolean): Snapshot {
  const { stage, launcher } = JSON.parse(stdout.trim().replace(/^\uFEFF/, ""));
  if (!["ready", "primary", "running", "conflict", "starting"].includes(stage))
    return { stage: "unknown" };
  if (
    typeof launcher !== "string" ||
    !/^[A-Z]:\\(?:[^\\/:*?"<>|\x00-\x1f]+\\)*steamapps\\common\\VRChat\\launch\.exe$/i.test(
      launcher,
    ) ||
    path.normalize(launcher) !== launcher ||
    !isFile(launcher) ||
    !isFile(path.join(path.dirname(launcher), "VRChat.exe"))
  )
    return { stage: "missing" };
  return { stage, launcher };
}

export function windowsDesktop(child: {
  execFile: typeof execFile;
  spawn: typeof spawn;
}): DesktopHost {
  return {
    async probe() {
      if (process.platform !== "win32") return { stage: "unsupported" };
      const sys = process.env.SystemRoot;
      if (!sys) return { stage: "unknown" };
      try {
        const exe = path.join(sys, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
        const { stdout } = await promisify(child.execFile)(
          exe,
          ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", inspect],
          { timeout: 8500, windowsHide: true, maxBuffer: 8192, encoding: "utf8" },
        );
        return parseProbe(
          stdout,
          (file) => lstatSync(file, { throwIfNoEntry: false })?.isFile() === true,
        );
      } catch {
        return { stage: "unknown" };
      }
    },
    async open(exe) {
      await new Promise<void>((ok, fail) => {
        const p = child.spawn(exe, [...args], {
          cwd: path.dirname(exe),
          shell: false,
          stdio: "ignore",
        });
        p.once("error", fail);
        p.once("spawn", () => {
          p.unref();
          ok();
        });
      });
    },
  };
}

export const desktop = windowsDesktop({ execFile, spawn });

export function canStart(s: Snapshot): s is Candidate {
  return (s.stage === "ready" || s.stage === "primary") && !!s.launcher;
}

async function watch(host: DesktopHost, launcher: string, foreground: boolean) {
  const deadline = Date.now() + (foreground ? 110000 : 95000);
  let consecutive = 0;
  try {
    for (let i = 0; i < (foreground ? 111 : 36) && Date.now() < deadline; i++) {
      if (i || !foreground)
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, foreground ? 1000 : 2300);
          if (!foreground) timer.unref?.();
        });
      const next = await host.probe();
      if (Date.now() >= deadline || (next.launcher && next.launcher !== launcher)) return false;
      if (["conflict", "missing", "unsupported"].includes(next.stage)) return false;
      consecutive = next.stage === "running" ? consecutive + 1 : 0;
      if (consecutive >= (foreground ? 4 : 1)) return true;
    }
  } catch {
    // A failed observation is not a launch or login receipt.
  }
  return false;
}

const pending = new WeakSet<DesktopHost>();
type Launch = { stage: Stage } | { stage: "launched"; running: Promise<boolean> };

// Re-check both the profile census and the launcher *after* approval. Never
// retry a spawn, and don't release the slot just because the wrapper started.
export async function startDesktop(
  host: DesktopHost,
  approved: Candidate,
  options: { foreground?: boolean; valid?: () => boolean } = {},
): Promise<Launch> {
  if (pending.has(host)) return { stage: "starting" };
  pending.add(host);
  let watching = false;
  try {
    const current = await host.probe();
    if (current.launcher && current.launcher !== approved.launcher) return { stage: "expired" };
    if (!canStart(current))
      return {
        stage: current.stage === "primary" || current.stage === "ready" ? "unknown" : current.stage,
      };
    if (current.stage !== approved.stage || options.valid?.() === false)
      return { stage: "expired" };
    try {
      await host.open(approved.launcher);
    } catch {
      return { stage: "failed" };
    }
    watching = true;
    const running = watch(host, approved.launcher, !!options.foreground).finally(() =>
      pending.delete(host),
    );
    return { stage: "launched", running };
  } catch {
    return { stage: "unknown" };
  } finally {
    if (!watching) pending.delete(host);
  }
}
