/**
 * @prism-shadow/ema - Bilibili L1/L2/L3 Video Inspect, Keyframe Watch & Native Audio Listen
 *
 * Uses Playwright real Chrome (zero `ffmpeg` / zero `yt-dlp` binary dependency):
 * - L1 (`inspect`): extracts video description, tags, stats, top comments from authenticated page.
 * - L2 (`watch`): captures up to 4 compressed JPEG keyframes and sends via MMSP `inline_data.done`.
 * - L2/L3 (`listen`): fetches Bilibili DASH audio stream inside the authenticated page, decodes &
 *   slices via Chrome's native Web Audio API (`OfflineAudioContext` -> 16kHz mono WAV), and sends
 *   directly to a native audio multimodal model (e.g. `penguin-go / gemini-4-argon`) via MMSP.
 *
 * Strictly obeys the Single-Actor Execution Invariant: sensory models ONLY return objective
 * factual observations (visual / musical perception) and NEVER speak as the companion.
 */

import fs from "node:fs";
import path from "node:path";
import { parse as parseToml } from "smol-toml";
import {
  computeActualTokenCostUsd,
  type EmaMediaModality,
} from "@prism-shadow/EverMemoryArchive/world-sdk";
import { loadChromiumLauncher, resolveSystemChromeExecutablePath } from "./cdp-browser.js";
import { checkInPageBilibiliNav } from "./login.js";

export interface BilibiliVideoMetadata {
  bvid: string;
  url: string;
  title: string;
  author: string;
  desc: string;
  tname: string;
  durationSec: number;
  tags: string[];
  stats: {
    view?: number;
    like?: number;
    coin?: number;
    favorite?: number;
    danmaku?: number;
    reply?: number;
  };
  coverUrl?: string;
  topComments: Array<{ author: string; content: string; likes?: number }>;
  hasAudioStream: boolean;
}

export interface BilibiliInspectResult {
  success: boolean;
  authenticated: boolean;
  modality: "metadata_only";
  bvid: string;
  url: string;
  metadata?: BilibiliVideoMetadata;
  message: string;
  captchaRequired?: boolean;
}

export interface BilibiliMediaSenseResult {
  success: boolean;
  authenticated: boolean;
  modality: EmaMediaModality;
  bvid: string;
  url: string;
  cached?: boolean;
  provider?: string;
  model?: string;
  audioSeconds?: number;
  frameCount?: number;
  promptTokens?: number;
  responseTokens?: number;
  costUsd?: number;
  metadata?: BilibiliVideoMetadata;
  observation?: string;
  honestyHint: string;
  message: string;
  captchaRequired?: boolean;
}

export interface MmspSenseCallInput {
  provider: string;
  model: string;
  prompt: string;
  inlineItems: Array<{ mimeType: string; data: Buffer }>;
  maxTokens?: number;
  projectConfigPath?: string;
  timeoutMs?: number;
}

export interface MmspSenseCallOutput {
  text: string;
  promptTokens: number;
  responseTokens: number;
  costUsd: number;
  provider: string;
  model: string;
}

export function extractBvidFromInput(raw: string): string | null {
  const trimmed = (raw || "").trim();
  if (!trimmed) return null;
  const m = trimmed.match(/\b(BV[a-zA-Z0-9]{8,14})\b/);
  return m ? m[1] : null;
}

function resolveChromeExecutablePath(explicitPath?: string): string | undefined {
  return resolveSystemChromeExecutablePath(explicitPath);
}

async function loadPlaywrightChromium(explicitPath?: string): Promise<any> {
  return loadChromiumLauncher(explicitPath);
}

