import type { WorkbenchPackage, WorkbenchResponse } from "@prismshadow/penguin-server/plugin";

// Companion data and World endpoints belong to the authenticated use-ema API.
export function createEmaWorkbench(): WorkbenchPackage {
  return {
    modules: {
      Workbench: {
        create() {
          return {
            api: {
              main: {
                async handle(req): Promise<WorkbenchResponse> {
                  const subPath = (req.path || "").replace(/^\/api/, "").replace(/\/$/, "") || "/";

                  if (req.method === "GET" && (subPath === "/" || subPath === "/health")) {
                    return { body: { ok: true, workbench: "ema" } };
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
