/**
 * A second, opt-in use of a finished observation. The local adapter owns
 * the grant and the ephemeral pixels. A thought is never an observation.
 */
export type LocalPhotograph = Readonly<{
  kind: "past-view"; proof: string; capturedAt: number; jpeg: string;
}>;
type Exposure = {
  id: string; digest: string; capturedAt: number; jpeg: string;
  grant: string; // Local lease at exposure, rotated on every change.
};
type Receipt = { id: string; phase: string; proof?: string; keepPhoto?: boolean };
const sha = /^[a-f0-9]{64}$/;
const jpegUrl = /^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+={0,2}$/;

export function isLocalPhotograph(value: unknown): value is LocalPhotograph {
  if (!value || typeof value !== "object") return false;
  const p = value as Partial<LocalPhotograph>;
  return p.kind === "past-view" && typeof p.proof === "string" && sha.test(p.proof)
    && Number.isSafeInteger(p.capturedAt) && p.capturedAt! > 0
    && typeof p.jpeg === "string" && p.jpeg.length > 700 && p.jpeg.length <= 180000
    && jpegUrl.test(p.jpeg);
}

/** Called only with a live adapter's own digest over the exact image + metadata.
 * Never reconstruct an exposure from chat, an Inspector log or a replay. */
export function acceptPhotograph(exposure: Exposure, receipt: Receipt,
                                 currentGrant: string | undefined, now: number): LocalPhotograph | undefined {
  if (!currentGrant || exposure.grant !== currentGrant ||
      !exposure.id || exposure.id !== receipt.id || receipt.phase !== "used" ||
      receipt.keepPhoto !== true || exposure.digest !== receipt.proof ||
      !Number.isSafeInteger(now) || exposure.capturedAt > now || now - exposure.capturedAt >= 120000) return;
  const photo = { kind: "past-view" as const, proof: exposure.digest,
    capturedAt: exposure.capturedAt, jpeg: exposure.jpeg };
  return isLocalPhotograph(photo) ? Object.freeze(photo) : undefined;
}