function resolveProviderCredentials(
  provider: string,
  projectConfigPath?: string,
): { baseUrl: string; apiKey: string } {
  const candidates = [
    projectConfigPath,
    path.join(process.env.HOME || "", ".penguin", "data", "projects", "default_project", ".project_config.toml"),
  ].filter((p): p is string => Boolean(p && fs.existsSync(p)));

  for (const cfgPath of candidates) {
    try {
      const parsed = parseToml(fs.readFileSync(cfgPath, "utf8")) as Record<string, any>;
      const entry = parsed?.providers?.[provider];
      if (entry && typeof entry === "object") {
        const baseUrl =
          typeof entry.base_url === "string" && entry.base_url.trim()
            ? entry.base_url.trim().replace(/\/+$/, "")
            : provider === "penguin-go"
              ? "https://go.penguin.ooo/api/v1"
              : "";
        const apiKey =
          typeof entry.api_key === "string"
            ? entry.api_key.trim()
            : typeof entry.token === "string"
              ? entry.token.trim()
              : "";
        if (baseUrl) {
          return { baseUrl, apiKey };
        }
      }
    } catch {
      // Try next candidate
    }
  }

  if (provider === "penguin-go") {
    return { baseUrl: "https://go.penguin.ooo/api/v1", apiKey: "" };
  }
  throw new Error(`Unable to resolve provider '${provider}' base_url from Penguin .project_config.toml`);
}

/**
 * Calls an MMSP-compatible endpoint (`POST <baseUrl>/stream`) with inline binary payloads
 * (audio/wav, image/jpeg, etc.) using zero external SDK dependencies.
 */
