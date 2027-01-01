import { Hono } from "hono";
import { createUseEmaRoutes, type UseEmaRoutesDeps } from "../src/routes.js";

export const studioPath = "/api/plugins/@penguinharness/use-ema";
type User = { userId: string; isAdmin: boolean };

// Supply only the identity that Penguin normally adds. The real routes decide access.
export function studioApp(deps: UseEmaRoutesDeps | Hono, user: User, sessionVia = "desktop", path = studioPath) {
  const app = new Hono<{ Variables: { user: User; sessionVia: string } }>();
  app.use("*", async (c, next) => {
    c.set("user", user);
    c.set("sessionVia", sessionVia);
    await next();
  });
  return app.route(path, deps instanceof Hono ? deps : createUseEmaRoutes(deps));
}

export function studioWrite(app: ReturnType<typeof studioApp>) {
  return (method: string, path: string, body?: object, edit?: object) => app.request(studioPath + path, {
    method, body: JSON.stringify(body), headers: {
      "Content-Type": "application/json",
      ...(edit && { "X-Ema-Edit": encodeURIComponent(JSON.stringify(edit)) }),
    },
  });
}
