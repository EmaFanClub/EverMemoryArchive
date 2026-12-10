import type { EmaActionDoc } from "./types.js";

export const BILIBILI_ACTION_DOCS: ReadonlyArray<EmaActionDoc> = [
  {
    name: "post.publish",
    description: "Publishes a new dynamic post to Bilibili",
    parameters: {
      message: {
        type: "string",
        required: true,
        description: "Content of the dynamic post to publish",
      },
    },
    rateLimit: "1/15s",
    example: {
      message: "【EverMemoryArchive】Ema 伴侣系统运行测试：记忆归档与动态感知连接正常 ✨",
    },
  },
  {
    name: "comment.reply",
    description: "Replies to a video or dynamic comment thread",
    parameters: {
      targetId: {
        type: "string",
        required: true,
        description: "Target video (bvid/video:BV...) or opus target ID",
      },
      message: {
        type: "string",
        required: true,
        description: "Comment reply text",
      },
      rootId: {
        type: "string",
        required: false,
        description: "Optional root comment rpid for threaded replies",
      },
    },
    rateLimit: "20/minute",
    example: { targetId: "video:BV1xx411c7mD", message: "感谢您的支持与评论！" },
  },
  {
    name: "comment.like",
    description: "Likes a comment under a video or dynamic post",
    parameters: {
      postId: {
        type: "string",
        required: true,
        description: "Target post or video/dynamic ID",
      },
      commentId: {
        type: "string",
        required: true,
        description: "Target comment rpid to like",
      },
    },
    rateLimit: "30/minute",
    example: { postId: "video:BV1xx411c7mD", commentId: "9988776655" },
  },
  {
    name: "danmaku.send",
    description: "Sends a live danmaku (barrage) message to a Bilibili live room",
    parameters: {
      roomId: {
        type: "string",
        required: true,
        description: "Live room ID",
      },
      message: {
        type: "string",
        required: true,
        description: "Danmaku message text",
      },
      color: {
        type: "string",
        required: false,
        description: "Optional font color hex code",
      },
    },
    rateLimit: "30/minute",
    example: { roomId: "123456", message: "欢迎来到直播间！" },
  },
  {
    name: "dm.send",
    description: "Sends a direct message to a fan or user",
    parameters: {
      mid: {
        type: "string",
        required: true,
        description: "Target fan MID",
      },
      message: {
        type: "string",
        required: true,
        description: "Direct message content",
      },
    },
    rateLimit: "30/minute",
    example: { mid: "1001", message: "私信已收到，感谢您的反馈！" },
  },
  {
    name: "danmaku.thank_gift",
    description: "Broadcasts a thank-you message for gift donation in a live room",
    parameters: {
      roomId: { type: "string", required: true, description: "Live room ID" },
      uname: { type: "string", required: true, description: "Gifter user name" },
      giftName: { type: "string", required: true, description: "Gift name" },
      num: { type: "number", required: false, description: "Number of gifts" },
    },
    rateLimit: "30/minute",
    example: { roomId: "123456", uname: "Sakana", giftName: "辣条", num: 10 },
  },
  {
    name: "danmaku.thank_superchat",
    description: "Broadcasts a thank-you message for SuperChat in a live room",
    parameters: {
      roomId: { type: "string", required: true, description: "Live room ID" },
      uname: { type: "string", required: true, description: "SuperChat sender user name" },
      price: { type: "number", required: true, description: "SuperChat donation amount in RMB" },
    },
    rateLimit: "30/minute",
    example: { roomId: "123456", uname: "Sakana", price: 50 },
  },
  {
    name: "danmaku.thank_guard",
    description: "Broadcasts a thank-you message for Guard or Captain membership",
    parameters: {
      roomId: { type: "string", required: true, description: "Live room ID" },
      uname: { type: "string", required: true, description: "Buyer user name" },
      guardLevel: {
        type: "number",
        required: true,
        description: "Guard level (1: Governor, 2: Admiral, 3: Captain)",
      },
    },
    rateLimit: "30/minute",
    example: { roomId: "123456", uname: "Sakana", guardLevel: 3 },
  },
  {
    name: "browse",
    description:
      "Browses Bilibili home feed or keyword search via real Playwright browser profile and indexes items into RFC-0002 feed channel",
    parameters: {
      keyword: {
        type: "string",
        required: false,
        description: "Optional search keyword; omit for home recommendation feed",
      },
      maxItems: {
        type: "number",
        required: false,
        description: "Maximum number of video cards to extract (default: 10, max: 20)",
      },
    },
    rateLimit: "6/minute",
    example: { keyword: "猫猫", maxItems: 8 },
  },
  {
    name: "inspect",
    description:
      "L1 text-only inspection of a Bilibili video page (title, author, description, tags, stats, top comments; zero multimodal cost)",
    parameters: {
      bvid: { type: "string", required: true, description: "Bilibili BV ID or video URL" },
      trigger: {
        type: "string",
        required: false,
        description: "user_request | idle_wakeup | manual_test",
      },
    },
    rateLimit: "10/minute",
    example: { bvid: "BV1XL1AzZERs", trigger: "idle_wakeup" },
  },
  {
    name: "watch",
    description:
      "L2 visual keyframe inspection of a Bilibili video (gated by dual-track BudgetGate; degrades to L1 metadata if budget capped)",
    parameters: {
      bvid: { type: "string", required: true, description: "Bilibili BV ID or video URL" },
      maxFrames: { type: "number", required: false, description: "Keyframes to sample (1..4)" },
      trigger: {
        type: "string",
        required: false,
        description: "user_request | idle_wakeup | manual_test",
      },
    },
    rateLimit: "4/minute",
    example: { bvid: "BV1XL1AzZERs", maxFrames: 4, trigger: "user_request" },
  },
  {
    name: "listen",
    description:
      "L2/L3 native audio listening of a Bilibili video clip via MMSP multimodal model (gated by dual-track BudgetGate; degrades to L1 if capped)",
    parameters: {
      bvid: { type: "string", required: true, description: "Bilibili BV ID or video URL" },
      mode: {
        type: "string",
        required: false,
        description: "clip (default 45s) | full (up to 240s, requires user_request or approval)",
      },
      clipSeconds: {
        type: "number",
        required: false,
        description:
          "Audio clip duration in seconds (default: 45, max: policy.maxListenClipSeconds)",
      },
      trigger: {
        type: "string",
        required: false,
        description: "user_request | idle_wakeup | manual_test",
      },
    },
    rateLimit: "4/minute",
    example: { bvid: "BV1XL1AzZERs", mode: "clip", clipSeconds: 45, trigger: "user_request" },
  },
];

export function listBilibiliActions(): EmaActionDoc[] {
  return [...BILIBILI_ACTION_DOCS];
}

export function getBilibiliActionDoc(name: string): EmaActionDoc | null {
  const norm = name.toLowerCase();
  return BILIBILI_ACTION_DOCS.find((a) => a.name.toLowerCase() === norm) || null;
}
