export const WORLD_ID = "web";
export function createWorld() {
  let cancelled = false, personaId = null, turn;
  return {
    setupStatus() {
      return { configured: true, connection: "ready", defaultBinding: { personaId, hasOverrides: false } };
    },
    setDefaultPersona(id) { personaId = id; },
    recordStudioTurn(input) { turn = input; },
    start({ router }) {
      const handles = [
        router.serve("/world/web", () => ({ pid: process.pid, cancelled, turn })),
        router.serve("/world/web/bytes", ctx => new Response(ctx.rawBodyBytes, { status: 201 })),
        router.serve("/world/web/events", () => new Response(new ReadableStream({
          start(controller) { controller.enqueue(new TextEncoder().encode("data: open\n\n")); },
          cancel() { cancelled = true; },
        }), { headers: { "content-type": "text/event-stream" } })),
        router.serve("/world/web/exit", () => process.exit(1)),
      ];
      return { dispose: () => handles.forEach(h => h.dispose()) };
    },
  };
}
