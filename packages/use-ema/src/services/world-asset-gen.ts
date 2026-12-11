import crypto from "node:crypto";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  EmaBudgetLedger,
  authorizeBudgetSpend,
  loadEmaGlobalConfig,
  validateBudgetPolicyConfig,
  type BudgetAuthorizationDecision,
  type EmaBudgetCategory,
  type EmaGlobalConfig,
} from "@prism-shadow/EverMemoryArchive";
import { getDataRootOverride, warnNonFatal, type UseEmaRuntimeOptions } from "../shared.js";
import { getOrCreateBudgetLedgerForPersona } from "./budget-ledger.js";
import { resolvePenguinServerConnection } from "./model-catalog.js";

const execFileAsync = promisify(execFile);

export interface CustomPlaceAssetRecord {
  placeId: string;
  mapId: string;
  kind?: string;
  label: string;
  shortLabel: string;
  icon: string;
  bgFile: string;
  thumbFile?: string;
  width: number;
  height: number;
  createdAt: number;
}

export interface CustomObjectAssetRecord {
  objectId: string;
  placeId: string;
  mapId: string;
  furnitureId: string;
  name: string;
  spriteFile: string;
  rect: [number, number, number, number];
  z: number;
  createdAt: number;
}

export interface CustomActionAssetRecord {
  actionId: string;
  animId: string;
  title: string;
  posture: string;
  spriteFile: string;
  assetKey: string;
  width: number;
  height: number;
  createdAt: number;
}

export interface CustomWorldAssetsManifest {
  version: 1;
  places: Record<string, CustomPlaceAssetRecord>;
  objects: Record<string, CustomObjectAssetRecord>;
  actions: Record<string, CustomActionAssetRecord>;
}

export interface ImageGenRunInput {
  kind: "place" | "object" | "action";
  prompt: string;
  aspectRatio: "1:1" | "16:9";
  provider?: string;
  model?: string;
  dataRoot?: string;
}

export interface ImageGenRunResult {
  pngBytes: Buffer;
  provider: string;
  model: string;
  promptTokens?: number;
  responseTokens?: number;
  costUsd?: number;
}

export type ImageGenRunner = (input: ImageGenRunInput) => Promise<ImageGenRunResult>;

let globalImageGenRunnerOverride: ImageGenRunner | null = null;
const assetGenLocks = new Map<string, Promise<void>>();
const systemImageBudgetLedgers = new Map<string, EmaBudgetLedger>();

async function withAssetGenLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = assetGenLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => current, () => current);
  assetGenLocks.set(key, chained);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (assetGenLocks.get(key) === chained) {
      assetGenLocks.delete(key);
    }
  }
}

function getOrCreateSystemImageBudgetLedger(globalCfg: EmaGlobalConfig): EmaBudgetLedger {
  const dbPath = path.resolve(path.join(globalCfg.world.dataDir, "image-gen-budget.sqlite"));
  let ledger = systemImageBudgetLedgers.get(dbPath);
  if (!ledger) {
    ledger = new EmaBudgetLedger(dbPath);
    systemImageBudgetLedgers.set(dbPath, ledger);
  }
  return ledger;
}

export function closeSystemImageBudgetLedgers(): void {
  for (const ledger of systemImageBudgetLedgers.values()) {
    try {
      ledger.close();
    } catch {
      // ignore
    }
  }
  systemImageBudgetLedgers.clear();
}

export function setWorldAssetImageGenRunnerForTests(runner: ImageGenRunner | null): void {
  globalImageGenRunnerOverride = runner;
}

export function resolveCustomAssetsRoot(globalCfg: EmaGlobalConfig): string {
  return path.resolve(path.join(globalCfg.world.dataDir, "world-assets-custom"));
}

export function loadCustomWorldManifest(customRoot: string): CustomWorldAssetsManifest {
  const manifestPath = path.join(customRoot, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    return { version: 1, places: {}, objects: {}, actions: {} };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as Partial<CustomWorldAssetsManifest>;
    return {
      version: 1,
      places: parsed.places && typeof parsed.places === "object" ? parsed.places : {},
      objects: parsed.objects && typeof parsed.objects === "object" ? parsed.objects : {},
      actions: parsed.actions && typeof parsed.actions === "object" ? parsed.actions : {},
    };
  } catch {
    return { version: 1, places: {}, objects: {}, actions: {} };
  }
}

