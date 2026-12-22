/** Foreground Windows adapter. Only --home may open the official client.
 * --attach and --observe-login are strictly observational; no fallback to launch.
 * There is no link, password, browser, OSC or instance-joining input here. */
import { VrcWorld } from "../../../packages/ema/src/worlds/vrc.ts";
import {
  canStart,
  desktop,
  startDesktop,
} from "../../../packages/use-ema/src/services/vrc-transport.ts";

export async function runWorld(args, host = desktop, platform = process.platform) {
  if (args.length !== 1 || !["--home", "--attach", "--observe-login"].includes(args[0]))
    return {
      code: 64,
      error:
        "Use --home to request Profile 1, --attach to check, or --observe-login after seeing the login screen.",
    };
  if (platform !== "win32")
    return { code: 69, error: "Requires a Windows desktop with VRChat already installed." };

  const [mode] = args;
  const world = new VrcWorld("local-companion");
  const visit = world.requestHome();
  const opened = await world.openHome(visit, async () => {
    const current = await host.probe();
    if (current.stage === "running") return true;
    if (mode !== "--home" || !canStart(current)) return false;
    const launch = await startDesktop(host, current, { foreground: true });
    return launch.stage === "launched" ? launch.running : launch.stage === "running";
  });
  if (opened && mode === "--observe-login") world.observed(visit, "login");
  const status = world.status();
  visit.dispose();
  return { code: opened ? 0 : 75, status };
}

if (import.meta.main) {
  const result = await runWorld(process.argv.slice(2));
  if (result.error) console.error(result.error);
  else console.log(JSON.stringify(result.status));
  process.exitCode = result.code;
}
