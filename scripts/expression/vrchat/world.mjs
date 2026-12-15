/** Foreground Windows adapter. Only --home may open the official client.
 * --attach and --observe-login are strictly observational; no fallback to launch.
 * There is no link, password, browser, OSC or instance-joining input here. */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { VrcWorld } from "../../../packages/ema/src/worlds/vrc.ts";

const args = process.argv.slice(2);
if (args.length !== 1 || !["--home", "--attach", "--observe-login"].includes(args[0])) {
  console.error(
    "Use --home to request Profile 1, --attach to check, or --observe-login after seeing the login screen.",
  );
  process.exit(64);
}
if (process.platform !== "win32") {
  console.error("Requires a Windows desktop with VRChat already installed.");
  process.exit(69);
}
const [mode] = args;
const world = new VrcWorld("local-companion");
const visit = world.requestHome();
function probe() {
  return new Promise((resolve, reject) => {
    const script = fileURLToPath(new URL("./enter.py", import.meta.url));
    const child = spawn(
      "python",
      ["-B", "-X", "utf8", script, mode === "--home" ? "--home" : "--attach-only"],
      { stdio: ["ignore", "inherit", "inherit"], shell: false, windowsHide: true },
    );
    child.once("error", reject);
    child.once("exit", (code) => resolve(code === 0));
  });
}
const opened = await world.openHome(visit, probe);
if (opened && mode === "--observe-login") world.observed(visit, "login");
console.log(JSON.stringify(world.status()));
if (!opened) process.exitCode = 75;
