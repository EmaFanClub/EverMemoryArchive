/**
 * Desktop-only VRC capability on Penguin's authenticated local use-ema route.
 * Nothing supplied by a page, actor or world is interpreted as a path, argument
 * or destination. A process is evidence of a window, never of an account.
 */
import { randomUUID } from "node:crypto";
import { VrcWorld } from "@prism-shadow/EverMemoryArchive";
import {
  canStart,
  desktop,
  startDesktop,
  type Candidate,
  type DesktopHost,
  type Snapshot,
  type Stage,
} from "./vrc-transport.js";
export type { DesktopHost } from "./vrc-transport.js";

export function createVrcDesktop(host: DesktopHost = desktop, now: () => number = Date.now) {
  let ticket: (Candidate & { value: string; until: number; origin: string }) | undefined;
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
          const launch = await startDesktop(host, grant, { valid: () => now() < grant.until });
          if (launch.stage !== "launched") {
            if (launch.stage === "expired") return reply("expired", 409);
            if (launch.stage === "failed") return reply("failed", 503);
            return reply(launch.stage);
          }
          const visit = world.requestHome();
          watching = true;
          void world
            .openHome(visit, () => launch.running)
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
      if (verb === "prepare") ticket = undefined;
      const current = await probe();
      if (ticket && (ticket.launcher !== current.launcher || ticket.stage !== current.stage))
        ticket = undefined;
      if (current.stage === "running") {
        failed = false;
        return reply("running");
      }
      if (opening || watching) return reply("starting");
      if (verb === "status" && failed) return reply("failed");
      if (verb === "prepare" && canStart(current)) {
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
      ticket = undefined;
      return reply("unknown", 503);
    }
  };
}
