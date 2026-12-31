import type { WorkbenchPackage, WorkbenchResponse } from "@prismshadow/penguin-server/plugin";

/**
 * Penguin Workbench entry for @penguinharness/ema-studio.
 *
 * Companion data and World endpoints remain under the EMA host's
 * HttpModule routes (`/api/plugins/@penguinharness/use-ema/*`). This workbench
 * provides the App Center / `card.onboarding` entry and exposes host-scoped
 * Agent queries when needed.
 */
export function createEmaWorkbench(): WorkbenchPackage {
  return {
    modules: {
      Workbench: {
        create({ use }) {
          const host = use.host;
          return {
            api: {
              main: {
                async handle(req): Promise<WorkbenchResponse> {
                  const subPath = (req.path || "").replace(/^\/api/, "").replace(/\/$/, "") || "/";

                  if (req.method === "GET" && (subPath === "/" || subPath === "/health")) {
                    return { body: { ok: true, workbench: "ema" } };
                  }

                  if (req.method === "GET" && subPath === "/agents") {
                    const agents = typeof host.listAgents === "function" ? host.listAgents() : [];
                    return { body: { agents } };
                  }

                  return { status: 404, body: { error: `not_found: ${req.method} ${req.path}` } };
                },
              },
            },
          };
        },
      },
    },
  };
}

export default createEmaWorkbench();
