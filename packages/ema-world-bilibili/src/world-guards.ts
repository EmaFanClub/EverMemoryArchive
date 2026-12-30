import { BilibiliRateLimitError, type BilibiliRateLimitConfig } from "./types.js";

export const BILIBILI_OUTBOUND_ACTIONS: ReadonlySet<string> = new Set([
  "comment.like",
  "post.publish",
  "dynamic.publish",
  "comment.reply",
  "danmaku.send",
  "dm.send",
]);

export function normalizeBilibiliPartTarget(
  raw: string,
  targets: { rooms: string[]; dmTargets: string[]; videoTargets: string[] },
): string {
  const trimmed = raw.trim();
  if (BILIBILI_OUTBOUND_ACTIONS.has(trimmed)) return trimmed;
  if (trimmed.startsWith("bilibili:live_room:")) {
    return `room:${trimmed.replace("bilibili:live_room:", "")}`;
  }
  if (trimmed.startsWith("bilibili:video:") || trimmed.startsWith("bilibili:opus:")) {
    return trimmed.replace("bilibili:", "");
  }
  if (trimmed.startsWith("bilibili:dynamic")) return "dynamic";
  if (trimmed.startsWith("bilibili:space")) return "space";
  if (
    trimmed.startsWith("room:") ||
    trimmed.startsWith("video:") ||
    trimmed.startsWith("opus:") ||
    trimmed.startsWith("dm:")
  ) {
    return trimmed;
  }
  if (targets.rooms.includes(trimmed)) return `room:${trimmed}`;
  if (targets.dmTargets.includes(trimmed)) return `dm:${trimmed}`;
  if (targets.videoTargets.includes(`video:${trimmed}`)) return `video:${trimmed}`;
  return trimmed;
}

export class BilibiliRateLimiter {
  private readonly lastDanmakuTimestamps: Map<string, number[]> = new Map();
  private readonly lastCommentTimestamps: Map<string, number> = new Map();
  private readonly lastDmTimestamps: Map<string, number> = new Map();
  private lastDynamicTime = 0;

  constructor(private readonly rateLimits: Required<BilibiliRateLimitConfig>) {}

  checkDanmaku(roomId: string, now: number): void {
    let history = this.lastDanmakuTimestamps.get(roomId);
    if (!history) {
      history = [];
      this.lastDanmakuTimestamps.set(roomId, history);
    }
    const cutoff = now - 60000;
    while (history.length > 0 && history[0] < cutoff) {
      history.shift();
    }
    if (history.length > 0) {
      const last = history[history.length - 1];
      if (now - last < this.rateLimits.danmakuMinIntervalMs) {
        throw new BilibiliRateLimitError(
          `Danmaku rate limit exceeded for room ${roomId}: minimum interval is ${this.rateLimits.danmakuMinIntervalMs}ms`,
        );
      }
    }
    if (history.length >= this.rateLimits.danmakuMaxPerMinute) {
      throw new BilibiliRateLimitError(
        `Danmaku rate limit exceeded for room ${roomId}: maximum ${this.rateLimits.danmakuMaxPerMinute} per minute`,
      );
    }
    history.push(now);
  }

  checkComment(targetId: string, now: number): void {
    const last = this.lastCommentTimestamps.get(targetId);
    if (last && now - last < this.rateLimits.commentMinIntervalMs) {
      throw new BilibiliRateLimitError(
        `Comment rate limit exceeded for target ${targetId}: minimum interval is ${this.rateLimits.commentMinIntervalMs}ms`,
      );
    }
    this.lastCommentTimestamps.set(targetId, now);
  }

  checkDm(mid: string, now: number): void {
    const last = this.lastDmTimestamps.get(mid);
    if (last && now - last < this.rateLimits.dmMinIntervalMs) {
      throw new BilibiliRateLimitError(
        `DM rate limit exceeded for mid ${mid}: minimum interval is ${this.rateLimits.dmMinIntervalMs}ms`,
      );
    }
    this.lastDmTimestamps.set(mid, now);
  }

  checkDynamic(now: number): void {
    const minInterval = this.rateLimits.dynamicMinIntervalMs;
    const elapsed = now - this.lastDynamicTime;
    if (elapsed < minInterval) {
      const waitSec = Math.ceil((minInterval - elapsed) / 1000);
      throw new BilibiliRateLimitError(
        `Bilibili dynamic rate limit exceeded: minimum interval is ${this.rateLimits.dynamicMinIntervalMs}ms (${waitSec}s remaining)`,
      );
    }
    this.lastDynamicTime = now;
  }
}
