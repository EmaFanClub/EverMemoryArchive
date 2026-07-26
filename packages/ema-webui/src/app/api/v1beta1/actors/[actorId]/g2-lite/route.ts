export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RB2_DISABLED_RESPONSE = {
  ok: false,
  error: {
    code: "RB2_G2_LITE_DISABLED",
    message: "G2 Safety/Lite is unavailable pending fresh approval.",
  },
} as const;

/**
 * RB2 fail-closed tombstone for the historical G2 Safety/Lite WebUI endpoint.
 *
 * Do not connect this route to an EMA server, provider, authority store, or
 * outbound channel before fresh approval and execution authorization. The
 * historical Safety/Lite work is isolated engineering evidence only; it does
 * not replace Full G2 or grant release credit.
 */
export async function POST() {
  return Response.json(RB2_DISABLED_RESPONSE, {
    status: 404,
    headers: { "cache-control": "no-store" },
  });
}
