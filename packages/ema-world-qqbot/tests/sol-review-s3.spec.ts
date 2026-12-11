import { describe, expect, it } from "vitest";
import { extractObserverFacesFromPushPayload } from "../src/observer.js";
import {
  hasRecentFlowMessage,
  normalizeFlowDedupeText,
  recordRecentFlowMessage,
} from "../src/world-helpers.js";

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

  it("deduplicates identical official and observer group messages across [图片] and repeated face tags", () => {
    const t0 = 1_700_000_000_000;
    const normOfficial = normalizeFlowDedupeText("[委屈] [图片]");
    const normObserver = normalizeFlowDedupeText("[委屈] [委屈]");
    expect(normOfficial).toBe("[委屈]");
    expect(normObserver).toBe("[委屈]");

    const ring = recordRecentFlowMessage(undefined, normObserver, t0);
    expect(hasRecentFlowMessage(ring, normOfficial, t0 + 700, 5_000)).toBe(true);
    expect(hasRecentFlowMessage(ring, normOfficial, t0 + 6_000, 5_000)).toBe(false);
  });
});