export async function callMmspMultimodalSense(
  input: MmspSenseCallInput,
): Promise<MmspSenseCallOutput> {
  const { baseUrl, apiKey } = resolveProviderCredentials(input.provider, input.projectConfigPath);
  if (!apiKey && baseUrl.startsWith("https://")) {
    throw new Error(`Provider '${input.provider}' has no configured api_key/token in .project_config.toml`);
  }

  const contentItems: Array<Record<string, unknown>> = [
    ...input.inlineItems.map((item) => ({
      type: "inline_data.done",
      data: item.data.toString("base64"),
      mime_type: item.mimeType,
    })),
    {
      type: "text.done",
      text: input.prompt,
    },
  ];

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Math.max(10_000, input.timeoutMs ?? 60_000));
  try {
    const res = await fetch(`${baseUrl}/stream`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: input.model,
        messages: [
          {
            role: "user",
            content_items: contentItems,
            created_at: new Date().toISOString(),
          },
        ],
        config: {
          max_tokens: input.maxTokens ?? 1024,
        },
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`MMSP HTTP ${res.status}: ${errText.slice(0, 200)}`);
    }
    if (!res.body) {
      throw new Error("MMSP stream response had no body");
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    const MAX_MMSP_SSE_BUFFER_BYTES = 4 * 1024 * 1024;
    let buffer = "";
    let dataLines: string[] = [];
    let text = "";
    let promptTokens = 0;
    let responseTokens = 0;

    const processBlock = (rawJson: string) => {
      if (!rawJson || rawJson === "[DONE]") return;
      const ev = JSON.parse(rawJson) as Record<string, any>;
      if (ev.error) {
        throw new Error(ev.error.message || ev.error.type || "MMSP upstream error");
      }
      if (ev.event_type === "delta" && Array.isArray(ev.content_items)) {
        for (const item of ev.content_items) {
          if (item.type === "text.delta" && typeof item.text === "string") {
            text += item.text;
          } else if (item.type === "text.done" && typeof item.text === "string" && !text) {
            text += item.text;
          }
        }
      }
      if (ev.event_type === "stop" && ev.usage_metadata) {
        promptTokens = Number(ev.usage_metadata.prompt_tokens || 0);
        responseTokens = Number(ev.usage_metadata.response_tokens || 0);
      }
    };

    try {
      for (;;) {
        const { done, value } = await reader.read();
        buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
        if (buffer.length > MAX_MMSP_SSE_BUFFER_BYTES) {
          throw new Error("MMSP SSE stream buffer exceeded safety limit");
        }
        const lines = buffer.split("\n");
        buffer = done ? "" : (lines.pop() ?? "");
        for (const rawLine of lines) {
          const line = rawLine.replace(/\r$/, "");
          if (line === "") {
            if (dataLines.length > 0) {
              processBlock(dataLines.join("\n"));
              dataLines = [];
            }
          } else if (line.startsWith("data:")) {
            dataLines.push(line.slice(5).replace(/^ /, ""));
          }
        }
        if (done) break;
      }
      if (dataLines.length > 0) {
        processBlock(dataLines.join("\n"));
      }
    } finally {
      await reader.cancel().catch(() => {});
    }

    const costUsd = computeActualTokenCostUsd({
      modelId: input.model,
      promptTokens,
      responseTokens,
    });

    return {
      text: text.trim(),
      promptTokens,
      responseTokens,
      costUsd,
      provider: input.provider,
      model: input.model,
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function openAuthenticatedBilibiliPage(options: {
  bvid: string;
  userDataDir?: string;
  executablePath?: string;
  headless?: boolean;
  timeoutMs?: number;
}): Promise<{
  context: any;
  page: any;
  authenticated: boolean;
  url: string;
  close: () => Promise<void>;
}> {
  const chromium = await loadPlaywrightChromium();
  const profileDir = path.resolve(options.userDataDir ?? ".bilibili-profile");
  fs.mkdirSync(profileDir, { recursive: true });
  const executablePath = resolveChromeExecutablePath(options.executablePath);
  const context = await chromium.launchPersistentContext(profileDir, {
    headless: options.headless ?? true,
    ...(executablePath ? { executablePath } : {}),
    viewport: { width: 1280, height: 900 },
    userAgent:
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    locale: "zh-CN",
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
  });

  let page: any = null;
  try {
    let cookies = await context.cookies("https://www.bilibili.com").catch(() => []);
    let authenticated = cookies.some((c: any) => c.name === "SESSDATA" && Boolean(c.value));
    if (!authenticated && options.userDataDir) {
      const siblingCookieFile = path.join(path.dirname(profileDir), "bilibili-cookies.json");
      if (fs.existsSync(siblingCookieFile)) {
        try {
          const saved = JSON.parse(fs.readFileSync(siblingCookieFile, "utf8")) as {
            cookies?: Record<string, string>;
          };
          if (saved?.cookies?.SESSDATA) {
            const toInject = Object.entries(saved.cookies)
              .filter(([name, value]) => Boolean(name && value))
              .map(([name, value]) => ({
                name,
                value,
                domain: ".bilibili.com",
                path: "/",
                secure: true,
                httpOnly: name === "SESSDATA",
                sameSite: "Lax" as const,
              }));
            if (toInject.length > 0) {
              await context.addCookies(toInject);
              cookies = await context.cookies("https://www.bilibili.com").catch(() => []);
              authenticated = cookies.some((c: any) => c.name === "SESSDATA" && Boolean(c.value));
            }
          }
        } catch {
          // Ignore optional cookie hydration errors
        }
      }
    }

    const existingPages = context.pages();
    page = existingPages.length > 0 ? existingPages[0] : await context.newPage();
    const url = `https://www.bilibili.com/video/${options.bvid}`;
    await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: Math.max(10_000, options.timeoutMs ?? 30_000),
    });
    await page.waitForTimeout(1500);

    if (!authenticated) {
      const nav = await checkInPageBilibiliNav(page);
      if (nav.authenticated) authenticated = true;
    }

    return {
      context,
      page,
      authenticated,
      url,
      close: async () => {
        await page.close().catch(() => {});
        await context.close().catch(() => {});
      },
    };
  } catch (err) {
    if (page) await page.close().catch(() => {});
    await context.close().catch(() => {});
    throw err;
  }
}

