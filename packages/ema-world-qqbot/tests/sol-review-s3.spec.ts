import { describe, expect, it } from "vitest";
import { extractObserverFacesFromPushPayload } from "../src/observer.js";

describe("Sol-Review Wave S3 Stability Regressions (packages/ema-world-qqbot)", () => {
  it("caps observer push batch size at 32 and rejects non-HTTPS / private SSRF URLs", () => {
    const faces = Array.from({ length: 60 }, (_, idx) => ({
      summary: `sticker_${idx}`,
      url: `https://gxh.vip.qq.com/item/${idx}.png`,
    }));
    const accepted = extractObserverFacesFromPushPayload({ faces });
    expect(accepted).toHaveLength(32);

    const ssrf = extractObserverFacesFromPushPayload({
      faces: [
        { summary: "loopback", url: "https://127.0.0.1/secret.png" },
        { summary: "meta", url: "https://169.254.169.254/latest/meta-data/" },
        { summary: "lan", url: "https://192.168.1.1/admin.png" },
        { summary: "http-clear", url: "http://example.com/a.png" },
        { summary: "creds", url: "https://user:pass@gxh.vip.qq.com/a.png" },
        { summary: "valid", url: "https://gxh.vip.qq.com/ok.png" },
      ],
    });
    expect(ssrf).toHaveLength(1);
    expect(ssrf[0].summary).toBe("[valid]");
  });
});