export function saveCustomWorldManifest(customRoot: string, manifest: CustomWorldAssetsManifest): void {
  fs.mkdirSync(customRoot, { recursive: true });
  const manifestPath = path.join(customRoot, "manifest.json");
  const tmpPath = `${manifestPath}.tmp.${process.pid}.${crypto.randomUUID()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  fs.renameSync(tmpPath, manifestPath);
}

export function slugifyAssetId(raw: string, prefix: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  return cleaned || `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
}

function resolvePenguinCliBin(dataRoot?: string): string {
  if (dataRoot) {
    const binInRoot = path.join(dataRoot, "bin", "penguin");
    if (fs.existsSync(binInRoot)) return binInRoot;
  }
  const homeBin = path.join(os.homedir(), ".penguin", "bin", "penguin");
  if (fs.existsSync(homeBin)) return homeBin;
  return "penguin";
}

export async function runPenguinT2iImageGen(input: ImageGenRunInput): Promise<ImageGenRunResult> {
  const dataRoot = input.dataRoot ?? getDataRootOverride() ?? process.env.PENGUIN_HOME;
  const conn = resolvePenguinServerConnection(dataRoot);
  const cli = resolvePenguinCliBin(dataRoot);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-t2i-"));
  try {
    const env: NodeJS.ProcessEnv = { ...process.env };
    if (conn.baseUrl) env.PENGUIN_API_URL = conn.baseUrl;
    if (conn.token) env.PENGUIN_API_TOKEN = conn.token;
    if (dataRoot) env.PENGUIN_HOME = dataRoot;

    const { stdout } = await execFileAsync(
      cli,
      [
        "tools",
        "t2i",
        input.prompt,
        "--aspect-ratio",
        input.aspectRatio,
        "--resolution",
        "1K",
        "--out",
        tmpDir,
        "--json",
      ],
      { env, timeout: 120_000, maxBuffer: 4 * 1024 * 1024 },
    );

    let parsed: {
      status?: string;
      error?: string;
      model?: { provider?: string; modelId?: string };
      usage?: { prompt_tokens?: number; response_tokens?: number; thoughts_tokens?: number };
      files?: Array<{ name?: string }>;
    } | null = null;
    try {
      const jsonLine = stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l.startsWith("{") && l.endsWith("}"));
      if (jsonLine) parsed = JSON.parse(jsonLine);
    } catch {
      // ignore json parse failure; inspect tmpDir directly
    }

    const files = fs.readdirSync(tmpDir).filter((f) => /\.(png|jpg|jpeg|webp)$/i.test(f));
    if (files.length === 0) {
      throw new Error(parsed?.error || "Penguin t2i did not produce an image file.");
    }
    const pngBytes = fs.readFileSync(path.join(tmpDir, files[0]!));
    return {
      pngBytes,
      provider: parsed?.model?.provider || input.provider || "penguin-go",
      model: parsed?.model?.modelId || input.model || "gemini-nano-banana-2.1",
      promptTokens: Number(parsed?.usage?.prompt_tokens || 0),
      responseTokens: Number(parsed?.usage?.response_tokens || 0),
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function postProcessGeneratedPng(
  rawPng: Buffer,
  kind: "place" | "object" | "action",
  destPath: string,
  thumbDestPath?: string,
): Promise<{ width: number; height: number }> {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const tmpIn = `${destPath}.raw.${crypto.randomUUID()}.png`;
  fs.writeFileSync(tmpIn, rawPng);

  const pyScript = `
import sys
from collections import deque
from PIL import Image

src, dst, kind = sys.argv[1], sys.argv[2], sys.argv[3]
im = Image.open(src).convert("RGBA")

if kind == "place":
    im = im.resize((1000, 563), Image.Resampling.LANCZOS)
    q = im.convert("RGB").quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    q.save(dst, optimize=True)
    if len(sys.argv) > 4 and sys.argv[4]:
        th = im.resize((200, 113), Image.Resampling.LANCZOS).convert("RGB").quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
        th.save(sys.argv[4], optimize=True)
    print(f"{im.size[0]}x{im.size[1]}")
    sys.exit(0)

w, h = im.size
px = im.load()
corners = [px[0,0][:3], px[w-1,0][:3], px[0,h-1][:3], px[w-1,h-1][:3]]
bg = tuple(sum(c[i] for c in corners)//4 for i in range(3))

def is_bg(r, g, b):
    return max(abs(r-bg[0]), abs(g-bg[1]), abs(b-bg[2])) <= 28 or (r >= 242 and g >= 242 and b >= 242)

visited = bytearray(w * h)
q = deque()
for x in range(w):
    for y in (0, h-1):
        if is_bg(*px[x,y][:3]):
            visited[y*w + x] = 1
            q.append((x, y))
for y in range(h):
    for x in (0, w-1):
        idx = y*w + x
        if not visited[idx] and is_bg(*px[x,y][:3]):
            visited[idx] = 1
            q.append((x, y))
while q:
    cx, cy = q.popleft()
    px[cx, cy] = (0, 0, 0, 0)
    for nx, ny in ((cx+1,cy),(cx-1,cy),(cx,cy+1),(cx,cy-1)):
        if 0 <= nx < w and 0 <= ny < h:
            idx = ny*w + nx
            if not visited[idx] and is_bg(*px[nx,ny][:3]):
                visited[idx] = 1
                q.append((nx, ny))

bbox = im.getbbox()
if bbox:
    im = im.crop(bbox)
cw, ch = im.size
if kind == "action":
    tw, th = 320, 360
    scale = min(276 / max(1, cw), 316 / max(1, ch))
    nw, nh = max(1, round(cw * scale)), max(1, round(ch * scale))
    resized = im.resize((nw, nh), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (tw, th), (0, 0, 0, 0))
    canvas.paste(resized, ((tw - nw) // 2, 346 - nh), resized)
else:
    tw, th = 180, 180
    scale = min(160 / max(1, cw), 160 / max(1, ch))
    nw, nh = max(1, round(cw * scale)), max(1, round(ch * scale))
    resized = im.resize((nw, nh), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (tw, th), (0, 0, 0, 0))
    canvas.paste(resized, ((tw - nw) // 2, th - 10 - nh), resized)

qimg = canvas.quantize(colors=255, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE)
qimg.save(dst, optimize=True)
print(f"{tw}x{th}")
`;

  try {
    const pyArgs = ["-c", pyScript, tmpIn, destPath, kind, ...(thumbDestPath ? [thumbDestPath] : [])];
    const { stdout } = await execFileAsync("python3", pyArgs, {
      timeout: 30_000,
    });
    const m = stdout.trim().match(/^(\d+)x(\d+)$/);
    if (m) {
      return { width: Number(m[1]), height: Number(m[2]) };
    }
  } catch (err) {
    warnNonFatal("world-asset-gen:pil-fallback", err);
  } finally {
    fs.rmSync(tmpIn, { force: true });
  }

  // Pure-Node fallback if Python/PIL unavailable: write PNG and read real IHDR dimensions
  fs.writeFileSync(destPath, rawPng);
  if (rawPng.length >= 24 && rawPng.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") {
    const w = rawPng.readUInt32BE(16);
    const h = rawPng.readUInt32BE(20);
    if (w > 0 && h > 0) return { width: w, height: h };
  }
  return kind === "place"
    ? { width: 1000, height: 563 }
    : kind === "action"
      ? { width: 320, height: 360 }
      : { width: 180, height: 180 };
}

export interface AutoGenerateWorldAssetInput {
  kind: "place" | "object" | "action";
  entityId: string;
  title: string;
  description?: string;
  placeId?: string;
  mapId?: string;
  placeKind?: string;
  posture?: string;
  personaId?: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
}

export interface AutoGenerateWorldAssetResult {
  generated: boolean;
  assetFile?: string;
  assetUrl?: string;
  width?: number;
  height?: number;
  costUsd: number;
  skippedReason?: string;
  budgetDecision?: BudgetAuthorizationDecision;
  manifest?: CustomWorldAssetsManifest;
}

export function buildImagePromptForEntity(input: AutoGenerateWorldAssetInput): {
  prompt: string;
  aspectRatio: "1:1" | "16:9";
} {
  if (input.kind === "place") {
    return {
      aspectRatio: "16:9",
      prompt: `Warm cozy isometric pixel-art storybook game interior or town scene background, soft hand-painted details, clean warm palette, NO characters, NO people, NO UI text. Scene: ${input.title}. ${input.description || ""}`.trim(),
    };
  }
  if (input.kind === "object") {
    return {
      aspectRatio: "1:1",
      prompt: `Single isolated cute cozy isometric pixel-art storybook game furniture or prop item, clean dark-brown outline, centered with wide empty margin on solid flat pure white #FFFFFF background, NO characters, NO floor shadow, NO text. Item: ${input.title}. ${input.description || ""}`.trim(),
    };
  }
  return {
    aspectRatio: "1:1",
    prompt: `Cute cozy chibi anime pixel-art game character sprite, warm hand-painted storybook RPG style, clean dark-brown outline, single full-body character centered with wide empty margin on solid flat pure white #FFFFFF background, NO furniture, NO floor shadow, NO text. Character: Atori, a cute anime girl with chestnut-brown shoulder-length hair, small red side ribbon, warm reddish-amber eyes, white sailor-collar blouse with red bow tie, navy pleated skirt, white knee socks, brown loafers. Pose/action: ${input.title}. ${input.description || ""}`.trim(),
  };
}

export async function registerCustomPlaceInManifest(input: {
  placeId: string;
  mapId: string;
  kind?: string;
  label: string;
  globalCfg: EmaGlobalConfig;
  bgFile?: string;
  width?: number;
  height?: number;
}): Promise<CustomWorldAssetsManifest> {
  const customRoot = resolveCustomAssetsRoot(input.globalCfg);
  return withAssetGenLock(customRoot, async () => {
    const manifest = loadCustomWorldManifest(customRoot);
    const existing = manifest.places[input.placeId];
    manifest.places[input.placeId] = {
      placeId: input.placeId,
      mapId: input.mapId,
      kind: input.kind || existing?.kind || "outdoor",
      label: input.label,
      shortLabel: input.label.slice(0, 12),
      icon: "🗺️",
      bgFile: input.bgFile ?? existing?.bgFile ?? "",
      ...(existing?.thumbFile ? { thumbFile: existing.thumbFile } : {}),
      width: input.width ?? existing?.width ?? 1000,
      height: input.height ?? existing?.height ?? 563,
      createdAt: existing?.createdAt ?? Date.now(),
    };
    saveCustomWorldManifest(customRoot, manifest);
    return manifest;
  });
}

export async function generateAndRegisterWorldAsset(
  input: AutoGenerateWorldAssetInput,
): Promise<AutoGenerateWorldAssetResult> {
  const customRoot = resolveCustomAssetsRoot(input.globalCfg);
  return withAssetGenLock(customRoot, async () => {
    const latestCfg = (() => {
      try {
        return loadEmaGlobalConfig(input.globalCfg.configPath);
      } catch {
        return input.globalCfg;
      }
    })();
    const policy = validateBudgetPolicyConfig(latestCfg.budget);

    const ledger: EmaBudgetLedger =
      (input.personaId ? getOrCreateBudgetLedgerForPersona(input.personaId, input.personasDir) : null) ??
      getOrCreateSystemImageBudgetLedger(input.globalCfg);

    const category: EmaBudgetCategory =
      input.kind === "place"
        ? "image_gen_place"
        : input.kind === "object"
          ? "image_gen_object"
          : "image_gen_action";

    const estimatedUsd = policy.imageGenUnitCostUsd;

    if (!policy.imageGenEnabled) {
      return {
        generated: false,
        costUsd: 0,
        skippedReason: "image_gen_disabled",
      };
    }

    {
      const decision = authorizeBudgetSpend(
        {
          track: "image_gen",
          category,
          world: "world_assets",
          itemId: input.entityId,
          estimatedUsd,
          trigger: "user_request",
        },
        policy,
        ledger,
      );
      if (!decision.allow) {
        return {
          generated: false,
          costUsd: 0,
          skippedReason: decision.reason,
          budgetDecision: decision,
        };
      }
    }

    const runner: ImageGenRunner =
      globalImageGenRunnerOverride ??
      ((input.runtime as { imageGenRunner?: ImageGenRunner } | undefined)?.imageGenRunner) ??
      runPenguinT2iImageGen;

    const { prompt, aspectRatio } = buildImagePromptForEntity(input);
    let runOut: ImageGenRunResult;
    try {
      runOut = await runner({
        kind: input.kind,
        prompt,
        aspectRatio,
        provider: policy.imageGenProvider,
        model: policy.imageGenModel,
        dataRoot: input.runtime?.dataRoot,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      warnNonFatal("world-asset-gen:t2i-failed", err);
      return {
        generated: false,
        costUsd: 0,
        skippedReason: `t2i_error:${msg}`,
      };
    }

    // using locked customRoot
    const packOutDir = path.join(customRoot, "packs", "bigfish-adult");
    const slug = slugifyAssetId(input.entityId, input.kind);
    const fileName =
      input.kind === "place"
        ? `custom-place-${slug}.png`
        : input.kind === "object"
          ? `custom-obj-${slug}.png`
          : `custom-act-${slug}.png`;

    const thumbFileName = input.kind === "place" ? `custom-thumb-${slug}.png` : undefined;
    const thumbDestPath = thumbFileName ? path.join(packOutDir, thumbFileName) : undefined;
    const destPath = path.join(packOutDir, fileName);
    const dims = await postProcessGeneratedPng(runOut.pngBytes, input.kind, destPath, thumbDestPath);

    const actualCostUsd =
      typeof runOut.costUsd === "number" && runOut.costUsd >= 0
        ? runOut.costUsd
        : estimatedUsd;

    {
      ledger.recordSpend({
        track: "image_gen",
        category,
        world: "world_assets",
        itemId: input.entityId,
        provider: runOut.provider,
        model: runOut.model,
        promptTokens: runOut.promptTokens ?? 0,
        responseTokens: runOut.responseTokens ?? 0,
        costUsd: actualCostUsd,
        summary:
          input.kind === "place"
            ? `生成新地点贴图：${input.title}`
            : input.kind === "object"
              ? `生成新物品贴图：${input.title}`
              : `生成新动作贴图：${input.title}`,
        trigger: "user_request",
      });
    }

    const manifest = loadCustomWorldManifest(customRoot);
    const now = Date.now();
    if (input.kind === "place") {
      const mapId = input.mapId || slug;
      manifest.places[input.entityId] = {
        placeId: input.entityId,
        mapId,
        kind: input.placeKind || manifest.places[input.entityId]?.kind || "outdoor",
        label: input.title,
        shortLabel: input.title.slice(0, 12),
        icon: "🗺️",
        bgFile: fileName,
        ...(thumbFileName && fs.existsSync(path.join(packOutDir, thumbFileName)) ? { thumbFile: thumbFileName } : {}),
        width: dims.width,
        height: dims.height,
        createdAt: now,
      };
    } else if (input.kind === "object") {
      const objCountInMap = Object.values(manifest.objects).filter(
        (o) => o.placeId === (input.placeId || ""),
      ).length;
      const x = 180 + (objCountInMap % 4) * 190;
      const y = 340 + Math.floor(objCountInMap / 4) * 100;
      manifest.objects[input.entityId] = {
        objectId: input.entityId,
        placeId: input.placeId || "home-living-room",
        mapId: input.mapId || "living",
        furnitureId: `custom_${slug.replace(/-/g, "_")}`,
        name: input.title,
        spriteFile: fileName,
        rect: [x, y, 140, 140],
        z: 95 + objCountInMap,
        createdAt: now,
      };
    } else {
      const cleanId = input.entityId.replace(/^action:/, "");
      const animId = slugifyAssetId(cleanId, "act").replace(/-/g, "_");
      manifest.actions[input.entityId] = {
        actionId: input.entityId.startsWith("action:") ? input.entityId : `action:${input.entityId}`,
        animId,
        title: input.title,
        posture: input.posture || "idle",
        spriteFile: fileName,
        assetKey: `customAct_${animId}`,
        width: dims.width,
        height: dims.height,
        createdAt: now,
      };
    }
    saveCustomWorldManifest(customRoot, manifest);

    return {
      generated: true,
      assetFile: fileName,
      assetUrl: `/api/plugins/@local/ema-beta/assets/packs/bigfish-adult/${encodeURIComponent(fileName)}`,
      width: dims.width,
      height: dims.height,
      costUsd: actualCostUsd,
      manifest,
    };
  });
}