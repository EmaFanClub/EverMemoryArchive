import { createHmac, timingSafeEqual } from "node:crypto";
import { canonicalJson } from "./canonicalize";
import { MutationError } from "./types";
export interface FactTokenClaims {
  tokenVersion: 1;
  realmId: string;
  worldId: string;
  factClass: string;
  epoch: number;
  factCursor: string;
  privacyRevision: number;
}
export class FactTokenCodec {
  constructor(private readonly secret: string) {
    if (secret.length < 16)
      throw new Error("isolated token secret must be at least 16 characters");
  }
  mint(claims: FactTokenClaims): string {
    const body = Buffer.from(canonicalJson(claims)).toString("base64url");
    return `${body}.${createHmac("sha256", this.secret).update(body).digest("base64url")}`;
  }
  verify(token: string): FactTokenClaims {
    const [body, mac, extra] = token.split(".");
    if (!body || !mac || extra)
      throw new MutationError("INVALID_COMMAND", "Invalid fact token");
    const expected = createHmac("sha256", this.secret).update(body).digest();
    const got = Buffer.from(mac, "base64url");
    if (got.length !== expected.length || !timingSafeEqual(got, expected))
      throw new MutationError(
        "INVALID_COMMAND",
        "Invalid fact token signature",
      );
    return JSON.parse(
      Buffer.from(body, "base64url").toString(),
    ) as FactTokenClaims;
  }
  compare(a: string, b: string): number {
    const x = this.verify(a),
      y = this.verify(b);
    if (
      x.realmId !== y.realmId ||
      x.worldId !== y.worldId ||
      x.factClass !== y.factClass ||
      x.epoch !== y.epoch ||
      x.privacyRevision !== y.privacyRevision
    )
      throw new MutationError(
        "SCOPE_MISMATCH",
        "Fact tokens have different lineages",
      );
    return BigInt(x.factCursor) < BigInt(y.factCursor)
      ? -1
      : BigInt(x.factCursor) > BigInt(y.factCursor)
        ? 1
        : 0;
  }
}