async function extractVideoMetadataFromPage(
  page: any,
  bvid: string,
  url: string,
): Promise<{
  metadata: BilibiliVideoMetadata;
  audioUrl: string | null;
  captchaRequired: boolean;
}> {
  // Light scroll to trigger comment rendering if available
  await page.evaluate(() => window.scrollBy(0, 650)).catch(() => {});
  await page.waitForTimeout(900);
  await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});

  return page.evaluate(
    ({ bv, pageUrl }: { bv: string; pageUrl: string }) => {
      const bodyText = (document.body?.innerText || "").slice(0, 1200);
      const initState = (window as any).__INITIAL_STATE__ || {};
      const videoData = initState.videoData || {};
      const playinfo = (window as any).__playinfo__ || {};

      const captchaRequired =
        /安全验证|请完成验证|验证码|geetest|人机验证/i.test(bodyText) && !videoData.title;

      const title = String(
        videoData.title ||
          document.querySelector("h1.video-title, h1")?.textContent ||
          document.title ||
          "",
      )
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 140);

      const author = String(
        videoData.owner?.name ||
          document.querySelector(".up-name, .username")?.textContent ||
          "",
      )
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 60);

      const desc = String(
        videoData.desc ||
          document.querySelector(".desc-info-text, .basic-desc-info")?.textContent ||
          "",
      )
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 500);

      const tname = String(videoData.tname || "").trim();
      const durationSec = Number(videoData.duration || 0);
      const rawTags: any[] = Array.isArray(initState.tags) ? initState.tags : [];
      const tags = rawTags
        .map((t) => String(t?.tag_name || "").trim())
        .filter(Boolean)
        .slice(0, 12);

      const stat = videoData.stat || {};
      const stats = {
        ...(typeof stat.view === "number" ? { view: stat.view } : {}),
        ...(typeof stat.like === "number" ? { like: stat.like } : {}),
        ...(typeof stat.coin === "number" ? { coin: stat.coin } : {}),
        ...(typeof stat.favorite === "number" ? { favorite: stat.favorite } : {}),
        ...(typeof stat.danmaku === "number" ? { danmaku: stat.danmaku } : {}),
        ...(typeof stat.reply === "number" ? { reply: stat.reply } : {}),
      };

      const rawPic = String(videoData.pic || "");
      const coverUrl = rawPic.startsWith("//")
        ? `https:${rawPic}`
        : rawPic.startsWith("http")
          ? rawPic
          : undefined;

      // Best-effort top comments extraction (supports both classic DOM and bili-comments shadow DOM)
      const topComments: Array<{ author: string; content: string; likes?: number }> = [];
      const seenComments = new Set<string>();
      const pushComment = (cAuthor: string, cContent: string) => {
        const clean = cContent.replace(/\s+/g, " ").trim().slice(0, 180);
        if (!clean || seenComments.has(clean)) return;
        seenComments.add(clean);
        topComments.push({
          author: cAuthor.replace(/\s+/g, " ").trim().slice(0, 40) || "B站网友",
          content: clean,
        });
      };

      document.querySelectorAll(".reply-item, .list-item").forEach((el) => {
        if (topComments.length >= 8) return;
        const cAuthor = el.querySelector(".user-name, .name")?.textContent || "";
        const cText = el.querySelector(".reply-content, .text")?.textContent || "";
        if (cText) pushComment(cAuthor, cText);
      });

      // Pick smallest DASH audio track (e.g. 64kbps AAC) to minimize bandwidth & decode time
      const dashAudios: any[] = Array.isArray(playinfo?.data?.dash?.audio)
        ? playinfo.data.dash.audio
        : [];
      let audioUrl: string | null = null;
      if (dashAudios.length > 0) {
        const sorted = [...dashAudios].sort(
          (a, b) => Number(a?.bandwidth || 999999) - Number(b?.bandwidth || 999999),
        );
        audioUrl =
          sorted[0]?.baseUrl ||
          sorted[0]?.base_url ||
          (Array.isArray(sorted[0]?.backupUrl) ? sorted[0].backupUrl[0] : null) ||
          null;
      }

      return {
        captchaRequired,
        audioUrl,
        metadata: {
          bvid: bv,
          url: pageUrl,
          title,
          author,
          desc,
          tname,
          durationSec,
          tags,
          stats,
          ...(coverUrl ? { coverUrl } : {}),
          topComments,
          hasAudioStream: Boolean(audioUrl),
        },
      };
    },
    { bv: bvid, pageUrl: url },
  );
}

/**
 * L1 (`metadata_only`): inspects a Bilibili video page (description, tags, stats, top comments)
 * with zero multimodal vision/audio spend.
 */
