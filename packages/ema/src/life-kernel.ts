// Standalone bridge only. Penguin imports the same core directly. The
// allowlist is closed: no arbitrary imports, method calls or code in messages.
import { driveLife, lifeDeadline, lifeInterval, pageDeadline, nextPulse, resumeLife, type LifePort } from "./life-cycle.js";
import { residentCommand } from "./worlds/resident.js";
import { lingeringCommand } from "./cognition/lingering.js";

type Effects = (name: string, data?: unknown) => Promise<any>;
export async function execute(op: string, data: any, effect: Effects) {
  switch (op) {
    case "world": return residentCommand(data);
    case "lingering": return lingeringCommand(data);
    case "restore": return resumeLife(data.now, data.previous ?? undefined);
    case "seconds": return lifeInterval(data);
    case "alarm": return lifeDeadline(data.interval, data);
    case "page-end": return pageDeadline(data.now, data.next, data.last);
    case "wait": return nextPulse(data, data.heartbeat);
    case "serve":
    case "tick":
    case "invited": {
      const port: LifePort = {
        frame: () => effect("frame", null),
        idle: () => effect("idle", null),
        begin: () => effect("begin", null),
        choose: () => effect("choose", null),
        apply: seconds => effect("apply", seconds),
        finish: outcome => effect("finish", outcome),
        wait: () => effect("wait", null),
      };
      await driveLife(port, op);
      return null;
    }
    default: throw TypeError("unknown operation");
  }
}