export async function inspectBilibiliVideoViaBrowser(options: {
  bvid: string;
  userDataDir?: string;
  executablePath?: string;
  headless?: boolean;
  timeoutMs?: number;
}): Promise<BilibiliInspectResult> {
  const bvid = extractBvidFromInput(options.bvid);
  if (!bvid) {
    return {
      success: false,
      authenticated: false,
      modality: "metadata_only",
      bvid: options.bvid,
      url: "",
      message: `Invalid Bilibili BV id or URL: ${options.bvid}`,
    };
  }
  const session = await openAuthenticatedBilibiliPage({ ...options, bvid });
  try {
    const { metadata, captchaRequired } = await extractVideoMetadataFromPage(
      session.page,
      bvid,
      session.url,
    );
    if (captchaRequired) {
      return {
        success: false,
        authenticated: session.authenticated,
        modality: "metadata_only",
        bvid,
        url: session.url,
        captchaRequired: true,
        message: "Bilibili triggered a verification/CAPTCHA gate while opening this video.",
      };
    }
    const success = Boolean(metadata.title || metadata.desc || metadata.topComments.length);
    return {
      success,
      authenticated: session.authenticated,
      modality: "metadata_only",
      bvid,
      url: session.url,
      metadata,
      message: success
        ? `Inspected Bilibili video ${bvid}${metadata.title ? ` (${metadata.title})` : ""}.`
        : `Opened ${session.url} but could not read video metadata.`,
    };
  } finally {
    await session.close();
  }
}

/**
 * L2 (`frames`): captures up to `maxFrames` JPEG screenshots from the video player (or cover)
 * and obtains an objective visual observation from the configured sensory vision model.
 */
export async function watchBilibiliVideoFramesViaBrowser(options: {
  bvid: string;
  userDataDir?: string;
  executablePath?: string;
  headless?: boolean;
  maxFrames?: number;
  provider: string;
  model: string;
  projectConfigPath?: string;
  senseCaller?: (input: MmspSenseCallInput) => Promise<MmspSenseCallOutput>;
}): Promise<BilibiliMediaSenseResult> {
  const bvid = extractBvidFromInput(options.bvid);
  if (!bvid) {
    return {
      success: false,
      authenticated: false,
      modality: "metadata_only",
      bvid: options.bvid,
      url: "",
      honestyHint: "未能打开视频，严禁伪造观感。",
      message: `Invalid Bilibili BV id or URL: ${options.bvid}`,
    };
  }
  const maxFrames = Math.max(1, Math.min(options.maxFrames ?? 4, 6));
  const session = await openAuthenticatedBilibiliPage({ ...options, bvid });
  try {
    const { metadata, captchaRequired } = await extractVideoMetadataFromPage(
      session.page,
      bvid,
      session.url,
    );
    if (captchaRequired) {
      return {
        success: false,
        authenticated: session.authenticated,
        modality: "metadata_only",
        bvid,
        url: session.url,
        captchaRequired: true,
        honestyHint: "B站触发验证，未看到画面。",
        message: "Bilibili triggered a verification/CAPTCHA gate while watching this video.",
      };
    }

    const frames: Buffer[] = [];
    const playerLocator = session.page.locator("#bilibili-player video, .bpx-player-video-wrap, #bilibili-player").first();
    const hasPlayer = (await playerLocator.count().catch(() => 0)) > 0;

    if (hasPlayer) {
      const ratios = maxFrames === 1 ? [0.25] : maxFrames === 2 ? [0.2, 0.65] : [0.15, 0.45, 0.75, 0.9].slice(0, maxFrames);
      for (const ratio of ratios) {
        await session.page
          .evaluate((r: number) => {
            const v = document.querySelector("video") as HTMLVideoElement | null;
            if (v && Number.isFinite(v.duration) && v.duration > 2) {
              v.muted = true;
              v.currentTime = Math.max(0.5, Math.min(v.duration - 0.5, v.duration * r));
            }
          }, ratio)
          .catch(() => {});
        await session.page.waitForTimeout(550);
        const shot = await playerLocator
          .screenshot({ type: "jpeg", quality: 68 })
          .catch(() => null);
        if (shot && Buffer.isBuffer(shot) && shot.length > 0) {
          frames.push(shot);
        }
      }
    }

    // Fallback: screenshot upper viewport if player wasn't captured
    if (frames.length === 0) {
      const shot = await session.page.screenshot({ type: "jpeg", quality: 68 }).catch(() => null);
      if (shot && Buffer.isBuffer(shot)) frames.push(shot);
    }

    if (frames.length === 0) {
      return {
        success: false,
        authenticated: session.authenticated,
        modality: "metadata_only",
        bvid,
        url: session.url,
        metadata,
        honestyHint: "未能截取到视频画面，仅读取到页面文本元数据。",
        message: "Failed to capture video frames.",
      };
    }

    const caller = options.senseCaller ?? callMmspMultimodalSense;
    const senseRes = await caller({
      provider: options.provider,
      model: options.model,
      inlineItems: frames.map((data) => ({ mimeType: "image/jpeg", data })),
      prompt: [
        `你是一个客观的视觉感知器（不要扮演任何角色，也不要用第一人称聊天）。`,
        `视频标题：${metadata.title}（UP主：${metadata.author || "未知"}）。`,
        `上面是该视频的 ${frames.length} 张关键帧截图。请用 2-4 句简明中文客观描述画面风格、主要内容、情绪氛围以及画面里出现的文字/歌词（如有）。`,
      ].join("\n"),
      maxTokens: 1024,
      projectConfigPath: options.projectConfigPath,
    });

    return {
      success: true,
      authenticated: session.authenticated,
      modality: "frames",
      bvid,
      url: session.url,
      provider: senseRes.provider,
      model: senseRes.model,
      frameCount: frames.length,
      promptTokens: senseRes.promptTokens,
      responseTokens: senseRes.responseTokens,
      costUsd: senseRes.costUsd,
      metadata,
      observation: senseRes.text,
      honestyHint: `已查看 ${frames.length} 张真实视频关键帧（但未听音频，不要假装听过旋律或声线）。`,
      message: `Watched ${frames.length} keyframes of ${bvid} via ${senseRes.model}.`,
    };
  } finally {
    await session.close();
  }
}

/**
 * L2/L3 (`audio_clip` / `audio_full`): fetches the Bilibili DASH audio stream inside the
 * authenticated Chrome page, slices & resamples to 16kHz mono PCM WAV via Web Audio API
 * (zero `ffmpeg` / `yt-dlp` dependency!), and sends directly to the configured native audio model.
 */
export async function listenBilibiliVideoAudioViaBrowser(options: {
  bvid: string;
  modality: "audio_clip" | "audio_full";
  clipSeconds?: number;
  startSeconds?: number;
  userDataDir?: string;
  executablePath?: string;
  headless?: boolean;
  provider: string;
  model: string;
  projectConfigPath?: string;
  senseCaller?: (input: MmspSenseCallInput) => Promise<MmspSenseCallOutput>;
}): Promise<BilibiliMediaSenseResult> {
  const bvid = extractBvidFromInput(options.bvid);
  if (!bvid) {
    return {
      success: false,
      authenticated: false,
      modality: "metadata_only",
      bvid: options.bvid,
      url: "",
      honestyHint: "未能打开视频，严禁伪造听感。",
      message: `Invalid Bilibili BV id or URL: ${options.bvid}`,
    };
  }

  const targetSeconds =
    options.modality === "audio_full"
      ? Math.max(60, Math.min(options.clipSeconds ?? 240, 300))
      : Math.max(15, Math.min(options.clipSeconds ?? 45, 90));

  const session = await openAuthenticatedBilibiliPage({ ...options, bvid });
  try {
    const { metadata, audioUrl, captchaRequired } = await extractVideoMetadataFromPage(
      session.page,
      bvid,
      session.url,
    );
    if (captchaRequired) {
      return {
        success: false,
        authenticated: session.authenticated,
        modality: "metadata_only",
        bvid,
        url: session.url,
        captchaRequired: true,
        honestyHint: "B站触发验证，未实际听过音频。",
        message: "Bilibili triggered a verification/CAPTCHA gate while opening this video.",
      };
    }

    if (!audioUrl) {
      return {
        success: false,
        authenticated: session.authenticated,
        modality: "metadata_only",
        bvid,
        url: session.url,
        metadata,
        honestyHint: "该视频未暴露 DASH 音频轨，仅读取了页面元数据（未实际听过音频，严禁假装听过）。",
        message: `No DASH audio stream found in __playinfo__ for ${bvid}.`,
      };
    }

    // Validate DASH audio URL host before fetching inside browser context
    let validatedAudioUrl = "";
    try {
      const parsedAudio = new URL(audioUrl);
      const host = parsedAudio.hostname.toLowerCase();
      const allowedHost =
        parsedAudio.protocol === "https:" &&
        (host.endsWith(".bilivideo.com") ||
          host.endsWith(".bilivideo.cn") ||
          host.endsWith(".hdslb.com") ||
          host.endsWith(".akamaized.net") ||
          host.endsWith(".szbdyd.com") ||
          host.endsWith(".bilibili.com"));
      if (allowedHost) validatedAudioUrl = parsedAudio.toString();
    } catch {
      validatedAudioUrl = "";
    }
    if (!validatedAudioUrl) {
      return {
        success: false,
        authenticated: session.authenticated,
        modality: "metadata_only",
        bvid,
        url: session.url,
        metadata,
        honestyHint: "音频流域名未通过白名单校验，仅读取了页面元数据（未实际听过音频）。",
        message: `Blocked untrusted DASH audio stream URL for ${bvid}.`,
      };
    }

    // Fetch DASH audio inside authenticated Chrome context with a hard 25 MiB cap and slice via Web Audio API
    const decoded = await session.page.evaluate(
      async ({
        streamUrl,
        maxSec,
        explicitStart,
        isFull,
      }: {
        streamUrl: string;
        maxSec: number;
        explicitStart: number | null;
        isFull: boolean;
      }) => {
        const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
        try {
          const resp = await fetch(streamUrl, {
            credentials: "omit",
            referrer: window.location.href,
          });
          if (!resp.ok) {
            return { ok: false, error: `Audio stream HTTP ${resp.status}` };
          }
          const cl = Number.parseInt(resp.headers.get("content-length") || "", 10);
          if (Number.isFinite(cl) && cl > MAX_AUDIO_BYTES) {
            return { ok: false, error: `Audio stream too large (${cl} bytes > 25 MiB cap)` };
          }
          let rawBuf: ArrayBuffer;
          if (resp.body) {
            const reader = resp.body.getReader();
            const chunks: Uint8Array[] = [];
            let total = 0;
            try {
              for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                if (value) {
                  total += value.byteLength;
                  if (total > MAX_AUDIO_BYTES) {
                    await reader.cancel().catch(() => {});
                    return { ok: false, error: "Audio stream exceeded 25 MiB safety cap" };
                  }
                  chunks.push(value);
                }
              }
            } finally {
              await reader.cancel().catch(() => {});
            }
            const merged = new Uint8Array(total);
            let offset = 0;
            for (const c of chunks) {
              merged.set(c, offset);
              offset += c.byteLength;
            }
            rawBuf = merged.buffer;
          } else {
            rawBuf = await resp.arrayBuffer();
            if (rawBuf.byteLength > MAX_AUDIO_BYTES) {
              return { ok: false, error: "Audio stream exceeded 25 MiB safety cap" };
            }
          }
          if (rawBuf.byteLength === 0) {
            return { ok: false, error: "Empty audio stream buffer" };
          }
          const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
          const actx = new AudioCtx();
          let audioBuffer: AudioBuffer;
          try {
            audioBuffer = await actx.decodeAudioData(rawBuf.slice(0));
          } finally {
            await actx.close().catch(() => {});
          }

          const totalDur = audioBuffer.duration;
          const startSec =
            explicitStart !== null
              ? Math.max(0, Math.min(totalDur - 5, explicitStart))
              : isFull
                ? 0
                : totalDur > maxSec + 20
                  ? Math.min(28, Math.floor(totalDur * 0.2))
                  : 0;
          const actualSec = Math.max(1, Math.min(maxSec, totalDur - startSec));

          // Resample slice to 12kHz mono (crisp for music & vocals, ~24KB/sec, ~1.08MB for 45s)
          const targetSr = 12000;
          const targetLen = Math.max(1, Math.floor(actualSec * targetSr));
          const offline = new OfflineAudioContext(1, targetLen, targetSr);
          const src = offline.createBufferSource();
          src.buffer = audioBuffer;
          src.connect(offline.destination);
          src.start(0, startSec, actualSec);
          const rendered = await offline.startRendering();
          const samples = rendered.getChannelData(0);

          const dataSize = samples.length * 2;
          const wavBuf = new ArrayBuffer(44 + dataSize);
          const view = new DataView(wavBuf);
          const writeStr = (off: number, s: string) => {
            for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
          };
          writeStr(0, "RIFF");
          view.setUint32(4, 36 + dataSize, true);
          writeStr(8, "WAVE");
          writeStr(12, "fmt ");
          view.setUint32(16, 16, true);
          view.setUint16(20, 1, true);
          view.setUint16(22, 1, true);
          view.setUint32(24, targetSr, true);
          view.setUint32(28, targetSr * 2, true);
          view.setUint16(32, 2, true);
          view.setUint16(34, 16, true);
          writeStr(36, "data");
          view.setUint32(40, dataSize, true);
          let off = 44;
          for (let i = 0; i < samples.length; i++) {
            const clamped = Math.max(-1, Math.min(1, samples[i]));
            view.setInt16(off, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
            off += 2;
          }

          // Encode ArrayBuffer to base64 in chunks to avoid call-stack limits
          const bytes = new Uint8Array(wavBuf);
          const chunks: string[] = [];
          const chunkSize = 0x8000;
          for (let i = 0; i < bytes.length; i += chunkSize) {
            chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
          }
          return {
            ok: true,
            base64: btoa(chunks.join("")),
            startSec: Math.round(startSec),
            actualSec: Math.round(actualSec),
            totalDur: Math.round(totalDur),
          };
        } catch (err: any) {
          return { ok: false, error: err?.message || String(err) };
        }
      },
      {
        streamUrl: audioUrl,
        maxSec: targetSeconds,
        explicitStart: typeof options.startSeconds === "number" ? options.startSeconds : null,
        isFull: options.modality === "audio_full",
      },
    );

    if (!decoded?.ok || !decoded.base64) {
      return {
        success: false,
        authenticated: session.authenticated,
        modality: "metadata_only",
        bvid,
        url: session.url,
        metadata,
        honestyHint: "音频流解码失败，仅读取了页面元数据（未实际听过音频，严禁假装听过）。",
        message: `Audio slice decode failed: ${decoded?.error || "unknown"}`,
      };
    }

    const wavBuffer = Buffer.from(decoded.base64, "base64");
    const caller = options.senseCaller ?? callMmspMultimodalSense;
    const senseRes = await caller({
      provider: options.provider,
      model: options.model,
      inlineItems: [{ mimeType: "audio/wav", data: wavBuffer }],
      prompt: [
        `你是一个客观的听觉感知器（不要扮演任何角色，也不要用第一人称和用户聊天）。`,
        `这是 B站视频「${metadata.title}」（UP主：${metadata.author || "未知"}）从第 ${decoded.startSec} 秒起的 ${decoded.actualSec} 秒真实音频片段。`,
        `请用 3-4 句直白、接地气的日常中文如实描述你听到的（少用生硬的乐理/乐评术语）：1) 是唱歌、翻唱、说话还是纯音乐；2) 大概有什么乐器、节奏轻快还是舒缓、哪一处突然变好听或有起伏；3) 声音听起来什么感觉（软软的/清亮/温柔/有力量等，纯音乐注明没人唱）；4) 让人印象最深的一个小瞬间。`,
      ].join("\n"),
      maxTokens: 1024,
      projectConfigPath: options.projectConfigPath,
    });

    return {
      success: true,
      authenticated: session.authenticated,
      modality: options.modality,
      bvid,
      url: session.url,
      provider: senseRes.provider,
      model: senseRes.model,
      audioSeconds: decoded.actualSec,
      promptTokens: senseRes.promptTokens,
      responseTokens: senseRes.responseTokens,
      costUsd: senseRes.costUsd,
      metadata,
      observation: senseRes.text,
      honestyHint: `已真实听过该视频 ${decoded.startSec}s–${decoded.startSec + decoded.actualSec}s 共 ${decoded.actualSec} 秒音频；分享时请消化成你自己的自然口语感受，不要照抄乐评腔术语。`,
      message: `Listened to ${decoded.actualSec}s audio of ${bvid} via ${senseRes.model}.`,
    };
  } finally {
    await session.close();
  }
}
