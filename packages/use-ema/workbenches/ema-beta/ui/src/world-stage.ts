import { apiUrl } from "./state.js";

export type WorldMapId =
  | "living"
  | "bedroom"
  | "garden"
  | "lighthouse-square"
  | "bookshop"
  | (string & {});

export type PeriodId =
  | "deepNight"
  | "dawn"
  | "morning"
  | "noon"
  | "afternoon"
  | "evening"
  | "night";

export type SeasonId = "spring" | "summer" | "autumn" | "winter";

export interface WorldMapDef {
  id: WorldMapId;
  kernelPlaceId: string;
  label: string;
  shortLabel: string;
  icon: string;
}

export const MAP_DEFINITIONS: WorldMapDef[] = [
  { id: "living", kernelPlaceId: "home-living-room", label: "Atori的家 · 客厅", shortLabel: "客厅", icon: "🛋️" },
  { id: "bedroom", kernelPlaceId: "study-desk", label: "Atori的家 · 卧室书房", shortLabel: "卧室书房", icon: "🛏️" },
  { id: "garden", kernelPlaceId: "balcony", label: "Atori的家 · 花园阳台", shortLabel: "花园阳台", icon: "🌿" },
  { id: "lighthouse-square", kernelPlaceId: "lighthouse-square", label: "灯塔广场", shortLabel: "灯塔广场", icon: "🗼" },
  { id: "bookshop", kernelPlaceId: "bookshop", label: "街角书店", shortLabel: "街角书店", icon: "📚" },
];

export const FURNITURE_KERNEL_OBJECT_MAP: Record<string, string> = {
  living_plant: "obj:window-plant",
  whale_toy: "obj:piano",
  desk: "obj:journal-book",
  wall_decor: "obj:short-story-book",
  garden_tea: "obj:rattan-chair",
  garden_swing: "obj:wind-chime",
  lighthouse_vane: "obj:lighthouse-vane",
  square_bench: "obj:square-bench",
  bookshop_display_table: "obj:new-books-shelf",
  bookshop_board: "obj:bookstore-board",
};

export interface WorldSceneSnapshotInput {
  places?: Array<{
    placeId: string;
    name: string;
    kind?: string;
    description?: string;
    isPrivate?: boolean;
    connections?: string[];
  }>;
  presence: {
    personaId: string;
    currentLocationId: string;
    posture: string;
    factToken: string;
    enabled: boolean;
  };
  opportunity: {
    currentLocation: { placeId: string; name: string; description: string };
    allowedTransitions: Array<{
      actionId: string;
      kind: string;
      label: string;
      targetLocationId?: string;
      targetObjectId?: string;
    }>;
  };
  objects?: Array<{
    objectId: string;
    placeId: string;
    name: string;
    description: string;
    stateText: string;
    interactionCount: number;
  }>;
  recentEvents?: Array<{
    eventId: string;
    summary: string;
    locationId: string;
  }>;
}

export type LocalizedText = string | { zh?: string; en?: string };

export interface SceneControlDef {
  kind: "toggle" | "event" | "reset" | "kernel_interact";
  key?: string;
  id?: string;
  objectId?: string;
  label?: LocalizedText;
  suffix?: string;
  variants?: { on?: LocalizedText; off?: LocalizedText };
}

export interface SceneDef {
  id: string;
  name?: LocalizedText;
  room?: {
    cols?: number;
    rows?: number;
    wallHeight?: number;
    canvas?: [number, number];
    margin?: { x?: number; top?: number };
    projection?: number;
    camera?: { mode?: string; window?: [number, number]; follow?: number };
  };
  spots?: Record<string, { fx: number; fy: number }>;
  furniture?: string[];
  light?: {
    window?: WindowLightSpec;
    sources?: WindowLightSpec[];
  };
  controls?: SceneControlDef[];
  curtainLight?: { blue?: number; white?: number };
  roomLight?: { mode?: string; prop?: string };
  characterHeight?: number;
  characterScale?: number;
  effects?: boolean;
  isOutdoor?: boolean;
}

export interface WindowLightSpec {
  from?: string;
  at?: number;
  spread?: number;
  reach?: number;
  skew?: number;
  alpha?: number;
  wallGlow?: number;
  color?: string;
}

export interface BackgroundLayerDef {
  id: string;
  kind: "floor" | "wall";
  side?: string;
  height?: number;
  tile?: { art?: string; size?: [number, number] };
  fill?: { angle?: number; stops?: Array<{ at: number; color: string }> };
  grid?: { color?: string; opacity?: number; step?: number };
  trim?: { base?: { color?: string; height?: number }; top?: { color?: string; height?: number } };
}

export interface BackgroundDef {
  layers?: BackgroundLayerDef[];
  renderOrder?: string[];
}

export interface SpriteDef {
  src?: string;
  rect?: [number, number, number, number];
  attach?: string;
  skew?: number;
  flipX?: boolean;
  rotate?: number;
  pivot?: "center" | "bottom";
  repeat?: { count?: number; dx?: number; dy?: number };
}

export interface FurniturePartDef {
  id?: string;
  z?: number;
  layer?: string;
  preset?: string;
  sprite?: SpriteDef;
  rect?: [number, number, number, number];
  offset?: { fx?: number; fy?: number };
  follow?: { of: string; x?: number; y?: number };
  visibleWhen?: Record<string, unknown>;
  band?: number;
  clouds?: string[];
  speed?: number;
  lights?: Array<[number, number]>;
  radius?: number;
  anchor?: string;
  anchorPart?: string;
}

export interface FurnitureAnchorDef {
  id?: string;
  position?: { x?: number; y?: number };
  facing?: string;
  pose?: string | null;
  renderLayer?: string | number;
  animation?: string | null;
  part?: string | null;
  pivot?: [number, number];
}

export interface FurnitureDef {
  id: string;
  name?: LocalizedText;
  type?: string;
  surface?: { attach?: string };
  editAsOne?: boolean;
  locked?: boolean;
  parts: FurniturePartDef[];
  click?: { type: string; key?: string; id?: string; objectId?: string };
  screenGlow?: {
    prop?: string;
    behavior?: string;
    screen?: [number, number, number, number];
    width?: number;
    reach?: number;
    alpha?: number;
    offset?: [number, number];
  };
  animations?: FurnitureAnchorDef[];
  interactionAnchors?: FurnitureAnchorDef[];
}

export interface PetAssetDef {
  path: string;
  width: number;
  height: number;
}

export interface PetDef {
  id: string;
  name?: string;
  assets?: Record<string, PetAssetDef>;
  fallbacks?: Record<string, string>;
}

export interface ActionFrameDef {
  asset?: string;
  rect: [number, number, number, number];
  durationMs?: number;
  squash?: number;
  phase?: string;
}

export interface ActionDef {
  id: string;
  name?: string;
  tags?: string[];
  asset?: string;
  cell?: [number, number];
  frames: ActionFrameDef[];
  loop?: boolean;
  randomStart?: boolean;
  groupSize?: number;
  scale?: number;
  bubble?: { src?: string; size?: number; dx?: number; dy?: number; aspect?: number };
}

export interface WorldScenePayload {
  ok?: boolean;
  mapsIndex?: { maps?: WorldMapDef[] };
  mapId?: string;
  scene?: SceneDef;
  background?: BackgroundDef;
  furniture?: FurnitureDef[];
  pet?: PetDef;
  animations?: ActionDef[];
  actions?: Record<string, ActionDef> | ActionDef[];
  placeThumbs?: Record<string, string>;
  characterThumb?: string;
  customActions?: Array<{ actionId: string; title: string; posture: string; animId?: string }>;
}

export interface GeomState {
  canvasW: number;
  canvasH: number;
  cols: number;
  rows: number;
  wall: number;
  kx: number;
  ky: number;
  cx: number;
  cy: number;
  camera: { mode: "fixed" | "follow" | "soft"; windowW: number; windowH: number; follow: number };
  spots: Record<string, { fx: number; fy: number }>;
}

export type RoomPropsState = Record<string, boolean | string>;

const SVG_NS = "http://www.w3.org/2000/svg";

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function escHtml(text: string): string {
  return String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

export function assetUrl(pngName: string): string {
  return apiUrl(`/assets/packs/bigfish-adult/${encodeURIComponent(pngName)}`);
}

function localizeText(text: LocalizedText | undefined, fallback = ""): string {
  if (typeof text === "string") return text;
  if (text && typeof text === "object") return text.zh || text.en || fallback;
  return fallback;
}

export function seasonOf(date = new Date()): SeasonId {
  const m = date.getMonth();
  if (m >= 2 && m <= 4) return "spring";
  if (m >= 5 && m <= 7) return "summer";
  if (m >= 8 && m <= 10) return "autumn";
  return "winter";
}

export function periodOf(hour: number): PeriodId {
  if (hour < 5) return "deepNight";
  if (hour < 7) return "dawn";
  if (hour < 11) return "morning";
  if (hour < 13) return "noon";
  if (hour < 17) return "afternoon";
  if (hour < 20) return "evening";
  return "night";
}

export function daylightOf(hour: number): number {
  const x = (hour - 6) / 12;
  if (x <= 0 || x >= 1) return 0;
  return Math.sin(Math.PI * x);
}

const PERIOD_LABELS: Record<PeriodId, string> = {
  deepNight: "深夜",
  dawn: "黎明",
  morning: "清晨",
  noon: "正午",
  afternoon: "午后",
  evening: "傍晚",
  night: "夜晚",
};

const SEASON_LABELS: Record<SeasonId, string> = {
  spring: "春",
  summer: "夏",
  autumn: "秋",
  winter: "冬",
};

function hSvg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | number | undefined | null> | null,
  ...children: Array<SVGElement | null | undefined | false>
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null) continue;
      if (k === "className") el.setAttribute("class", String(v));
      else el.setAttribute(k, String(v));
    }
  }
  for (const child of children) {
    if (child) el.appendChild(child);
  }
  return el;
}

const imageStatusCache = new Map<string, "loading" | "ok" | "error">();
const imageListeners = new Set<() => void>();

function probeAssetImage(pngName: string): "loading" | "ok" | "error" {
  if (!pngName) return "error";
  if (pngName === "blank.png") return "ok";
  const url = assetUrl(pngName);
  const cached = imageStatusCache.get(url);
  if (cached) return cached;
  if (typeof Image !== "function") {
    imageStatusCache.set(url, "ok");
    return "ok";
  }
  imageStatusCache.set(url, "loading");
  const img = new Image();
  img.onload = () => {
    imageStatusCache.set(url, "ok");
    imageListeners.forEach((fn) => fn());
  };
  img.onerror = () => {
    imageStatusCache.set(url, "error");
    imageListeners.forEach((fn) => fn());
  };
  img.src = url;
  return "loading";
}

function applySceneGeom(scene?: SceneDef | null): GeomState {
  const room = scene?.room || {};
  const cols = clampNumber(room.cols, 4, 64, 12);
  const rows = clampNumber(room.rows, 4, 64, 12);
  const wall = clampNumber(room.wallHeight, 60, 1200, 280);
  const canvas = Array.isArray(room.canvas) ? room.canvas : [1000, 643];
  const canvasW = clampNumber(canvas[0], 400, 4000, 1000);
  const canvasH = clampNumber(canvas[1], 300, 4000, 643);
  const mx = clampNumber(room.margin?.x, 0, 240, 24);
  const top = clampNumber(room.margin?.top, 0, 240, 4);
  const kx = (canvasW - 2 * mx) / (cols + rows);
  const ky = kx * clampNumber(room.projection, 0.3, 0.6, 0.375);
  const cx = mx + rows * kx;
  const cy = top + wall;

  const camRaw = room.camera || {};
  const mode = camRaw.mode === "follow" || camRaw.mode === "soft" ? camRaw.mode : "fixed";
  const winW = clampNumber(Array.isArray(camRaw.window) ? camRaw.window[0] : undefined, 200, canvasW, canvasW);
  const winH = clampNumber(Array.isArray(camRaw.window) ? camRaw.window[1] : undefined, 150, canvasH, canvasH);
  const follow = clampNumber(camRaw.follow, 0, 1, mode === "soft" ? 0.35 : 1);

  const spots: Record<string, { fx: number; fy: number }> = {
    center: { fx: cols / 2, fy: rows / 2 },
  };
  if (scene?.spots) {
    for (const [k, sp] of Object.entries(scene.spots)) {
      if (sp && Number.isFinite(sp.fx) && Number.isFinite(sp.fy)) {
        spots[k] = { fx: sp.fx, fy: sp.fy };
      }
    }
  }
  return { canvasW, canvasH, cols, rows, wall, kx, ky, cx, cy, camera: { mode, windowW: winW, windowH: winH, follow }, spots };
}

function project(geom: GeomState, fx: number, fy: number): [number, number] {
  return [geom.cx + (fx - fy) * geom.kx, geom.cy + (fx + fy) * geom.ky];
}

function raisePt(p: [number, number], dy: number): [number, number] {
  return [p[0], p[1] - dy];
}

function ptsAttr(list: Array<[number, number]>): string {
  return list.map((p) => `${Math.round(p[0] * 10) / 10},${Math.round(p[1] * 10) / 10}`).join(" ");
}

function isoBox(
  geom: GeomState,
  fx0: number,
  fy0: number,
  fx1: number,
  fy1: number,
  height: number,
  palette: { top: string; right: string; left: string; stroke?: string; strokeWidth?: number },
): SVGGElement {
  const a = project(geom, fx0, fy0);
  const b = project(geom, fx1, fy0);
  const c = project(geom, fx1, fy1);
  const d = project(geom, fx0, fy1);
  const stroke = palette.stroke || "rgba(80,52,30,0.16)";
  const sw = palette.strokeWidth ?? 1;
  return hSvg(
    "g",
    null,
    hSvg("polygon", { points: ptsAttr([raisePt(d, height), raisePt(c, height), c, d]), fill: palette.left, stroke, "stroke-width": sw }),
    hSvg("polygon", { points: ptsAttr([raisePt(b, height), raisePt(c, height), c, b]), fill: palette.right, stroke, "stroke-width": sw }),
    hSvg("polygon", { points: ptsAttr([raisePt(a, height), raisePt(b, height), raisePt(c, height), raisePt(d, height)]), fill: palette.top, stroke, "stroke-width": sw }),
  );
}

function gradientVector(angle?: number): { x1: string; y1: string; x2: string; y2: string } {
  const rad = (clampNumber(angle, 0, 360, 90) * Math.PI) / 180;
  const dx = Math.cos(rad) / 2;
  const dy = Math.sin(rad) / 2;
  return {
    x1: (0.5 - dx).toFixed(3),
    y1: (0.5 - dy).toFixed(3),
    x2: (0.5 + dx).toFixed(3),
    y2: (0.5 + dy).toFixed(3),
  };
}

const PALETTE = {
  woodTop: "#c99a6d",
  woodRight: "#a87a52",
  woodLeft: "#8a6039",
  rug: "#d9c6a6",
  rugDark: "#c3ac89",
  plant: "#6f9a63",
  plantDark: "#4f7a49",
  metal: "#7b6a58",
  screen: "#8fd0e8",
};

const DAYLIGHT_TINTS: Record<PeriodId, string> = {
  dawn: "#ffd0a2",
  morning: "#fff0c8",
  noon: "#fffbe4",
  afternoon: "#ffeecb",
  evening: "#ffb27a",
  night: "#9db4e0",
  deepNight: "#8fa6d6",
};

function renderRoomDefs(geom: GeomState, bg: BackgroundDef): SVGDefsElement {
  const defs = hSvg("defs");
  const layers = bg.layers || [];
  for (const layer of layers) {
    const fill = layer.fill || {};
    const stops = Array.isArray(fill.stops) && fill.stops.length > 0
      ? fill.stops
      : [{ at: 0, color: "#ffffff" }, { at: 1, color: "#dddddd" }];
    const gv = gradientVector(fill.angle);
    const grad = hSvg("linearGradient", { id: `fh-bg-${layer.id}`, ...gv });
    for (const s of stops) {
      grad.appendChild(hSvg("stop", { offset: `${clamp01(Number(s.at) || 0) * 100}%`, "stop-color": s.color || "#cccccc" }));
    }
    defs.appendChild(grad);

    if (layer.tile?.art) {
      const st = probeAssetImage(layer.tile.art);
      if (st === "ok" || st === "loading") {
        const size = Array.isArray(layer.tile.size) ? layer.tile.size.map(Number) : [];
        const tw = Number.isFinite(size[0]) && size[0] > 0.1 ? size[0] : 2;
        const th = Number.isFinite(size[1]) && size[1] > 0.1 ? size[1] : 2;
        const side = layer.side === "fx0" ? -1 : 1;
        const transform = layer.kind === "floor"
          ? `matrix(${geom.kx} ${geom.ky} ${-geom.kx} ${geom.ky} 0 0)`
          : `matrix(${side * geom.kx} ${geom.ky} 0 -1 ${geom.cx} ${geom.cy})`;
        const pat = hSvg("pattern", {
          id: `fh-tex-${layer.id}`,
          patternUnits: "userSpaceOnUse",
          width: tw,
          height: th,
          patternTransform: transform,
        });
        pat.appendChild(hSvg("image", {
          href: assetUrl(layer.tile.art),
          x: 0,
          y: 0,
          width: tw,
          height: th,
          preserveAspectRatio: "none",
        }));
        defs.appendChild(pat);
      }
    }
  }

  const radial = (id: string, stops: Array<[string, string, number]>, extra?: Record<string, string>) => {
    const g = hSvg("radialGradient", { id, ...(extra || {}) });
    for (const [offset, color, opacity] of stops) {
      g.appendChild(hSvg("stop", { offset, "stop-color": color, "stop-opacity": opacity }));
    }
    defs.appendChild(g);
  };

  radial("fh-shadow", [["0%", "#000000", 0.35], ["100%", "#000000", 0]]);
  radial("fh-lamp-glow", [["0%", "#ffd79a", 0.95], ["100%", "#ffd79a", 0]]);
  radial("fh-tv-halo", [["0%", "#ffffff", 0.9], ["45%", "#dbe9ff", 0.45], ["100%", "#cfe0ff", 0]]);
  radial("fh-moon-light", [["0%", "#eaf2ff", 0.75], ["45%", "#cfe0ff", 0.28], ["100%", "#cfe0ff", 0]]);
  radial("fh-sun-light", [["0%", "#fff0c9", 0.85], ["50%", "#ffe29a", 0.35], ["100%", "#fff0c9", 0]]);
  radial("fh-room-light", [["0%", "#fff1d2", 0.5], ["58%", "#ffd9a6", 0.16], ["100%", "#ffd9a6", 0]]);
  radial("fh-lighthouse-beam", [["0%", "#fff2ba", 0.85], ["55%", "#ffd982", 0.26], ["100%", "#ffd982", 0]]);

  const skyStops: Record<PeriodId, Array<[string, string]>> = {
    dawn: [["0%", "#5d5a86"], ["55%", "#d79a86"], ["100%", "#f4cda2"]],
    morning: [["0%", "#5c9bd8"], ["100%", "#e9f4fb"]],
    noon: [["0%", "#2f7ccd"], ["100%", "#d8ecfa"]],
    afternoon: [["0%", "#3d87d8"], ["70%", "#8fc4ec"], ["100%", "#d9ecf9"]],
    evening: [["0%", "#5d4e78"], ["60%", "#dd9a83"], ["100%", "#f6cfa2"]],
    night: [["0%", "#1b2444"], ["100%", "#3b4775"]],
    deepNight: [["0%", "#131a33"], ["100%", "#26305a"]],
  };
  for (const [pid, list] of Object.entries(skyStops)) {
    const lg = hSvg("linearGradient", { id: `fh-sky-${pid}`, x1: "0", y1: "0", x2: "0", y2: "1" });
    for (const [off, col] of list) lg.appendChild(hSvg("stop", { offset: off, "stop-color": col }));
    defs.appendChild(lg);
  }

  const soft = hSvg("filter", { id: "fh-soft", x: "-20%", y: "-20%", width: "140%", height: "140%" });
  soft.appendChild(hSvg("feGaussianBlur", { stdDeviation: 9 }));
  defs.appendChild(soft);
  return defs;
}

function renderBackdrop(geom: GeomState, bg: BackgroundDef): SVGGElement {
  const g = hSvg("g", { className: "fh-backdrop" });
  const layers = bg.layers || [];
  if (layers.length === 0) return g;
  const order = Array.isArray(bg.renderOrder) && bg.renderOrder.length > 0 ? bg.renderOrder : layers.map((l) => l.id);
  const a = project(geom, 0, 0);
  const b = project(geom, geom.cols, 0);
  const c = project(geom, geom.cols, geom.rows);
  const d = project(geom, 0, geom.rows);

  for (const id of order) {
    const layer = layers.find((l) => l.id === id);
    if (!layer) continue;
    if (layer.kind === "floor") {
      g.appendChild(hSvg("polygon", { points: ptsAttr([a, b, c, d]), fill: `url(#fh-bg-${layer.id})` }));
      if (layer.tile?.art && probeAssetImage(layer.tile.art) === "ok") {
        g.appendChild(hSvg("polygon", { points: ptsAttr([a, b, c, d]), fill: `url(#fh-tex-${layer.id})` }));
      }
      if (layer.grid) {
        const step = clampNumber(layer.grid.step, 0.5, 8, 1);
        const color = layer.grid.color || "#b89f7c";
        const opacity = clampNumber(layer.grid.opacity, 0, 1, 0.35);
        const gridG = hSvg("g", { "pointer-events": "none" });
        for (let fx = step; fx < geom.cols - 0.001; fx += step) {
          const p0 = project(geom, fx, 0);
          const p1 = project(geom, fx, geom.rows);
          gridG.appendChild(hSvg("line", { x1: p0[0], y1: p0[1], x2: p1[0], y2: p1[1], stroke: color, "stroke-width": 1, opacity }));
        }
        for (let fy = step; fy < geom.rows - 0.001; fy += step) {
          const p0 = project(geom, 0, fy);
          const p1 = project(geom, geom.cols, fy);
          gridG.appendChild(hSvg("line", { x1: p0[0], y1: p0[1], x2: p1[0], y2: p1[1], stroke: color, "stroke-width": 1, opacity: opacity * 0.62 }));
        }
        g.appendChild(gridG);
      }
    } else if (layer.kind === "wall") {
      const hVal = clampNumber(layer.height, 40, 1600, geom.wall);
      const quad = layer.side === "fx0"
        ? [a, d, raisePt(d, hVal), raisePt(a, hVal)]
        : [a, b, raisePt(b, hVal), raisePt(a, hVal)];
      g.appendChild(hSvg("polygon", { points: ptsAttr(quad), fill: `url(#fh-bg-${layer.id})` }));
      if (layer.tile?.art && probeAssetImage(layer.tile.art) === "ok") {
        g.appendChild(hSvg("polygon", { points: ptsAttr(quad), fill: `url(#fh-tex-${layer.id})` }));
      }
      if (layer.trim?.base?.color) {
        const baseH = clampNumber(layer.trim.base.height, 2, 40, 9);
        const pts = layer.side === "fx0" ? [raisePt(a, 8), raisePt(d, 8), d] : [raisePt(a, 8), raisePt(b, 8), b];
        g.appendChild(hSvg("polyline", { points: ptsAttr(pts), fill: "none", stroke: layer.trim.base.color, "stroke-width": baseH, opacity: 0.9 }));
      }
      if (layer.trim?.top?.color) {
        const topH = clampNumber(layer.trim.top.height, 2, 60, 18);
        const dy = hVal - topH - 8;
        const pts = layer.side === "fx0" ? [raisePt(a, dy), raisePt(d, dy)] : [raisePt(a, dy), raisePt(b, dy)];
        g.appendChild(hSvg("polyline", { points: ptsAttr(pts), fill: "none", stroke: layer.trim.top.color, "stroke-width": topH, "stroke-linecap": "round" }));
      }
    }
  }

  const rightWall = layers.find((l) => l.kind === "wall" && l.side === "fy0");
  if (rightWall?.trim?.top?.color) {
    const rh = clampNumber(rightWall.height, 40, 500, geom.wall);
    const pTop = raisePt(a, rh - 12);
    const pBot = raisePt(a, rh - 40);
    g.appendChild(hSvg("polygon", {
      points: ptsAttr([pBot, pTop, [pTop[0] + 12, pTop[1]], [pBot[0] + 12, pBot[1]]]),
      fill: rightWall.trim.top.color,
    }));
  }
  return g;
}

function renderWindowLight(geom: GeomState, specs: WindowLightSpec[], day: number, period: PeriodId): SVGGElement | null {
  if (!specs.length || !Number.isFinite(day) || day < 0.12) return null;
  const wrap = hSvg("g", { className: "fh-window-lights", "pointer-events": "none" });
  for (const spec of specs) {
    const color = spec.color || DAYLIGHT_TINTS[period] || "#ffe9c4";
    const fromRight = spec.from !== "left";
    const at = clampNumber(spec.at, 0, 1, 0.62);
    const spread = clampNumber(spec.spread, 0.5, 16, 3);
    const reach = clampNumber(spec.reach, 0.5, geom.rows, 2.8);
    const skew = clampNumber(spec.skew, -3, 3, fromRight ? 0.9 : -0.9);
    const center = fromRight ? at * geom.cols : (1 - at) * geom.cols;
    const half = spread / 2;
    const near = 0.12;
    const quad: Array<[number, number]> = [
      [center - half, near],
      [center + half, near],
      [center + half + skew, Math.min(geom.rows, near + reach)],
      [center - half + skew, Math.min(geom.rows, near + reach)],
    ];
    const alpha = (0.16 + day * 0.4) * clampNumber(spec.alpha, 0, 1, 0.55);
    const wallGlow = clampNumber(spec.wallGlow, 0, 300, 90);
    const p0 = project(geom, quad[0][0], near);
    const p1 = project(geom, quad[1][0], near);
    wrap.appendChild(hSvg("polygon", {
      points: ptsAttr(quad.map(([fx, fy]) => project(geom, fx, fy))),
      fill: color,
      opacity: alpha.toFixed(3),
      filter: "url(#fh-soft)",
    }));
    wrap.appendChild(hSvg("polygon", {
      points: ptsAttr([p0, p1, [p1[0], p1[1] - wallGlow], [p0[0], p0[1] - wallGlow]]),
      fill: color,
      opacity: (alpha * 0.55).toFixed(3),
      filter: "url(#fh-soft)",
    }));
  }
  return wrap;
}

function renderTVGlow(
  geom: GeomState,
  spec: NonNullable<FurnitureDef["screenGlow"]>,
  rect: [number, number, number, number],
  day: number,
  roomLit: boolean,
): SVGGElement | null {
  const ratio = Array.isArray(spec.screen) && spec.screen.length === 4 ? spec.screen : [0.22, 0.02, 0.58, 0.46];
  const sx = rect[0] + rect[2] * ratio[0];
  const sy = rect[1] + rect[3] * ratio[1];
  const sw = Math.max(8, rect[2] * ratio[2]);
  const sh = Math.max(8, rect[3] * ratio[3]);
  const scx = sx + sw / 2;
  const scy = sy + sh / 2;
  const night = 1 - clampNumber(day, 0, 1, 1);
  const baseAlpha = clampNumber(spec.alpha, 0, 1, 0.55);
  const alpha = baseAlpha * (0.05 + night * 0.95) * (roomLit ? 0.45 : 1);
  if (alpha <= 0.01) return null;

  const bx = rect[0] + rect[2] / 2;
  const by = rect[1] + rect[3];
  const gfx = ((bx - geom.cx) / geom.kx + (by - geom.cy) / geom.ky) / 2;
  const gfy = ((by - geom.cy) / geom.ky - (bx - geom.cx) / geom.kx) / 2;
  const halfW = clampNumber(spec.width, 0.2, 12, (sw / geom.kx) * 0.75);
  const reach = clampNumber(spec.reach, 0.3, 10, 2.4);
  const offX = Array.isArray(spec.offset) ? clampNumber(spec.offset[0], -600, 600, 0) : 0;
  const offY = Array.isArray(spec.offset) ? clampNumber(spec.offset[1], -600, 600, 0) : 0;
  const pool = [
    project(geom, gfx - halfW, Math.max(0, gfy - 0.1)),
    project(geom, gfx + halfW, Math.max(0, gfy - 0.1)),
    project(geom, gfx + halfW * 1.3, gfy + reach),
    project(geom, gfx - halfW * 1.3, gfy + reach),
  ].map(([x, y]) => [x + offX, y + offY] as [number, number]);
  const halo = Math.max(sw, sh) * 0.7;

  return hSvg(
    "g",
    { className: "fh-tv-glow", "pointer-events": "none" },
    hSvg("polygon", { points: ptsAttr(pool), fill: "#eef4ff", opacity: (alpha * 0.85).toFixed(3), filter: "url(#fh-soft)" }),
    hSvg("ellipse", { cx: scx, cy: scy, rx: halo, ry: halo * 0.8, fill: "url(#fh-tv-halo)", opacity: Math.min(0.95, alpha * 1.25).toFixed(3) }),
    hSvg("rect", { x: sx, y: sy, width: sw, height: sh, fill: "#ffffff", opacity: Math.min(0.35, alpha * 0.45).toFixed(3) }),
  );
}

function renderRoomGlow(geom: GeomState): SVGGElement {
  return hSvg(
    "g",
    { className: "fh-room-glow", "pointer-events": "none" },
    hSvg("ellipse", {
      cx: geom.canvasW / 2,
      cy: geom.canvasH * 0.46,
      rx: geom.canvasW * 0.62,
      ry: geom.canvasH * 0.58,
      fill: "url(#fh-room-light)",
      opacity: 0.55,
    }),
  );
}

const SYNODIC_DAYS = 29.530588853;
const NEW_MOON_AT = Date.UTC(2000, 0, 6, 18, 14);

function moonPhase(nowMs: number) {
  const days = (nowMs - NEW_MOON_AT) / 86400000;
  let phase = (days % SYNODIC_DAYS) / SYNODIC_DAYS;
  if (phase < 0) phase += 1;
  const illumination = (1 - Math.cos(2 * Math.PI * phase)) / 2;
  return { phase, illumination, waxing: phase < 0.5 };
}

function moonLitPath(cx: number, cy: number, r: number, info: { phase: number; illumination: number; waxing: boolean }): string {
  const N = 40;
  const a = r * Math.abs(Math.cos(2 * Math.PI * info.phase));
  const side = info.waxing ? 1 : -1;
  const bulge = info.illumination < 0.5 ? 1 : -1;
  const pts: Array<[number, number]> = [];
  for (let i = 0; i <= N; i++) {
    const t = -Math.PI / 2 + (Math.PI * i) / N;
    pts.push([cx + side * r * Math.cos(t), cy + r * Math.sin(t)]);
  }
  for (let i = N; i >= 0; i--) {
    const t = -Math.PI / 2 + (Math.PI * i) / N;
    const dy = Math.sin(t);
    pts.push([cx + side * bulge * a * Math.sqrt(Math.max(0, 1 - dy * dy)), cy + r * dy]);
  }
  return `M${pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join("L")}Z`;
}

function sunMoonWindow(kind: "sun" | "moon", nowMs: number, lat = 35) {
  const date = new Date(nowMs);
  const dayOfYear = Math.floor((date.getTime() - new Date(date.getFullYear(), 0, 0).getTime()) / 86400000);
  const latRad = (lat * Math.PI) / 180;
  const decl = ((23.44 * Math.PI) / 180) * Math.sin((2 * Math.PI * (dayOfYear - 81)) / 365);
  const cosH = -Math.tan(latRad) * Math.tan(decl);
  const H = Math.acos(Math.max(-1, Math.min(1, cosH)));
  const half = (H * 180) / Math.PI / 15;
  let rise = 12 - half;
  let set = 12 + half;
  if (kind === "moon") {
    const days = (nowMs / 1000 - NEW_MOON_AT / 1000) / 86400;
    const age = ((days % SYNODIC_DAYS) + SYNODIC_DAYS) % SYNODIC_DAYS;
    const shift = age * 0.8;
    rise += shift;
    set += shift;
  }
  return { rise, set };
}

function gardenBody(geom: GeomState, kind: "sun" | "moon", nowMs: number, band?: number) {
  const date = new Date(nowMs);
  const hour = date.getHours() + date.getMinutes() / 60;
  const W = geom.canvasW;
  const H = geom.canvasH;
  const win = sunMoonWindow(kind, nowMs, 35);
  let t = 0;
  if (kind === "sun") {
    const rise = win.rise - 2.5;
    const set = win.set + 2.5;
    if (hour <= rise || hour >= set) return null;
    t = (hour - rise) / Math.max(0.4, set - rise);
  } else {
    const mRise = ((win.rise % 24) + 24) % 24;
    let mSet = ((win.set % 24) + 24) % 24;
    if (mSet <= mRise) mSet += 24;
    const hh = hour < mRise ? hour + 24 : hour;
    if (hh <= mRise || hh >= mSet) return null;
    t = (hh - mRise) / Math.max(0.2, mSet - mRise);
  }
  const strip = band && band > 0 ? band : Math.round(H * 0.16);
  const r = Math.min(Math.max(10, strip * 0.24), Math.max(10, W * 0.024));
  const x = W * (0.9 - 0.8 * t);
  const rawY = strip * (0.52 - Math.sin(Math.PI * t) * 0.3);
  const y = Math.min(Math.max(rawY, r + 4), Math.max(r + 4, strip - r - 4));
  const alpha = kind === "sun" ? Math.min(1, 0.25 + daylightOf(hour) * 1.1) : 0.88;
  return { x, y, r, alpha: clamp01(alpha) };
}

function seededRandom(seed: number): () => number {
  let value = seed % 2147483647;
  if (value <= 0) value += 2147483646;
  return () => {
    value = (value * 16807) % 2147483647;
    return (value - 1) / 2147483646;
  };
}

const SEASON_CONSTELLATIONS: Record<SeasonId, Array<{ id: string; box: [number, number]; stars: Array<[number, number]>; lines: Array<[number, number]> }>> = {
  spring: [
    { id: "leo", box: [0.08, 0.18], stars: [[0.1, 0.82], [0.05, 0.55], [0.3, 0.62], [0.48, 0.85], [0.7, 0.6], [0.86, 0.42], [0.66, 0.2]], lines: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 3]] },
    { id: "ursa-major", box: [0.68, 0.42], stars: [[0.05, 0.55], [0.2, 0.65], [0.35, 0.75], [0.5, 0.7], [0.6, 0.5], [0.72, 0.62], [0.85, 0.55]], lines: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6]] },
  ],
  summer: [
    { id: "cygnus", box: [0.42, 0.18], stars: [[0.5, 0.05], [0.5, 0.4], [0.5, 0.95], [0.15, 0.55], [0.85, 0.55]], lines: [[0, 1], [1, 2], [3, 1], [1, 4]] },
    { id: "scorpius", box: [0.08, 0.25], stars: [[0.12, 0.2], [0.2, 0.35], [0.28, 0.5], [0.42, 0.62], [0.58, 0.7], [0.72, 0.62], [0.8, 0.45]], lines: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6]] },
  ],
  autumn: [
    { id: "cassiopeia", box: [0.1, 0.2], stars: [[0.05, 0.7], [0.28, 0.3], [0.5, 0.62], [0.72, 0.25], [0.92, 0.6]], lines: [[0, 1], [1, 2], [2, 3], [3, 4]] },
    { id: "pegasus", box: [0.55, 0.24], stars: [[0.1, 0.15], [0.8, 0.2], [0.85, 0.75], [0.15, 0.8]], lines: [[0, 1], [1, 2], [2, 3], [3, 0]] },
  ],
  winter: [
    { id: "orion", box: [0.1, 0.24], stars: [[0.15, 0.12], [0.85, 0.2], [0.45, 0.5], [0.55, 0.52], [0.65, 0.54], [0.1, 0.85], [0.9, 0.9]], lines: [[0, 2], [1, 4], [2, 3], [3, 4], [0, 5], [1, 6]] },
    { id: "taurus", box: [0.52, 0.32], stars: [[0.2, 0.85], [0.35, 0.5], [0.6, 0.35], [0.85, 0.45], [0.75, 0.15]], lines: [[0, 1], [1, 2], [2, 3], [2, 4]] },
  ],
};

interface RenderContext {
  geom: GeomState;
  scene: SceneDef | null;
  roomProps: RoomPropsState;
  period: PeriodId;
  season: SeasonId;
  daylight: number;
  nowMs: number;
  behaviorId: string;
  swingPhase: string;
  mapId: WorldMapId;
  roomLit: boolean;
}

type PresetFn = (ctx: RenderContext, part: FurniturePartDef & { anchorRect?: [number, number, number, number] }) => SVGElement | null;

const PRESETS: Record<string, PresetFn> = {
  none: () => null,

  desk: (ctx) => {
    const { geom, roomProps } = ctx;
    const lamp = Boolean(roomProps.deskLamp);
    const lampBase = project(geom, 2.0, 5.6);
    const legPt = project(geom, 0.7, 6.4);
    const mugPt = raisePt(project(geom, 2.1, 4.4), 68);
    return hSvg(
      "g",
      { className: "fh-desk" },
      isoBox(geom, 0.5, 2.6, 2.5, 6.4, 64, { top: PALETTE.woodTop, right: PALETTE.woodRight, left: PALETTE.woodLeft }),
      hSvg("rect", { x: legPt[0] - 3, y: legPt[1] - 62, width: 6, height: 62, fill: PALETTE.woodLeft, opacity: 0.85 }),
      isoBox(geom, 0.95, 3.5, 1.85, 4.3, 74, { top: "#4a4550", right: "#38333f", left: "#2c2734" }),
      hSvg("polygon", {
        points: ptsAttr([
          raisePt(project(geom, 1.0, 3.5), 78),
          raisePt(project(geom, 1.8, 3.5), 78),
          raisePt(project(geom, 1.8, 3.5), 116),
          raisePt(project(geom, 1.0, 3.5), 116),
        ]),
        fill: PALETTE.screen,
        stroke: "#4a4550",
        "stroke-width": 2,
      }),
      isoBox(geom, 0.75, 4.9, 1.45, 5.5, 72, { top: "#c9a06f", right: "#a8825a", left: "#8a6a48" }),
      isoBox(geom, 0.8, 4.96, 1.4, 5.44, 82, { top: "#8f9bd0", right: "#7883b6", left: "#626c9b" }),
      hSvg("circle", { cx: mugPt[0], cy: mugPt[1], r: 7, fill: "#f2ece0", stroke: "#c7b49b", "stroke-width": 1.5 }),
      hSvg("rect", { x: lampBase[0] - 2, y: lampBase[1] - 78, width: 4, height: 78, fill: PALETTE.metal }),
      hSvg("polygon", {
        points: ptsAttr([
          [lampBase[0] - 22, lampBase[1] - 74],
          [lampBase[0] + 22, lampBase[1] - 74],
          [lampBase[0] + 13, lampBase[1] - 96],
          [lampBase[0] - 13, lampBase[1] - 96],
        ]),
        fill: lamp ? "#f7d79b" : "#b9a48c",
        stroke: "#8a7358",
        "stroke-width": 1.5,
      }),
    );
  },

  desk_glow: (ctx) => {
    const lamp = Boolean(ctx.roomProps.deskLamp);
    if (!lamp) return null;
    const lampBase = project(ctx.geom, 2.0, 5.6);
    const deskPt = project(ctx.geom, 1.8, 5.6);
    return hSvg(
      "g",
      { className: "fh-light-source", "pointer-events": "none" },
      hSvg("ellipse", { cx: lampBase[0], cy: lampBase[1] - 62, rx: 120, ry: 62, fill: "url(#fh-lamp-glow)", opacity: 0.55 }),
      hSvg("ellipse", { cx: deskPt[0], cy: deskPt[1] + 8, rx: 140, ry: 62, fill: "url(#fh-lamp-glow)", opacity: 0.22 }),
    );
  },

  shelf: (ctx) => {
    const { geom } = ctx;
    const g = hSvg("g", { className: "fh-shelf" });
    g.appendChild(isoBox(geom, 0.5, 8.6, 2.3, 10.2, 148, { top: PALETTE.woodTop, right: PALETTE.woodRight, left: PALETTE.woodLeft }));
    g.appendChild(hSvg("polygon", {
      points: ptsAttr([
        raisePt(project(geom, 0.5, 10.2), 146),
        raisePt(project(geom, 2.3, 10.2), 146),
        raisePt(project(geom, 2.3, 10.2), 4),
        raisePt(project(geom, 0.5, 10.2), 4),
      ]),
      fill: "#5d4530",
      opacity: 0.5,
    }));
    for (const dy of [44, 84, 124]) {
      const p0 = raisePt(project(geom, 0.5, 10.2), dy);
      const p1 = raisePt(project(geom, 2.3, 10.2), dy);
      g.appendChild(hSvg("line", { x1: p0[0], y1: p0[1], x2: p1[0], y2: p1[1], stroke: "#6b4e34", "stroke-width": 3 }));
    }
    const colors = ["#e0a98f", "#9fb6d8", "#a9c49a", "#d3b0d0", "#e6cb92", "#8fc0bc", "#d99a9a", "#b0b6d8"];
    for (let i = 0; i < 8; i++) {
      const fx = 0.72 + (i % 4) * 0.36;
      const dy = 14 + Math.floor(i / 4) * 40;
      const p = raisePt(project(geom, fx, 10.2), dy);
      g.appendChild(hSvg("rect", { x: p[0] - 4, y: p[1] - 24, width: 8, height: 24, rx: 1, fill: colors[i] }));
    }
    return g;
  },

  rug: (ctx) => {
    const { geom } = ctx;
    return hSvg(
      "g",
      { className: "fh-rug" },
      hSvg("polygon", {
        points: ptsAttr([project(geom, 2.4, 8.8), project(geom, 6.4, 8.8), project(geom, 6.4, 12.4), project(geom, 2.4, 12.4)]),
        fill: PALETTE.rug,
        opacity: 0.85,
        stroke: PALETTE.rugDark,
        "stroke-width": 2,
      }),
      hSvg("polygon", {
        points: ptsAttr([project(geom, 2.9, 9.3), project(geom, 5.9, 9.3), project(geom, 5.9, 11.9), project(geom, 2.9, 11.9)]),
        fill: "none",
        stroke: "#efdfc2",
        "stroke-width": 2,
        opacity: 0.7,
      }),
    );
  },

  plant: (ctx) => {
    const p = project(ctx.geom, 10.85, 6.05);
    return hSvg(
      "g",
      { className: "fh-plant" },
      isoBox(ctx.geom, 10.4, 5.6, 11.3, 6.5, 32, { top: "#c98c6c", right: "#a9714f", left: "#8b5c3f" }),
      hSvg("path", { d: `M ${p[0]} ${p[1] - 32} C ${p[0] - 27} ${p[1] - 72} ${p[0] - 10} ${p[1] - 98} ${p[0] + 4} ${p[1] - 76} C ${p[0] + 18} ${p[1] - 102} ${p[0] + 31} ${p[1] - 68} ${p[0] + 6} ${p[1] - 42} Z`, fill: PALETTE.plant }),
      hSvg("path", { d: `M ${p[0] + 2} ${p[1] - 34} C ${p[0] - 10} ${p[1] - 48} ${p[0] - 31} ${p[1] - 56} ${p[0] - 25} ${p[1] - 38} Z`, fill: PALETTE.plantDark }),
    );
  },

  night_lamp: (ctx) => {
    const lamp = Boolean(ctx.roomProps.bedLamp);
    const x = 848;
    const y = 352;
    const width = 72;
    const height = 128;
    const offSt = probeAssetImage("lamp-off.png");
    const onSt = probeAssetImage("lamp-on.png");
    if (offSt === "ok" && onSt === "ok") {
      return hSvg(
        "g",
        { className: "fh-nightstand", transform: `translate(${x}, ${y})` },
        hSvg("image", { href: assetUrl(lamp ? "lamp-on.png" : "lamp-off.png"), x: 0, y: 0, width, height, preserveAspectRatio: "none" }),
      );
    }
    return hSvg(
      "g",
      { className: "fh-nightstand", transform: `translate(${x}, ${y})` },
      hSvg("polygon", { points: "12,62 60,44 66,104 18,122", fill: "#9e724d", stroke: "#5c4128", "stroke-width": 1.2 }),
      hSvg("polygon", { points: "12,62 36,72 36,126 12,116", fill: "#815b3b", stroke: "#5c4128", "stroke-width": 1.2 }),
      hSvg("polygon", { points: "6,56 36,68 66,50 36,38", fill: "#c99a6d", stroke: "#5c4128", "stroke-width": 1.2 }),
      hSvg("rect", { x: 34, y: 24, width: 4, height: 28, fill: "#6f5b48" }),
      hSvg("polygon", {
        points: "20,26 52,26 44,6 28,6",
        fill: lamp ? "#ffe7a8" : "#d8ccb8",
        stroke: lamp ? "#e5a94c" : "#8b7862",
        "stroke-width": 1.5,
      }),
    );
  },

  night_lamp_glow: (ctx) => {
    if (!ctx.roomProps.bedLamp) return null;
    return hSvg(
      "g",
      { className: "fh-light-source", "pointer-events": "none" },
      hSvg("ellipse", { cx: 884, cy: 388, rx: 96, ry: 58, fill: "url(#fh-lamp-glow)", opacity: 0.6 }),
    );
  },

  lamp_glow: (_ctx, part) => {
    const r = Array.isArray(part.rect) ? part.rect.map(Number) : null;
    if (!r) return null;
    const cx = r[0] + r[2] / 2;
    const headY = r[1] + r[3] * 0.16;
    return hSvg(
      "g",
      { className: "fh-lamp-glow", "pointer-events": "none" },
      hSvg("circle", { cx, cy: headY, r: Math.max(r[2], 70) * 1.25, fill: "url(#fh-lamp-glow)", opacity: 0.7 }),
      hSvg("ellipse", { cx, cy: r[1] + r[3], rx: r[2] * 2.2, ry: r[2] * 0.55, fill: "url(#fh-lamp-glow)", opacity: 0.45 }),
    );
  },

  candle_glow: (_ctx, part) => {
    const r = Array.isArray(part.rect) ? part.rect.map(Number) : null;
    if (!r) return null;
    const cx = r[0] + r[2] / 2;
    const cy = r[1] + r[3] * 0.45;
    const radius = Math.max(r[2], r[3]) * 1.4;
    return hSvg(
      "g",
      { className: "fh-candle-glow", "pointer-events": "none" },
      hSvg("circle", { cx, cy, r: radius, fill: "url(#fh-lamp-glow)", opacity: 0.5 }),
      hSvg("circle", { cx, cy, r: radius * 0.45, fill: "url(#fh-lamp-glow)", opacity: 0.35 }),
    );
  },

  garden_sky: (ctx) => {
    const W = ctx.geom.canvasW;
    const H = ctx.geom.canvasH;
    const g = hSvg("g");
    g.appendChild(hSvg("rect", { x: 0, y: 0, width: W, height: H, fill: `url(#fh-sky-${ctx.period})` }));
    const daytime = ctx.period === "morning" || ctx.period === "noon" || ctx.period === "afternoon" || ctx.period === "evening";
    if (ctx.season === "winter" && daytime) {
      g.appendChild(hSvg("rect", { x: 0, y: H * 0.55, width: W, height: H * 0.45, fill: "#ffcf9a", opacity: 0.16 }));
    }
    return g;
  },

  garden_stars: (ctx, part) => {
    const nightness = ctx.period === "deepNight" ? 1 : ctx.period === "night" ? 0.9 : ctx.period === "evening" || ctx.period === "dawn" ? 0.35 : 0;
    if (nightness <= 0.02) return null;
    const W = ctx.geom.canvasW;
    const band = part.band && part.band > 0 ? part.band : Math.round(ctx.geom.canvasH * 0.18);
    const seedMap: Record<SeasonId, number> = { spring: 11, summer: 37, autumn: 59, winter: 83 };
    const rnd = seededRandom(seedMap[ctx.season] || 7);
    const g = hSvg("g", { className: "fh-garden-stars", "pointer-events": "none" });
    for (let i = 0; i < 80; i++) {
      g.appendChild(hSvg("circle", {
        cx: (rnd() * W).toFixed(1),
        cy: (rnd() * band * 0.92 + band * 0.04).toFixed(1),
        r: (0.6 + rnd() * 1.4).toFixed(2),
        fill: "#eef4ff",
        opacity: ((0.25 + rnd() * 0.6) * nightness).toFixed(3),
      }));
    }
    const list = SEASON_CONSTELLATIONS[ctx.season] || SEASON_CONSTELLATIONS.spring;
    for (const item of list) {
      const side = band * 0.62;
      const ox = item.box[0] * W;
      const oy = Math.min(item.box[1] * band, Math.max(0, band - side * 0.95));
      const pts = item.stars.map(([sx, sy]) => [ox + sx * side, oy + sy * side] as [number, number]);
      for (const [a, b] of item.lines) {
        g.appendChild(hSvg("line", {
          x1: pts[a][0].toFixed(1), y1: pts[a][1].toFixed(1),
          x2: pts[b][0].toFixed(1), y2: pts[b][1].toFixed(1),
          stroke: "#cfe0ff", "stroke-width": 0.9, opacity: (0.2 * nightness).toFixed(3),
        }));
      }
      pts.forEach(([px, py], k) => {
        g.appendChild(hSvg("circle", { cx: px.toFixed(1), cy: py.toFixed(1), r: k < 2 ? 2 : 1.5, fill: "#f4f8ff", opacity: (0.85 * nightness).toFixed(3) }));
      });
    }
    return g;
  },

  garden_moon: (ctx, part) => {
    if (ctx.period !== "evening" && ctx.period !== "night" && ctx.period !== "deepNight") return null;
    const rawInfo = moonPhase(ctx.nowMs);
    const info = rawInfo.illumination < 0.16 ? { ...rawInfo, illumination: 0.16 } : rawInfo;
    const strip = part.band && part.band > 0 ? part.band : Math.round(ctx.geom.canvasH * 0.16);
    let body = gardenBody(ctx.geom, "moon", ctx.nowMs, part.band) || {
      x: ctx.geom.canvasW * 0.22,
      y: Math.max(28, strip * 0.36),
      r: Math.min(Math.max(12, strip * 0.22), Math.max(12, ctx.geom.canvasW * 0.022)),
      alpha: 0.85,
    };
    if (ctx.mapId === "bookshop") {
      body = { x: 128, y: 150, r: 16, alpha: 0.9 };
    }
    const r = body.r * 0.92;
    const g = hSvg("g", { className: "fh-garden-moon", "pointer-events": "none" });
    g.appendChild(hSvg("circle", { cx: body.x, cy: body.y, r: body.r * 3.4, fill: "url(#fh-moon-light)", opacity: (body.alpha * (0.35 + info.illumination * 0.65)).toFixed(3) }));
    g.appendChild(hSvg("circle", { cx: body.x, cy: body.y, r, fill: "#7d8bab", opacity: (body.alpha * 0.45).toFixed(3) }));
    if (info.illumination > 0.98) {
      g.appendChild(hSvg("circle", { cx: body.x, cy: body.y, r, fill: "#f2f7ff", opacity: body.alpha.toFixed(3) }));
    } else {
      g.appendChild(hSvg("path", { d: moonLitPath(body.x, body.y, r, info), fill: "#f2f7ff", opacity: body.alpha.toFixed(3) }));
    }
    return g;
  },

  garden_sun: (ctx, part) => {
    let body = gardenBody(ctx.geom, "sun", ctx.nowMs, part.band);
    if (!body) return null;
    if (ctx.mapId === "bookshop") {
      body = { x: 128, y: 150, r: 14, alpha: body.alpha };
    }
    const st = probeAssetImage("sun-flare.png");
    const g = hSvg("g", { className: "fh-garden-sun", opacity: body.alpha.toFixed(3), style: "mix-blend-mode:screen", "pointer-events": "none" });
    if (st === "ok") {
      g.appendChild(hSvg("image", {
        className: "fh-garden-sun-flare",
        href: assetUrl("sun-flare.png"),
        x: body.x - body.r * 4.5,
        y: body.y - body.r * 4.5,
        width: body.r * 9,
        height: body.r * 9,
        preserveAspectRatio: "xMidYMid meet",
      }));
    } else {
      g.appendChild(hSvg("circle", { cx: body.x, cy: body.y, r: body.r * 3.5, fill: "url(#fh-sun-light)" }));
      g.appendChild(hSvg("circle", { cx: body.x, cy: body.y, r: body.r * 0.9, fill: "#fff7db", opacity: 0.95 }));
    }
    return g;
  },

  garden_clouds: (ctx, part) => {
    const daytime = ctx.period === "morning" || ctx.period === "noon" || ctx.period === "afternoon" || ctx.period === "dawn" || ctx.period === "evening";
    if (!daytime) return null;
    const W = ctx.geom.canvasW;
    const band = part.band && part.band > 0 ? part.band : Math.round(ctx.geom.canvasH * 0.16);
    const list = Array.isArray(part.clouds) && part.clouds.length > 0 ? part.clouds : ["cloud-1.png"];
    const rnd = seededRandom(new Date(ctx.nowMs).getDate() * 131 + 17);
    const g = hSvg("g", { className: "fh-garden-clouds", "pointer-events": "none" });
    const count = 4;
    for (let i = 0; i < count; i++) {
      const src = list[i % list.length];
      const h0 = band * (0.2 + rnd() * 0.12);
      const w0 = h0 * 2.1;
      const y0 = band * (0.1 + rnd() * 0.42);
      const x0 = ((ctx.nowMs / 1000) * 1.4 * (0.7 + rnd() * 0.5) + rnd() * (W + w0)) % (W + w0 * 2) - w0;
      const st = probeAssetImage(src);
      if (st === "ok") {
        g.appendChild(hSvg("image", { href: assetUrl(src), x: x0.toFixed(1), y: y0.toFixed(1), width: w0.toFixed(1), height: h0.toFixed(1), opacity: 0.8, preserveAspectRatio: "none" }));
      } else {
        const cy = y0 + h0 * 0.6;
        g.appendChild(hSvg("g", { opacity: 0.45 },
          hSvg("ellipse", { cx: x0 + w0 * 0.35, cy, rx: w0 * 0.25, ry: h0 * 0.34, fill: "#ffffff" }),
          hSvg("ellipse", { cx: x0 + w0 * 0.55, cy: cy - h0 * 0.1, rx: w0 * 0.28, ry: h0 * 0.42, fill: "#ffffff" }),
          hSvg("ellipse", { cx: x0 + w0 * 0.72, cy: cy + h0 * 0.04, rx: w0 * 0.2, ry: h0 * 0.28, fill: "#ffffff" }),
        ));
      }
    }
    return g;
  },

  garden_weather: (ctx) => {
    const W = ctx.geom.canvasW;
    const H = ctx.geom.canvasH;
    const isNight = ctx.period === "night" || ctx.period === "deepNight";
    const rnd = seededRandom(ctx.season.charCodeAt(0) * 97 + Math.floor(ctx.nowMs / 30_000));
    const g = hSvg("g", { className: `fh-season-weather is-${ctx.season}`, "pointer-events": "none" });
    const winBox = ctx.mapId === "bookshop" ? { x0: 78, x1: 176, y0: 78, y1: 295 } : null;
    const rx = () => (winBox ? winBox.x0 + rnd() * (winBox.x1 - winBox.x0) : rnd() * W);
    const ry = () => (winBox ? winBox.y0 + rnd() * (winBox.y1 - winBox.y0) : rnd() * H * 0.88);

    if (ctx.season === "winter") {
      if (ctx.mapId === "garden" && ctx.roomProps.gardenSnow === false) return null;
      for (let i = 0; i < 36; i++) {
        const cx = rx().toFixed(1);
        const cy = ry().toFixed(1);
        const r = (1.5 + rnd() * 2.4).toFixed(1);
        g.appendChild(hSvg("circle", {
          cx,
          cy,
          r,
          fill: isNight ? "#dbeafe" : "#ffffff",
          opacity: (0.45 + rnd() * 0.4).toFixed(2),
        }));
      }
      return g;
    }

    if (ctx.season === "spring") {
      const colors = ["#fbcfe8", "#f9a8d4", "#f472b6"];
      for (let i = 0; i < 24; i++) {
        const cx = rx().toFixed(1);
        const cy = ry().toFixed(1);
        const rot = Math.round(rnd() * 180);
        g.appendChild(hSvg("ellipse", {
          cx,
          cy,
          rx: (3.2 + rnd() * 2.4).toFixed(1),
          ry: (1.6 + rnd() * 1.2).toFixed(1),
          fill: colors[i % colors.length],
          opacity: (isNight ? 0.45 : 0.72).toFixed(2),
          transform: `rotate(${rot} ${cx} ${cy})`,
        }));
      }
      return g;
    }

    if (ctx.season === "autumn") {
      const colors = ["#fb923c", "#ea580c", "#f59e0b", "#d97706"];
      for (let i = 0; i < 24; i++) {
        const cx = rx().toFixed(1);
        const cy = ry().toFixed(1);
        const rot = Math.round(rnd() * 180);
        g.appendChild(hSvg("ellipse", {
          cx,
          cy,
          rx: (3.8 + rnd() * 2.5).toFixed(1),
          ry: (2.0 + rnd() * 1.4).toFixed(1),
          fill: colors[i % colors.length],
          opacity: (isNight ? 0.45 : 0.78).toFixed(2),
          transform: `rotate(${rot} ${cx} ${cy})`,
        }));
      }
      return g;
    }

    // Summer: glowing fireflies at night, warm sun motes by day
    for (let i = 0; i < 20; i++) {
      const cx = rx().toFixed(1);
      const cy = (winBox ? ry() : H * 0.28 + rnd() * H * 0.62).toFixed(1);
      g.appendChild(hSvg("circle", {
        cx,
        cy,
        r: (isNight ? 2.4 + rnd() * 2.2 : 1.6 + rnd() * 1.4).toFixed(1),
        fill: isNight ? "#fef08a" : "#fff7cc",
        opacity: (isNight ? 0.78 : 0.35).toFixed(2),
        filter: isNight ? "url(#fh-soft)" : undefined,
      }));
    }
    return g;
  },


  window_weather: (ctx, part) => {
    const r = Array.isArray(part.rect) ? part.rect.map(Number) : null;
    if (!r) return null;
    const [x, y, w, h] = r;
    const isNight = ctx.period === "night" || ctx.period === "deepNight";
    const rnd = seededRandom(ctx.season.charCodeAt(0) * 131 + Math.floor(ctx.nowMs / 30_000));
    const inner = hSvg("svg", {
      x: x.toFixed(1),
      y: y.toFixed(1),
      width: w.toFixed(1),
      height: h.toFixed(1),
      viewBox: `0 0 ${w} ${h}`,
      overflow: "hidden",
      className: `fh-window-weather is-${ctx.season}`,
      "pointer-events": "none",
    });

    if (ctx.season === "winter") {
      for (let i = 0; i < 24; i++) {
        inner.appendChild(hSvg("circle", {
          cx: (rnd() * w).toFixed(1),
          cy: (rnd() * h).toFixed(1),
          r: (1.5 + rnd() * 2.0).toFixed(1),
          fill: isNight ? "#dbeafe" : "#ffffff",
          opacity: (0.55 + rnd() * 0.35).toFixed(2),
        }));
      }
    } else if (ctx.season === "spring") {
      const cols = ["#fbcfe8", "#f9a8d4", "#f472b6"];
      for (let i = 0; i < 16; i++) {
        const px = (rnd() * w).toFixed(1);
        const py = (rnd() * h).toFixed(1);
        inner.appendChild(hSvg("ellipse", {
          cx: px,
          cy: py,
          rx: (3.0 + rnd() * 1.8).toFixed(1),
          ry: (1.5 + rnd() * 1.0).toFixed(1),
          fill: cols[i % cols.length],
          opacity: "0.78",
          transform: `rotate(${Math.round(rnd() * 180)} ${px} ${py})`,
        }));
      }
    } else if (ctx.season === "autumn") {
      const cols = ["#fb923c", "#ea580c", "#f59e0b"];
      for (let i = 0; i < 16; i++) {
        const px = (rnd() * w).toFixed(1);
        const py = (rnd() * h).toFixed(1);
        inner.appendChild(hSvg("ellipse", {
          cx: px,
          cy: py,
          rx: (3.4 + rnd() * 2.0).toFixed(1),
          ry: (1.8 + rnd() * 1.2).toFixed(1),
          fill: cols[i % cols.length],
          opacity: "0.82",
          transform: `rotate(${Math.round(rnd() * 180)} ${px} ${py})`,
        }));
      }
    } else {
      for (let i = 0; i < 14; i++) {
        inner.appendChild(hSvg("circle", {
          cx: (rnd() * w).toFixed(1),
          cy: (rnd() * h).toFixed(1),
          r: (isNight ? 2.2 + rnd() * 1.8 : 1.5 + rnd() * 1.2).toFixed(1),
          fill: isNight ? "#fef08a" : "#fff7cc",
          opacity: isNight ? "0.78" : "0.42",
        }));
      }
    }

    const attach = typeof part.sprite?.attach === "string" ? part.sprite.attach.toLowerCase() : "";
    if (attach === "wallright" || attach === "wallleft") {
      const projNow = ctx.geom.kx ? ctx.geom.ky / ctx.geom.kx : 0.375;
      const tan = attach === "wallleft" ? -projNow : projNow;
      const deg = (Math.atan(tan) * 180) / Math.PI;
      return hSvg("g", {
        transform: `translate(${x.toFixed(1)}, ${y.toFixed(1)}) skewY(${deg.toFixed(3)}) translate(${(-x).toFixed(1)}, ${(-y).toFixed(1)})`,
        "pointer-events": "none",
      }, inner);
    }
    return inner;
  },

  garden_night: (ctx, part) => {
    const hour = new Date(ctx.nowMs).getHours() + new Date(ctx.nowMs).getMinutes() / 60;
    const dark = Math.pow(1 - daylightOf(hour), 1.15);
    if (dark <= 0.04) return null;
    const W = ctx.geom.canvasW;
    const H = ctx.geom.canvasH;
    const rect = Array.isArray(part.anchorRect) ? part.anchorRect : null;
    const rawLamps = Array.isArray(part.lights) && part.lights.length ? part.lights : [[0.42, 0.42], [0.62, 0.42]];
    const lamps = rect
      ? rawLamps.map((l) => [rect[0] + l[0] * rect[2], rect[1] + l[1] * rect[3]])
      : rawLamps.map((l) => [l[0] * W, l[1] * H]);
    const g = hSvg("g", { className: "fh-garden-night", "pointer-events": "none" });
    g.appendChild(hSvg("rect", { x: 0, y: 0, width: W, height: H, fill: "#16132b", opacity: (dark * 0.42).toFixed(3), style: "mix-blend-mode:multiply" }));
    const glowG = hSvg("g", { opacity: (dark * 0.85).toFixed(3), style: "mix-blend-mode:screen" });
    for (const [lx, ly] of lamps) {
      glowG.appendChild(hSvg("circle", { cx: lx, cy: ly, r: Math.max(85, W * 0.08), fill: "url(#fh-room-light)" }));
    }
    g.appendChild(glowG);
    return g;
  },

  // === External Map 1: Lighthouse Square ===
  plaza_ground: (ctx) => {
    const { geom, period } = ctx;
    const W = geom.canvasW;
    const H = geom.canvasH;
    const isNight = period === "night" || period === "deepNight";
    const isDusk = period === "evening" || period === "dawn";
    const seaFill = isNight ? "#1b2844" : isDusk ? "#4c5a7e" : "#5e92ba";
    const seaHighlight = isNight ? "#9ab5df" : isDusk ? "#f2b889" : "#cde8fb";

    const a = project(geom, 0, 0);
    const b = project(geom, geom.cols, 0);
    const c = project(geom, geom.cols, geom.rows);
    const d = project(geom, 0, geom.rows);
    const center = project(geom, 7, 5);

    const g = hSvg("g", { className: "fh-plaza-ground" });
    // Distant sea strip across horizon (y=252..440)
    g.appendChild(hSvg("rect", { x: 0, y: 252, width: W, height: H - 252, fill: seaFill }));
    for (let i = 0; i < 6; i++) {
      g.appendChild(hSvg("line", {
        x1: 70 + i * 190, y1: 288 + (i % 2) * 26,
        x2: 145 + i * 190, y2: 288 + (i % 2) * 26,
        stroke: seaHighlight, "stroke-width": 2, "stroke-linecap": "round", opacity: 0.35,
      }));
    }
    // Lower stone embankment fill so canvas bottom is grounded
    g.appendChild(hSvg("polygon", {
      points: ptsAttr([[0, 560], d, c, b, [W, 650], [W, H], [0, H]]),
      fill: isNight ? "#2a2b3c" : "#6c645a",
    }));
    // Isometric cobblestone plaza diamond
    g.appendChild(hSvg("polygon", {
      points: ptsAttr([a, b, c, d]),
      fill: isNight ? "#8a857e" : "#ddd2be",
      stroke: "#9d8e77",
      "stroke-width": 3,
    }));
    // Stone balustrade along back edges (0..cols,0) and (0,0..rows)
    for (let fx = 0; fx <= geom.cols; fx += 1.4) {
      const p = project(geom, fx, 0);
      g.appendChild(hSvg("rect", { x: p[0] - 4, y: p[1] - 28, width: 8, height: 28, rx: 2, fill: "#b8aa95", stroke: "#7f7260", "stroke-width": 1 }));
    }
    for (let fy = 1.4; fy <= geom.rows; fy += 1.4) {
      const p = project(geom, 0, fy);
      g.appendChild(hSvg("rect", { x: p[0] - 4, y: p[1] - 28, width: 8, height: 28, rx: 2, fill: "#afa08a", stroke: "#7f7260", "stroke-width": 1 }));
    }
    g.appendChild(hSvg("polyline", { points: ptsAttr([raisePt(d, 28), raisePt(a, 28), raisePt(b, 28)]), fill: "none", stroke: "#cbbca5", "stroke-width": 6, "stroke-linecap": "round" }));

    // Plaza stone grid
    for (let fx = 2; fx < geom.cols; fx += 2) {
      const p0 = project(geom, fx, 0);
      const p1 = project(geom, fx, geom.rows);
      g.appendChild(hSvg("line", { x1: p0[0], y1: p0[1], x2: p1[0], y2: p1[1], stroke: "#a89882", "stroke-width": 1, opacity: 0.35 }));
    }
    for (let fy = 2; fy < geom.rows; fy += 2) {
      const p0 = project(geom, 0, fy);
      const p1 = project(geom, geom.cols, fy);
      g.appendChild(hSvg("line", { x1: p0[0], y1: p0[1], x2: p1[0], y2: p1[1], stroke: "#a89882", "stroke-width": 1, opacity: 0.35 }));
    }
    // Central compass medallion inlay
    g.appendChild(hSvg("ellipse", { cx: center[0], cy: center[1], rx: 108, ry: 42, fill: "#cbbba0", stroke: "#98866c", "stroke-width": 2 }));
    g.appendChild(hSvg("ellipse", { cx: center[0], cy: center[1], rx: 72, ry: 28, fill: "none", stroke: "#efe6d4", "stroke-width": 1.8, opacity: 0.8 }));
    return g;
  },

  lighthouse_tower: (ctx) => {
    const base = project(ctx.geom, 10.6, 2.4);
    const bx = base[0];
    const by = base[1];
    const g = hSvg("g", { className: "fh-lighthouse-tower" });
    g.appendChild(hSvg("ellipse", { cx: bx, cy: by + 4, rx: 58, ry: 22, fill: "url(#fh-shadow)" }));
    // Stone octagonal plinth
    g.appendChild(hSvg("polygon", { points: `${bx - 46},${by} ${bx + 46},${by} ${bx + 42},${by - 28} ${bx - 42},${by - 28}`, fill: "#b7aa98", stroke: "#716556", "stroke-width": 1.5 }));
    // Tapered tower body (cream + coral bands)
    g.appendChild(hSvg("polygon", { points: `${bx - 38},${by - 28} ${bx + 38},${by - 28} ${bx + 26},${by - 230} ${bx - 26},${by - 230}`, fill: "#f7efe1", stroke: "#8a7560", "stroke-width": 1.5 }));
    g.appendChild(hSvg("polygon", { points: `${bx - 34},${by - 78} ${bx + 34},${by - 78} ${bx + 31},${by - 122} ${bx - 31},${by - 122}`, fill: "#d96f55", opacity: 0.92 }));
    g.appendChild(hSvg("polygon", { points: `${bx - 29},${by - 160} ${bx + 29},${by - 160} ${bx + 27},${by - 196} ${bx - 27},${by - 196}`, fill: "#d96f55", opacity: 0.92 }));
    // Subtle right shading
    g.appendChild(hSvg("polygon", { points: `${bx + 6},${by - 28} ${bx + 38},${by - 28} ${bx + 26},${by - 230} ${bx + 4},${by - 230}`, fill: "#38261a", opacity: 0.1 }));
    // Cozy warm doorway & porthole
    g.appendChild(hSvg("path", { d: `M ${bx - 10} ${by - 28} L ${bx - 10} ${by - 56} A 10 10 0 0 1 ${bx + 10} ${by - 56} L ${bx + 10} ${by - 28} Z`, fill: "#6e4e35", stroke: "#4c3522", "stroke-width": 1.5 }));
    g.appendChild(hSvg("circle", { cx: bx, cy: by - 142, r: 7, fill: "#ffe29a", stroke: "#6e4e35", "stroke-width": 2 }));
    // Gallery balcony
    g.appendChild(hSvg("rect", { x: bx - 34, y: by - 238, width: 68, height: 10, rx: 3, fill: "#5a4d42" }));
    // Glass lantern room
    g.appendChild(hSvg("rect", { x: bx - 22, y: by - 276, width: 44, height: 38, rx: 3, fill: "#fff2be", stroke: "#4e433a", "stroke-width": 2 }));
    g.appendChild(hSvg("line", { x1: bx - 8, y1: by - 276, x2: bx - 8, y2: by - 238, stroke: "#4e433a", "stroke-width": 1.5 }));
    g.appendChild(hSvg("line", { x1: bx + 8, y1: by - 276, x2: bx + 8, y2: by - 238, stroke: "#4e433a", "stroke-width": 1.5 }));
    // Roof dome & spire
    g.appendChild(hSvg("path", { d: `M ${bx - 28} ${by - 276} Q ${bx} ${by - 310} ${bx + 28} ${by - 276} Z`, fill: "#b9533e", stroke: "#5c342b", "stroke-width": 1.5 }));
    g.appendChild(hSvg("line", { x1: bx, y1: by - 294, x2: bx, y2: by - 314, stroke: "#5c342b", "stroke-width": 2.5, "stroke-linecap": "round" }));
    return g;
  },

  lighthouse_beam: (ctx) => {
    const lx = 1096;
    const ly = 112;
    const isNight = ctx.period === "night" || ctx.period === "deepNight" || ctx.period === "evening" || ctx.period === "dawn";
    const alpha = isNight ? 0.65 : 0.14;
    const g = hSvg("g", { className: "fh-lighthouse-beam", "pointer-events": "none", opacity: alpha.toFixed(2) });
    g.appendChild(hSvg("circle", { cx: lx, cy: ly, r: 58, fill: "url(#fh-lighthouse-beam)" }));
    g.appendChild(hSvg("polygon", { points: `${lx},${ly} ${lx - 320},${ly - 72} ${lx - 295},${ly + 65}`, fill: "url(#fh-lighthouse-beam)", filter: "url(#fh-soft)" }));
    g.appendChild(hSvg("polygon", { points: `${lx},${ly} ${lx + 190},${ly - 42} ${lx + 175},${ly + 35}`, fill: "url(#fh-lighthouse-beam)", opacity: 0.6, filter: "url(#fh-soft)" }));
    return g;
  },

  lighthouse_vane: (ctx) => {
    const p = project(ctx.geom, 3.4, 3.2);
    const vx = p[0];
    const vy = p[1];
    const g = hSvg("g", { className: "fh-lighthouse-vane" });
    g.appendChild(hSvg("ellipse", { cx: vx, cy: vy + 2, rx: 26, ry: 11, fill: "url(#fh-shadow)" }));
    g.appendChild(isoBox(ctx.geom, 3.1, 2.9, 3.7, 3.5, 22, { top: "#cfc3b0", right: "#b0a38e", left: "#938672" }));
    g.appendChild(hSvg("rect", { x: vx - 2.5, y: vy - 102, width: 5, height: 82, fill: "#4b4e58" }));
    g.appendChild(hSvg("line", { x1: vx - 22, y1: vy - 78, x2: vx + 22, y2: vy - 78, stroke: "#69717d", "stroke-width": 2 }));
    g.appendChild(hSvg("line", { x1: vx - 12, y1: vy - 84, x2: vx + 12, y2: vy - 72, stroke: "#69717d", "stroke-width": 2 }));
    // Luminescent cyan-gold pointer arrow
    g.appendChild(hSvg("polygon", { points: `${vx - 26},${vy - 102} ${vx + 20},${vy - 102} ${vx + 28},${vy - 107} ${vx + 20},${vy - 97}`, fill: "#7ef0e4", stroke: "#3b7673", "stroke-width": 1.2 }));
    g.appendChild(hSvg("circle", { cx: vx, cy: vy - 102, r: 4.5, fill: "#ffe29a", stroke: "#4b4e58", "stroke-width": 1.2 }));
    return g;
  },

  square_bench: (ctx) => {
    const { geom } = ctx;
    const p = project(geom, 8.6, 5.4);
    const g = hSvg("g", { className: "fh-square-bench" });
    g.appendChild(hSvg("ellipse", { cx: p[0], cy: p[1] + 5, rx: 52, ry: 20, fill: "url(#fh-shadow)" }));
    // Seat planks
    g.appendChild(isoBox(geom, 7.8, 5.1, 9.4, 5.7, 22, { top: "#c99562", right: "#a27246", left: "#835a34" }));
    // Backrest
    g.appendChild(isoBox(geom, 7.8, 4.95, 9.4, 5.12, 46, { top: "#b88250", right: "#94653a", left: "#754d2b" }));
    // Cast-iron legs
    for (const fx of [7.9, 9.25]) {
      const lp = project(geom, fx, 5.7);
      g.appendChild(hSvg("rect", { x: lp[0] - 2.5, y: lp[1] - 24, width: 5, height: 24, rx: 1, fill: "#383b42" }));
    }
    return g;
  },

  square_lamp: (ctx) => {
    const p = project(ctx.geom, 5.5, 2.0);
    const x = p[0];
    const y = p[1];
    const lit = Boolean(ctx.roomProps.squareLamp);
    const g = hSvg("g", { className: "fh-square-lamp" });
    g.appendChild(hSvg("ellipse", { cx: x, cy: y + 2, rx: 16, ry: 7, fill: "url(#fh-shadow)" }));
    g.appendChild(hSvg("rect", { x: x - 6, y: y - 16, width: 12, height: 16, rx: 2, fill: "#3f434a" }));
    g.appendChild(hSvg("rect", { x: x - 2.5, y: y - 134, width: 5, height: 120, fill: "#464a52" }));
    g.appendChild(hSvg("polygon", {
      points: `${x - 12},${y - 134} ${x + 12},${y - 134} ${x + 15},${y - 156} ${x - 15},${y - 156}`,
      fill: lit ? "#fff1ba" : "#c5ced8",
      stroke: "#3b3e45",
      "stroke-width": 1.6,
    }));
    g.appendChild(hSvg("polygon", { points: `${x - 17},${y - 156} ${x + 17},${y - 156} ${x},${y - 168}`, fill: "#363940" }));
    return g;
  },

  square_lamp_glow: (ctx) => {
    if (!ctx.roomProps.squareLamp) return null;
    return hSvg(
      "g",
      { className: "fh-light-source", "pointer-events": "none" },
      hSvg("circle", { cx: 500, cy: 268, r: 105, fill: "url(#fh-lamp-glow)", opacity: 0.78 }),
      hSvg("ellipse", { cx: 500, cy: 485, rx: 145, ry: 52, fill: "url(#fh-lamp-glow)", opacity: 0.42 }),
    );
  },

  // === External Map 2: Corner Bookshop ===
  new_books_shelf: (ctx) => {
    const { geom } = ctx;
    const p = project(geom, 6.2, 6.6);
    const g = hSvg("g", { className: "fh-new-books" });
    g.appendChild(hSvg("ellipse", { cx: p[0], cy: p[1] + 4, rx: 72, ry: 28, fill: "url(#fh-shadow)" }));
    // Oak display table + raised riser
    g.appendChild(isoBox(geom, 5.1, 5.8, 7.3, 7.4, 42, { top: "#d6ab7c", right: "#b38457", left: "#91673f" }));
    g.appendChild(isoBox(geom, 5.4, 6.0, 7.0, 6.9, 54, { top: "#dfba8d", right: "#bc8f61", left: "#9c7047" }));
    // Book stacks on display
    const bookColors = ["#d97f6e", "#769ec4", "#84b28a", "#e4c279", "#b58bb8"];
    for (let i = 0; i < 5; i++) {
      const fx0 = 5.55 + (i % 3) * 0.45;
      const fy0 = 6.15 + Math.floor(i / 3) * 0.45;
      g.appendChild(isoBox(geom, fx0, fy0, fx0 + 0.34, fy0 + 0.28, 66 + (i % 2) * 5, {
        top: bookColors[i],
        right: "#6e5a49",
        left: "#f6efe2",
      }));
    }
    // Tiny tabletop "NEW" sign
    const signPt = raisePt(project(geom, 6.7, 7.1), 44);
    g.appendChild(hSvg("rect", { x: signPt[0] - 14, y: signPt[1] - 18, width: 28, height: 18, rx: 2, fill: "#fbf4e6", stroke: "#8a6748", "stroke-width": 1.2 }));
    const txt = hSvg("text", { x: signPt[0], y: signPt[1] - 6, "text-anchor": "middle", "font-size": 8, "font-weight": "700", fill: "#6d4c33" });
    txt.textContent = "NEW";
    g.appendChild(txt);
    return g;
  },

  bookstore_board: (ctx) => {
    const p = project(ctx.geom, 7.8, 2.2);
    const x = p[0];
    const y = p[1];
    const g = hSvg("g", { className: "fh-bookstore-board" });
    // Standing wooden chalk board along right wall
    g.appendChild(hSvg("ellipse", { cx: x, cy: y + 4, rx: 32, ry: 12, fill: "url(#fh-shadow)" }));
    g.appendChild(hSvg("line", { x1: x - 22, y1: y - 10, x2: x - 26, y2: y + 4, stroke: "#6d4c33", "stroke-width": 4, "stroke-linecap": "round" }));
    g.appendChild(hSvg("line", { x1: x + 22, y1: y - 10, x2: x + 26, y2: y + 4, stroke: "#6d4c33", "stroke-width": 4, "stroke-linecap": "round" }));
    g.appendChild(hSvg("polygon", {
      points: `${x - 34},${y - 96} ${x + 34},${y - 72} ${x + 34},${y - 4} ${x - 34},${y - 28}`,
      fill: "#2f4139",
      stroke: "#8f6542",
      "stroke-width": 5,
    }));
    // Chalk lines & pinned sticky note
    g.appendChild(hSvg("line", { x1: x - 22, y1: y - 78, x2: x + 16, y2: y - 64, stroke: "#f3ebd7", "stroke-width": 2, opacity: 0.85 }));
    g.appendChild(hSvg("line", { x1: x - 22, y1: y - 64, x2: x + 8, y2: y - 53, stroke: "#f3ebd7", "stroke-width": 1.6, opacity: 0.7 }));
    g.appendChild(hSvg("polygon", { points: `${x + 6},${y - 48} ${x + 22},${y - 42} ${x + 22},${y - 24} ${x + 6},${y - 30}`, fill: "#fae29c", opacity: 0.92 }));
    return g;
  },

  bookshop_pendant: (ctx) => {
    const lit = Boolean(ctx.roomProps.bookshopLamp);
    const p = project(ctx.geom, 6.2, 6.4);
    const x = p[0];
    const y = 165;
    const g = hSvg("g", { className: "fh-bookshop-pendant" });
    g.appendChild(hSvg("line", { x1: x, y1: 0, x2: x, y2: y - 18, stroke: "#5d4430", "stroke-width": 2.5 }));
    g.appendChild(hSvg("polygon", {
      points: `${x - 28},${y + 10} ${x + 28},${y + 10} ${x + 14},${y - 16} ${x - 14},${y - 16}`,
      fill: lit ? "#f8cf86" : "#b89c78",
      stroke: "#6f5137",
      "stroke-width": 1.6,
    }));
    g.appendChild(hSvg("ellipse", { cx: x, cy: y + 10, rx: 28, ry: 7, fill: lit ? "#fff4c9" : "#9c8262", opacity: 0.9 }));
    return g;
  },

  bookshop_pendant_glow: (ctx) => {
    if (!ctx.roomProps.bookshopLamp) return null;
    return hSvg(
      "g",
      { className: "fh-light-source", "pointer-events": "none" },
      hSvg("circle", { cx: 499, cy: 118, r: 130, fill: "url(#fh-lamp-glow)", opacity: 0.64 }),
      hSvg("ellipse", { cx: 499, cy: 375, rx: 220, ry: 85, fill: "url(#fh-lamp-glow)", opacity: 0.36 }),
    );
  },
};

function partVisible(part: FurniturePartDef, ctx: RenderContext): boolean {
  const when = part.visibleWhen;
  if (!when || typeof when !== "object") return true;
  if (Array.isArray(when.any)) {
    return when.any.some((one) => one && typeof one === "object" && partVisible({ ...part, visibleWhen: one as Record<string, unknown> }, ctx));
  }
  const matchEvt = (id: string, list: unknown[]) => list.some((item) => item === id || String(id).startsWith(`${item}_`));
  if (Array.isArray(when.characterEvent) && !matchEvt(ctx.behaviorId, when.characterEvent)) return false;
  if (Array.isArray(when.characterEventNot) && matchEvt(ctx.behaviorId, when.characterEventNot)) return false;
  if (Array.isArray(when.room) && !when.room.includes(ctx.mapId)) return false;
  if (Array.isArray(when.period) && !when.period.includes(ctx.period)) return false;
  if (Array.isArray(when.season) && !when.season.includes(ctx.season)) return false;
  if (Array.isArray(when.swing) && !when.swing.includes(ctx.swingPhase)) return false;
  if (when.state && typeof when.state === "object") {
    for (const [k, v] of Object.entries(when.state as Record<string, unknown>)) {
      if (Boolean(ctx.roomProps[k]) !== Boolean(v)) return false;
    }
  }
  return true;
}

function spriteTransform(geom: GeomState, sprite: SpriteDef, pivotX?: number) {
  const rect = Array.isArray(sprite.rect) ? sprite.rect.map(Number) as [number, number, number, number] : [0, 0, 100, 100] as [number, number, number, number];
  const [x, y, w, h] = rect;
  const attach = typeof sprite.attach === "string" ? sprite.attach.toLowerCase() : "";
  const manualSkew = sprite.skew !== undefined && sprite.skew !== null ? Number(sprite.skew) : NaN;
  const projNow = geom.kx ? geom.ky / geom.kx : 0.375;
  const attachSkew = /left|y$/.test(attach) ? -projNow : projNow;
  const skew = Number.isFinite(manualSkew) ? manualSkew : (attach ? attachSkew : 0);
  const rotate = Number(sprite.rotate) || 0;
  const px = x + w / 2;
  const py = y + (sprite.pivot === "center" ? h / 2 : h);
  const skewDeg = (Math.atan(skew) * 180) / Math.PI;
  const anchorX = sprite.flipX === true ? x + w : x;
  const compensate = Number.isFinite(pivotX) ? skew * (anchorX - Number(pivotX)) : 0;
  const base = sprite.flipX === true
    ? `translate(${x + w}, ${y + compensate}) scale(-1, 1) skewY(${skewDeg.toFixed(3)})`
    : `translate(${x}, ${y + compensate}) skewY(${skewDeg.toFixed(3)})`;
  const transform = rotate === 0
    ? base
    : `translate(${px.toFixed(2)} ${py.toFixed(2)}) rotate(${rotate}) translate(${(-px).toFixed(2)} ${(-py).toFixed(2)}) ${base}`;
  return { rect, transform };
}

function renderSpriteFallback(src: string, w: number, h: number, label: string, ctx: RenderContext): SVGElement {
  const g = hSvg("g", { className: "fh-sprite-fallback" });
  if (src.startsWith("win-sky")) {
    g.appendChild(hSvg("rect", { x: 0, y: 0, width: w, height: h, fill: `url(#fh-sky-${ctx.period})` }));
    if (ctx.period === "night" || ctx.period === "deepNight") {
      g.appendChild(hSvg("circle", { cx: w * 0.72, cy: h * 0.28, r: 10, fill: "#f2f7ff", opacity: 0.9 }));
    } else {
      g.appendChild(hSvg("ellipse", { cx: w * 0.4, cy: h * 0.35, rx: 22, ry: 9, fill: "#ffffff", opacity: 0.55 }));
    }
    return g;
  }
  if (src === "win-frame.png") {
    g.appendChild(hSvg("rect", { x: 0, y: 0, width: w, height: h, fill: "none", stroke: "#6f4e34", "stroke-width": 7 }));
    g.appendChild(hSvg("line", { x1: w / 2, y1: 0, x2: w / 2, y2: h, stroke: "#6f4e34", "stroke-width": 4 }));
    g.appendChild(hSvg("line", { x1: 0, y1: h * 0.5, x2: w, y2: h * 0.5, stroke: "#6f4e34", "stroke-width": 4 }));
    return g;
  }
  g.appendChild(hSvg("rect", { x: 0, y: 0, width: w, height: h, rx: 8, fill: "rgba(180,160,130,0.22)", stroke: "rgba(120,95,70,0.45)", "stroke-width": 1.5, "stroke-dasharray": "6 4" }));
  const t = hSvg("text", { x: w / 2, y: h / 2, "text-anchor": "middle", "dominant-baseline": "middle", "font-size": 11, fill: "#6f5945" });
  t.textContent = label;
  g.appendChild(t);
  return g;
}

function renderSpritePart(geom: GeomState, sprite: SpriteDef, label: string, ctx: RenderContext, pivotX?: number): SVGElement {
  const src = sprite.src || "";
  const rect = Array.isArray(sprite.rect) ? sprite.rect.map(Number) : [0, 0, 100, 100];
  const w = Math.min(4000, Math.max(1, rect[2] || 100));
  const h = Math.min(4000, Math.max(1, rect[3] || 100));
  const { transform } = spriteTransform(geom, sprite, pivotX);
  const g = hSvg("g", { className: "fh-sprite-part", transform });
  if (!src) {
    g.appendChild(renderSpriteFallback("", w, h, label, ctx));
    return g;
  }
  const st = probeAssetImage(src);
  if (st === "error") {
    g.appendChild(renderSpriteFallback(src, w, h, label, ctx));
    return g;
  }
  const count = sprite.repeat ? clampNumber(sprite.repeat.count, 1, 40, 1) : 1;
  const dx = sprite.repeat ? Number(sprite.repeat.dx) || 0 : 0;
  const dy = sprite.repeat ? Number(sprite.repeat.dy) || 0 : 0;
  const url = assetUrl(src);
  for (let i = 0; i < count; i++) {
    g.appendChild(hSvg("image", {
      href: url,
      x: i * dx,
      y: i * dy,
      width: w,
      height: h,
      preserveAspectRatio: "none",
    }));
  }
  return g;
}

function anchorPointOnPart(
  geom: GeomState,
  part: FurniturePartDef,
  pivotX: number | undefined,
  fx: number,
  fy: number,
): [number, number] {
  const sprite = part.sprite || {};
  const [x, y, w, h] = Array.isArray(sprite.rect) ? sprite.rect.map(Number) : [0, 0, 100, 100];
  const projNow = geom.kx ? geom.ky / geom.kx : 0.375;
  const attach = typeof sprite.attach === "string" ? sprite.attach.toLowerCase() : "";
  const manualSkew = sprite.skew !== undefined && sprite.skew !== null ? Number(sprite.skew) : NaN;
  const tan = Number.isFinite(manualSkew) ? manualSkew : (attach ? (/left|y$/.test(attach) ? -projNow : projNow) : 0);
  const flip = sprite.flipX === true;
  const rotate = Number(sprite.rotate) || 0;
  const lx = w * fx;
  const ly = h * fy;
  const anchorX = flip ? x + w : x;
  const compensate = Number.isFinite(pivotX) ? tan * (anchorX - Number(pivotX)) : 0;
  let sx = flip ? x + w - lx : x + lx;
  let sy = y + compensate + ly + tan * lx;
  if (rotate !== 0) {
    const px = x + w / 2;
    const py = y + (sprite.pivot === "center" ? h / 2 : h);
    const rad = (rotate * Math.PI) / 180;
    const dx = sx - px;
    const dy = sy - py;
    sx = px + dx * Math.cos(rad) - dy * Math.sin(rad);
    sy = py + dx * Math.sin(rad) + dy * Math.cos(rad);
  }
  if (part.offset) {
    sx += ((Number(part.offset.fx) || 0) - (Number(part.offset.fy) || 0)) * geom.kx;
    sy += ((Number(part.offset.fx) || 0) + (Number(part.offset.fy) || 0)) * geom.ky;
  }
  return [sx, sy];
}

interface ResolvedAnchor {
  x: number;
  y: number;
  z: number;
  animation: string | null;
}

function resolveCharacterAnchor(
  geom: GeomState,
  furniture: FurnitureDef[],
  behaviorId: string,
  mapId: WorldMapId,
  lastInteractedFurnitureId?: string,
): ResolvedAnchor | null {
  const b = behaviorId.toLowerCase();
  const findDef = (id: string) => furniture.find((f) => f.id === id);

  let ref: string | null = null;
  if (b.startsWith("sleep") || b.startsWith("nap")) {
    if (mapId === "bedroom" && findDef("bed")) ref = "bed:sleep";
    else if (mapId === "living" && findDef("sofa")) ref = "sofa:lie";
  } else if (b.startsWith("work")) {
    if (mapId === "bedroom" && findDef("desk")) ref = "desk:sit";
  } else if (b.startsWith("doze")) {
    if (mapId === "bedroom" && findDef("desk")) ref = "desk:doze";
  } else if (b === "stargaze") {
    if (mapId === "bedroom" && findDef("telescope")) ref = "telescope:use";
    else if (mapId === "lighthouse-square" && findDef("lighthouse_vane")) ref = "lighthouse_vane:use";
    else if (mapId === "living" && findDef("wall_mural")) ref = "wall_mural:admire";
  } else if (b === "stretch") {
    if (mapId === "living" && findDef("living_plant")) ref = "living_plant:water";
  } else if (b === "cook") {
    if (mapId === "living" && findDef("kitchen_counter")) ref = "kitchen_counter:cook";
  } else if (b === "play") {
    if (mapId === "living" && findDef("whale_toy")) ref = "whale_toy:play";
    else if (mapId === "bedroom" && findDef("whale_toy")) ref = "whale_toy:play";
  } else if (b === "read") {
    if (mapId === "bookshop") {
      if (lastInteractedFurnitureId === "bookshop_board" && findDef("bookshop_board")) {
        ref = "bookshop_board:read_board";
      } else if (findDef("bookshop_display_table")) {
        ref = "bookshop_display_table:browse";
      }
    } else if (mapId === "bedroom" && findDef("bed")) {
      ref = "bed:read";
    }
  } else if (b === "sit" || b === "watch_tv" || b.startsWith("lounge")) {
    if (mapId === "living" && findDef("sofa")) ref = "sofa:sit";
    else if (mapId === "garden" && findDef("garden_tea")) ref = "garden_tea:sit";
    else if (mapId === "lighthouse-square" && findDef("square_bench")) ref = "square_bench:sit";
  } else if (b === "tea" || b === "snack_tea") {
    if (mapId === "garden" && findDef("garden_tea")) ref = "garden_tea:sit";
  } else if (b === "swing" || b === "swing_sleep") {
    if (mapId === "garden" && findDef("garden_swing")) ref = "garden_swing:swing";
  } else if (b === "meal" || b === "eat" || b === "eat_main") {
    if (mapId === "living" && findDef("dining_table")) ref = "dining_table:eat";
  } else if (b === "snack") {
    if (mapId === "living" && findDef("dining_table")) ref = "dining_table:snack";
  } else if (b === "idle" && lastInteractedFurnitureId === "bookshelf" && mapId === "living" && findDef("bookshelf")) {
    ref = "bookshelf:tidy";
  }

  if (!ref) return null;
  const [fid, aid] = ref.split(":");
  const def = findDef(fid);
  if (!def) return null;
  const list = Array.isArray(def.animations) ? def.animations : (Array.isArray(def.interactionAnchors) ? def.interactionAnchors : []);
  if (!list.length) return null;
  const anchor = list.find((a) => (a.id || "default") === aid) || list[0];
  const rectParts = (def.parts || []).filter((p) => p?.sprite && Array.isArray(p.sprite.rect));
  const part = (anchor.part ? rectParts.find((p) => p.id === anchor.part) : null) || rectParts[0];
  if (!part) return null;

  let surfacePivot: number | undefined;
  if (def.surface) {
    const xs = rectParts.map((p) => Number(p.sprite!.rect![0])).filter(Number.isFinite);
    if (xs.length) surfacePivot = Math.min(...xs);
  }
  const spriteForAnchor = def.surface?.attach && !part.sprite?.attach
    ? { ...part.sprite!, attach: def.surface.attach }
    : part.sprite!;
  const [ax, ay] = anchorPointOnPart(
    geom,
    { ...part, sprite: spriteForAnchor },
    surfacePivot,
    clampNumber(anchor.position?.x, -1, 2, 0.5),
    clampNumber(anchor.position?.y, -1, 2, 0.92),
  );
  const piv = Array.isArray(anchor.pivot) ? anchor.pivot : [0, 0];
  const baseZ = Number(part.z) || 0;
  const layer = anchor.renderLayer;
  const z = typeof layer === "number"
    ? layer
    : layer === "behind" || layer === "behind_furniture"
      ? baseZ - 1
      : layer === "on_furniture" || layer === "on"
        ? baseZ + 1
        : 100;
  return {
    x: ax + (Number(piv[0]) || 0),
    y: ay + (Number(piv[1]) || 0),
    z,
    animation: anchor.animation || anchor.pose || null,
  };
}

function resolveSpotForBehavior(geom: GeomState, behaviorId: string, mapId: WorldMapId): [number, number] {
  const b = behaviorId.toLowerCase();
  const s = geom.spots;
  if (b.includes("stargaze") || b.includes("vane")) return s.vane ? project(geom, s.vane.fx, s.vane.fy) : s.window ? project(geom, s.window.fx, s.window.fy) : project(geom, geom.cols / 2, geom.rows / 2);
  if (b.includes("stretch") || b.includes("plant")) return s.plant ? project(geom, s.plant.fx, s.plant.fy) : project(geom, geom.cols / 2, geom.rows / 2);
  if (b.includes("bench")) return s.bench ? project(geom, s.bench.fx, s.bench.fy) : project(geom, geom.cols / 2, geom.rows / 2);
  if (b.includes("board")) return s.board ? project(geom, s.board.fx, s.board.fy) : project(geom, geom.cols / 2, geom.rows / 2);
  if (b.includes("work") || b.includes("journal")) return s.desk ? project(geom, s.desk.fx, s.desk.fy) : s.table ? project(geom, s.table.fx, s.table.fy) : project(geom, geom.cols / 2, geom.rows / 2);
  if (b.includes("read")) return s.shelf ? project(geom, s.shelf.fx, s.shelf.fy) : s.table ? project(geom, s.table.fx, s.table.fy) : s.desk ? project(geom, s.desk.fx, s.desk.fy) : project(geom, geom.cols / 2, geom.rows / 2);
  if (b.includes("cook") || b.includes("tea")) return s.kitchen && mapId === "living" ? project(geom, s.kitchen.fx, s.kitchen.fy) : project(geom, geom.cols / 2, geom.rows / 2);
  if (b.includes("window")) return s.window ? project(geom, s.window.fx, s.window.fy) : project(geom, geom.cols / 2, geom.rows / 2);
  const c = s.center || { fx: geom.cols / 2, fy: geom.rows / 2 };
  return project(geom, c.fx, c.fy);
}

function renderFallbackAtoriSvg(height: number, animId: string, period: PeriodId): SVGGElement {
  const w = height * 0.78;
  const scale = height / 180;
  const g = hSvg("g", { transform: `scale(${scale.toFixed(3)})`, className: "fh-atori-vector" });
  const isSleep = animId.includes("sleep") || animId.includes("inbed") || animId.includes("doze");
  const isRead = animId.includes("read");
  const isWork = animId.includes("work");
  const isSit = animId.includes("sit") || animId.includes("lounge") || animId.includes("eat");
  const isPlay = animId.includes("play") || animId.includes("hug");
  const isStargaze = animId.includes("stargaze");

  const bodyShiftY = isSleep ? 28 : isSit ? 16 : 0;
  const hairCol = "#3d4663";
  const hairHighlight = "#59658c";
  const dressCol = "#f3eee4";
  const coatCol = "#6f8fb8";
  const skinCol = "#fde6d8";
  const ribbonCol = "#e47d78";

  // Ground shadow
  g.appendChild(hSvg("ellipse", { cx: 0, cy: 0, rx: w * 0.36, ry: 12, fill: "url(#fh-shadow)" }));

  const fig = hSvg("g", { transform: `translate(0, ${bodyShiftY})` });
  if (!isSleep) {
    // Legs
    const legH = isSit ? 18 : 30;
    fig.appendChild(hSvg("rect", { x: -13, y: -legH - 4, width: 9, height: legH, rx: 4, fill: skinCol }));
    fig.appendChild(hSvg("rect", { x: 4, y: -legH - 4, width: 9, height: legH, rx: 4, fill: skinCol }));
    fig.appendChild(hSvg("ellipse", { cx: -8.5, cy: -5, rx: 7, ry: 4.5, fill: "#4a3f46" }));
    fig.appendChild(hSvg("ellipse", { cx: 8.5, cy: -5, rx: 7, ry: 4.5, fill: "#4a3f46" }));
  }

  // Torso / Cozy dress + cardigan
  const torsoY = isSleep ? -66 : -88;
  fig.appendChild(hSvg("path", { d: `M -22 ${torsoY + 52} L -16 ${torsoY} L 16 ${torsoY} L 22 ${torsoY + 52} Q 0 ${torsoY + 58} -22 ${torsoY + 52} Z`, fill: dressCol, stroke: "#4c434a", "stroke-width": 2 }));
  fig.appendChild(hSvg("path", { d: `M -17 ${torsoY} L -24 ${torsoY + 38} L -9 ${torsoY + 40} L -7 ${torsoY + 4} Z`, fill: coatCol, stroke: "#3b4c66", "stroke-width": 1.6 }));
  fig.appendChild(hSvg("path", { d: `M 17 ${torsoY} L 24 ${torsoY + 38} L 9 ${torsoY + 40} L 7 ${torsoY + 4} Z`, fill: coatCol, stroke: "#3b4c66", "stroke-width": 1.6 }));
  // Neck ribbon
  fig.appendChild(hSvg("polygon", { points: `-7,${torsoY + 4} 7,${torsoY + 4} 0,${torsoY + 13}`, fill: ribbonCol }));

  // Head + Hair
  const headY = torsoY - 26;
  fig.appendChild(hSvg("ellipse", { cx: 0, cy: headY, rx: 28, ry: 26, fill: hairCol }));
  fig.appendChild(hSvg("ellipse", { cx: 0, cy: headY + 4, rx: 22, ry: 21, fill: skinCol }));
  // Bangs & side locks
  fig.appendChild(hSvg("path", { d: `M -26 ${headY - 4} Q -18 ${headY - 26} 0 ${headY - 24} Q 18 ${headY - 26} 26 ${headY - 4} Q 12 ${headY - 12} 0 ${headY - 7} Q -12 ${headY - 12} -26 ${headY - 4} Z`, fill: hairCol }));
  fig.appendChild(hSvg("path", { d: `M -14 ${headY - 17} Q 0 ${headY - 22} 14 ${headY - 17}`, fill: "none", stroke: hairHighlight, "stroke-width": 3, "stroke-linecap": "round" }));
  fig.appendChild(hSvg("rect", { x: -27, y: headY - 4, width: 7, height: 28, rx: 3.5, fill: hairCol }));
  fig.appendChild(hSvg("rect", { x: 20, y: headY - 4, width: 7, height: 28, rx: 3.5, fill: hairCol }));
  // Hair ribbon
  fig.appendChild(hSvg("circle", { cx: 18, cy: headY - 18, r: 5.5, fill: ribbonCol }));

  // Eyes & Blush
  if (isSleep) {
    fig.appendChild(hSvg("path", { d: `M -13 ${headY + 5} Q -9 ${headY + 8} -5 ${headY + 5}`, fill: "none", stroke: "#4a3b38", "stroke-width": 2, "stroke-linecap": "round" }));
    fig.appendChild(hSvg("path", { d: `M 5 ${headY + 5} Q 9 ${headY + 8} 13 ${headY + 5}`, fill: "none", stroke: "#4a3b38", "stroke-width": 2, "stroke-linecap": "round" }));
  } else {
    const eyeY = isStargaze ? headY + 1 : headY + 5;
    fig.appendChild(hSvg("ellipse", { cx: -9, cy: eyeY, rx: 3.2, ry: 4.2, fill: "#2e3548" }));
    fig.appendChild(hSvg("ellipse", { cx: 9, cy: eyeY, rx: 3.2, ry: 4.2, fill: "#2e3548" }));
    fig.appendChild(hSvg("circle", { cx: -10, cy: eyeY - 1.4, r: 1.3, fill: "#ffffff" }));
    fig.appendChild(hSvg("circle", { cx: 8, cy: eyeY - 1.4, r: 1.3, fill: "#ffffff" }));
  }
  fig.appendChild(hSvg("ellipse", { cx: -14, cy: headY + 10, rx: 4.2, ry: 2.2, fill: "#f49894", opacity: 0.6 }));
  fig.appendChild(hSvg("ellipse", { cx: 14, cy: headY + 10, rx: 4.2, ry: 2.2, fill: "#f49894", opacity: 0.6 }));

  // Activity props
  if (isRead) {
    fig.appendChild(hSvg("polygon", { points: `-16,${torsoY + 18} 0,${torsoY + 23} 16,${torsoY + 18} 16,${torsoY + 34} 0,${torsoY + 39} -16,${torsoY + 34}`, fill: "#fbf4e6", stroke: "#8a6748", "stroke-width": 1.6 }));
    fig.appendChild(hSvg("line", { x1: 0, y1: torsoY + 23, x2: 0, y2: torsoY + 39, stroke: "#8a6748", "stroke-width": 1.4 }));
  } else if (isWork) {
    fig.appendChild(hSvg("polygon", { points: `-15,${torsoY + 15} 15,${torsoY + 15} 12,${torsoY + 32} -12,${torsoY + 32}`, fill: "#8fb7d8", stroke: "#485266", "stroke-width": 1.6 }));
  } else if (isPlay) {
    fig.appendChild(hSvg("ellipse", { cx: 18, cy: torsoY + 22, rx: 12, ry: 8, fill: "#7db8df", stroke: "#446a88", "stroke-width": 1.4 }));
  } else if (isSleep) {
    const z1 = hSvg("text", { x: 22, y: headY - 22, "font-size": 14, "font-weight": "700", fill: period === "night" || period === "deepNight" ? "#d9e6ff" : "#7e7094", className: "fh-zzz" });
    z1.textContent = "Zzz";
    fig.appendChild(z1);
  }
  g.appendChild(fig);
  return g;
}

export interface WorldStageCallbacks {
  onMoveTo: (targetLocationId: string) => Promise<void>;
  onInteractObject: (objectId: string) => Promise<boolean>;
  onTriggerTransition?: (actionId: string) => Promise<boolean>;
  onNotify?: (msg: string) => void;
}

const POSTURE_LABELS: Record<string, string> = {
  idle: "发呆休息中",
  standing: "在屋里散步",
  reading: "认真阅读中",
  read: "认真阅读中",
  sleeping: "安稳小睡中",
  sleep: "安稳小睡中",
  resting: "喝茶小憩中",
  organizing: "整理角落中",
  working: "专心记录中",
  work: "专心记录中",
  walking: "漫步观察中",
  walk: "漫步观察中",
  tea: "品茶小憩中",
  playing: "开心玩耍中",
  play: "开心玩耍中",
  stargaze: "仰望星空中",
  swing: "在吊椅上轻晃",
  sit: "坐着歇一会儿",
  watch_tv: "看着电视节目",
  cook: "准备热茶点心",
  meal: "享用暖餐中",
  snack: "品尝小点心",
  stretch: "舒展伸个懒腰",
};

function mapActionToAnimationId(behaviorId: string, anchorAnim: string | null): string {
  const b0 = behaviorId.toLowerCase();
  if (b0.includes("tea") || b0.includes("brew_tea")) return "sit_tea";
  if (b0.includes("swing")) return "swing";
  if (anchorAnim) return anchorAnim;
  const b = behaviorId.toLowerCase();
  if (b.startsWith("custom:")) return b.slice("custom:".length);
  if (b.includes("sleep") || b.includes("nap")) return "sleep";
  if (b.includes("doze")) return "doze45";
  if (b.includes("lounge")) return "lounge45";
  if (b.includes("read") || b.includes("book")) return "read";
  if (b.includes("work") || b.includes("journal")) return "work45";
  if (b.includes("play") || b.includes("piano") || b.includes("whale")) return "play";
  if (b.includes("stargaze") || b.includes("vane")) return "stargaze";
  if (b.includes("swing")) return "swing";
  if (b.includes("cook")) return "cook";
  if (b.includes("tea") || b.includes("brew_tea")) return "sit_tea";
  if (b.includes("snack")) return "eat_snack";
  if (b.includes("meal") || b.includes("eat")) return "eat_main";
  if (b.includes("walk") || b.includes("stroll")) return "walk";
  if (b.includes("sit") || b.includes("bench") || b.includes("watch_tv") || b === "resting") return "sit";
  if (b.includes("stretch") || b.includes("plant")) return "stretch";
  if (b.includes("organizing") || b.includes("tidy")) return "idle";
  return "idle";
}

const BUILTIN_KERNEL_ACTIONS = new Set([
  "action:read_book",
  "action:journal",
  "action:tidy_room",
  "action:brew_tea",
  "action:stroll_square",
  "action:rest",
  "action:no_action",
]);

function mapSnapshotPostureToBehavior(posture?: string, lastAction?: string): string {
  if (lastAction) {
    if (lastAction.startsWith("action:") && !BUILTIN_KERNEL_ACTIONS.has(lastAction)) {
      const slug = lastAction.slice("action:".length).toLowerCase().replace(/[^a-z0-9_]+/g, "_");
      return `custom:${slug}`;
    }
    if (lastAction.includes("window-plant")) return "stretch";
    if (lastAction.includes("tea-set") || lastAction.includes("rattan-chair") || lastAction === "action:brew_tea") return "tea";
    if (lastAction.includes("short-story-book") || lastAction.includes("new-books-shelf") || lastAction.includes("bookstore-board") || lastAction === "action:read_book") return "read";
    if (lastAction === "action:journal" || lastAction.includes("journal-book")) return "work";
    if (lastAction.includes("piano")) return "play";
    if (lastAction.includes("wind-chime")) return "swing";
    if (lastAction.includes("lighthouse-vane")) return "stargaze";
    if (lastAction.includes("square-bench") || lastAction === "action:rest") return "sit";
    if (lastAction === "action:sleep") return "sleep";
    if (lastAction === "action:wake_up") return "idle";
    if (lastAction === "action:stroll_square") return "walk";
    if (lastAction === "action:tidy_room") return "idle";
  }
  const p = (posture || "").toLowerCase();
  if (p === "reading") return "read";
  if (p === "working") return "work";
  if (p === "sleeping") return "sleep";
  if (p === "resting") return "sit";
  if (p === "walking") return "walk";
  if (p === "playing") return "play";
  return "idle";
}

export class WorldStageController {
  private callbacks: WorldStageCallbacks;
  private cache = new Map<WorldMapId, WorldScenePayload>();
  private loadingMap: WorldMapId | null = null;
  private errorByMap = new Map<WorldMapId, string>();

  private viewedMapId: WorldMapId = "living";
  private viewedPlaceId: string = "home-living-room";
  private minimapCollapsed = false;
  private dynamicMaps: WorldMapDef[] = [];
  private placeThumbs: Record<string, string> = {
    "home-living-room": "thumb-living.png",
    "study-desk": "thumb-bedroom.png",
    balcony: "thumb-garden.png",
    kitchen: "thumb-kitchen.png",
    "lighthouse-square": "thumb-lighthouse-square.png",
    bookshop: "thumb-bookshop.png",
  };
  private characterThumb = "thumb-atori-pin.png";
  private userSelectedMap = false;
  private lastPersonaId: string | null = null;
  private lastLocationId: string | null = null;
  private lastFactToken: string | null = null;
  private snapshot: WorldSceneSnapshotInput | null = null;

  private behaviorId = "idle";
  private behaviorThought = "";
  private thoughtExpiresAt = 0;
  private lastKernelAction = "";

  private animFrameIdx = 0;
  private animTimer: ReturnType<typeof setTimeout> | null = null;
  private swingTimer: ReturnType<typeof setTimeout> | null = null;
  private clockTimer: ReturnType<typeof setInterval> | null = null;
  private swingPhase: "empty" | "center" | "front" | "back" = "center";
  private zoomMode: "default" | "fit" = "fit";
  private movingToPlace = false;
  private intentInFlight = false;

  private lastInteractedFurnitureId = "";
  private roomProps: RoomPropsState = {
    customRoomLight: true,
    livingLight: true,
    bedroomLight: true,
    deskLamp: false,
    bedLamp: false,
    curtainOpen: true,
    curtainBlueClosed: false,
    curtainWhiteClosed: false,
    tvOn: false,
    teaUmbrella: true,
    teaLamp: false,
    gardenSnow: true,
    squareLamp: true,
    bookshopLamp: true,
  };
  private seasonOverride: SeasonId | null = null;
  private periodOverride: PeriodId | null = null;
  private mounted = false;
  private activeCharSvg: SVGElement | null = null;
  private activeActionDef: ActionDef | null = null;
  private activePetAssets: Record<string, PetAssetDef> | null = null;
  private activeCharHeight = 160;

  constructor(callbacks: WorldStageCallbacks) {
    this.callbacks = callbacks;
    imageListeners.add(() => {
      if (this.mounted) this.renderStageOnly();
    });
  }

  public mount(): void {
    this.mounted = true;
    this.renderTabs();
    void this.ensureMapLoaded(this.viewedMapId);
    if (!this.clockTimer) {
      this.clockTimer = setInterval(() => {
        if (this.mounted) this.renderStageOnly();
      }, 30_000);
    }
  }

  public unmount(): void {
    this.mounted = false;
    this.clearAnimTimer();
    this.activeCharSvg = null;
    this.activeActionDef = null;
    this.activePetAssets = null;
    this.clearSwingTimer();
    if (this.clockTimer) {
      clearInterval(this.clockTimer);
      this.clockTimer = null;
    }
  }

  public setSnapshot(snap: WorldSceneSnapshotInput | null): void {
    this.snapshot = snap;
    const pid = snap?.presence?.personaId || null;
    const locId = snap?.presence?.currentLocationId || null;
    const factToken = snap?.presence?.factToken || null;
    let forceRefreshBehavior = false;
    if (pid !== this.lastPersonaId) {
      this.lastPersonaId = pid;
      this.lastLocationId = locId;
      this.lastFactToken = factToken;
      this.userSelectedMap = false;
      this.lastKernelAction = "";
      this.lastInteractedFurnitureId = "";
      this.behaviorThought = "";
      forceRefreshBehavior = true;
    } else if (locId && locId !== this.lastLocationId) {
      this.lastLocationId = locId;
      this.lastFactToken = factToken;
      this.lastKernelAction = "";
      this.lastInteractedFurnitureId = "";
      this.behaviorThought = "";
      forceRefreshBehavior = true;
      if (!this.userSelectedMap) {
        this.viewedPlaceId = locId;
        const matched = this.resolveMapForPlace(locId);
        if (matched && matched.id !== this.viewedMapId) {
          this.viewedMapId = matched.id;
          void this.ensureMapLoaded(this.viewedMapId);
        }
      }
    }

    if (snap?.presence?.currentLocationId && !this.userSelectedMap) {
      this.viewedPlaceId = snap.presence.currentLocationId;
      const matched = this.resolveMapForPlace(snap.presence.currentLocationId);
      if (matched && matched.id !== this.viewedMapId) {
        this.viewedMapId = matched.id;
        void this.ensureMapLoaded(this.viewedMapId);
      }
    }

    const factChanged = Boolean(factToken && factToken !== this.lastFactToken);
    if (factChanged) {
      this.lastFactToken = factToken;
      this.lastKernelAction = "";
      this.lastInteractedFurnitureId = "";
    }

    if (snap?.presence && (factChanged || forceRefreshBehavior || !this.behaviorId)) {
      const nextBehavior = mapSnapshotPostureToBehavior(snap.presence.posture, this.lastKernelAction);
      if (nextBehavior !== this.behaviorId) {
        this.setBehavior(nextBehavior);
      }
    }

    if (this.mounted) {
      this.renderTabs();
      this.renderStageOnly();
      this.renderControls();
    }
  }

  public selectMap(mapId: WorldMapId, isUserClick = true, placeIdOverride?: string): void {
    if (isUserClick) this.userSelectedMap = true;
    const def = this.getMapList().find((m) => m.id === mapId);
    const nextPlaceId = placeIdOverride || def?.kernelPlaceId || this.viewedPlaceId;
    const changed = this.viewedMapId !== mapId || this.viewedPlaceId !== nextPlaceId;
    this.viewedMapId = mapId;
    this.viewedPlaceId = nextPlaceId;
    if (changed) {
      this.zoomMode = "fit";
      this.renderTabs();
      this.renderStageOnly();
      this.renderControls();
      void this.ensureMapLoaded(mapId);
    }
  }

  public invalidateMapCache(mapId?: WorldMapId): void {
    if (mapId) {
      this.cache.delete(mapId);
    } else {
      this.cache.clear();
    }
    if (this.mounted) {
      void this.ensureMapLoaded(this.viewedMapId);
    }
  }

  public setLastAction(actionId: string): void {
    this.lastKernelAction = actionId;
    if (actionId.includes("bookstore-board")) this.lastInteractedFurnitureId = "bookshop_board";
    else if (actionId.includes("new-books-shelf")) this.lastInteractedFurnitureId = "bookshop_display_table";
    const nextBehavior = mapSnapshotPostureToBehavior(this.snapshot?.presence?.posture, actionId);
    this.setBehavior(nextBehavior, this.friendlyReactionForAction(actionId));
    if (this.mounted) this.renderStageOnly();
  }

  private friendlyReactionForAction(actionId: string): string {
    const customTitle = this.cache.get(this.viewedMapId)?.customActions?.find((a) => a.actionId === actionId)?.title;
    if (customTitle) return customTitle;
    if (actionId.includes("window-plant")) return "给窗台绿植浇了点水";
    if (actionId.includes("tea-set")) return "泡好了一壶热茶";
    if (actionId.includes("short-story-book") || actionId.includes("new-books-shelf")) return "翻开新书看了起来";
    if (actionId.includes("journal-book")) return "在牛皮纸手账本上写随笔";
    if (actionId.includes("piano")) return "轻弹了几下旧钢琴";
    if (actionId.includes("rattan-chair")) return "在阳台藤椅上吹吹风";
    if (actionId.includes("wind-chime")) return "听着风铃声轻轻晃动";
    if (actionId.includes("lighthouse-vane")) return "抬头看夜光风向标";
    if (actionId.includes("square-bench")) return "在灯塔长椅坐下歇息";
    if (actionId.includes("bookstore-board")) return "读着店长手写留言板";
    return "";
  }

  private setBehavior(next: string, thought = ""): void {
    const prevBehaviorId = this.behaviorId;
    const changed = prevBehaviorId !== next;
    this.behaviorId = next;
    if (thought) {
      this.behaviorThought = thought;
      this.thoughtExpiresAt = Date.now() + 7000;
    }
    if (changed) {
      if (next.startsWith("sleep") || next.startsWith("nap")) {
        this.roomProps.bedroomLight = false;
      } else if (prevBehaviorId.startsWith("sleep") || prevBehaviorId.startsWith("nap")) {
        this.roomProps.bedroomLight = true;
      }
      this.animFrameIdx = 0;
      this.restartSwingCycle();
    }
  }

  private updateCharacterFrameOnly(): void {
    const svgEl = this.activeCharSvg;
    const actionDef = this.activeActionDef;
    const assets = this.activePetAssets;
    if (!svgEl || !actionDef || !assets || !this.mounted) return;
    const frames = actionDef.frames;
    if (!frames.length) return;
    const curFrame = frames[this.animFrameIdx % frames.length];
    const assetKey = curFrame.asset || actionDef.asset || "sheetIdle";
    const assetInfo = assets[assetKey];
    if (!assetInfo?.path) return;
    const cellW = actionDef.cell?.[0] || curFrame.rect[2];
    const cellH = actionDef.cell?.[1] || curFrame.rect[3];
    const h = this.activeCharHeight - (curFrame.squash || 0);
    const w = h * (cellW / cellH);
    svgEl.setAttribute("x", (-w / 2).toFixed(1));
    svgEl.setAttribute("y", (-h).toFixed(1));
    svgEl.setAttribute("width", w.toFixed(1));
    svgEl.setAttribute("height", h.toFixed(1));
    svgEl.setAttribute("viewBox", `${curFrame.rect[0]} ${curFrame.rect[1]} ${curFrame.rect[2]} ${curFrame.rect[3]}`);
    const imgEl = svgEl.querySelector("image");
    if (imgEl) {
      imgEl.setAttribute("href", assetUrl(assetInfo.path));
      imgEl.setAttribute("width", String(assetInfo.width));
      imgEl.setAttribute("height", String(assetInfo.height));
    }
    if (frames.length > 1) {
      const delayMs = clampNumber(curFrame.durationMs, 250, 8000, 1200);
      this.animTimer = setTimeout(() => {
        if (!this.mounted) return;
        this.animFrameIdx = (this.animFrameIdx + 1) % frames.length;
        this.updateCharacterFrameOnly();
      }, delayMs);
    }
  }

  private clearAnimTimer(): void {
    if (this.animTimer) {
      clearTimeout(this.animTimer);
      this.animTimer = null;
    }
  }

  private clearSwingTimer(): void {
    if (this.swingTimer) {
      clearTimeout(this.swingTimer);
      this.swingTimer = null;
    }
  }

  private restartSwingCycle(): void {
    this.clearSwingTimer();
    if (!this.behaviorId.startsWith("swing")) {
      this.swingPhase = "center";
      return;
    }
    const seq: Array<"empty"> = ["empty"];
    let step = 0;
    this.swingPhase = seq[0];
    const tick = () => {
      if (!this.mounted || !this.behaviorId.startsWith("swing")) return;
      step = (step + 1) % seq.length;
      this.swingPhase = seq[step];
      this.renderStageOnly();
      this.swingTimer = setTimeout(tick, 1000);
    };
    // swing renders atori-swing sprite over empty hanging seat
  }

  private async ensureMapLoaded(mapId: WorldMapId): Promise<void> {
    if (this.cache.has(mapId)) {
      if (this.mounted) {
        this.renderStageOnly();
        this.renderControls();
      }
      return;
    }
    this.loadingMap = mapId;
    this.errorByMap.delete(mapId);
    if (this.mounted) this.renderStageOnly();

    try {
      const res = await fetch(apiUrl(`/kernel/world-scene?map=${encodeURIComponent(mapId)}`));
      const data = (await res.json().catch(() => ({}))) as WorldScenePayload & {
        error?: string | { message?: string; code?: string };
      };
      if (!res.ok || data.ok === false) {
        const errMsg = typeof data.error === "string"
          ? data.error
          : (data.error && typeof data.error === "object" ? (data.error.message || data.error.code) : "");
        throw new Error(errMsg || `HTTP ${res.status}`);
      }
      if (Array.isArray(data.mapsIndex?.maps)) {
        this.dynamicMaps = data.mapsIndex.maps.filter((m) => m && m.id && m.kernelPlaceId);
      }
      if (data.placeThumbs && typeof data.placeThumbs === "object") {
        this.placeThumbs = { ...this.placeThumbs, ...data.placeThumbs };
      }
      if (typeof data.characterThumb === "string" && data.characterThumb.trim()) {
        this.characterThumb = data.characterThumb.trim();
      }
      if (data.pet?.assets) {
        for (const asset of Object.values(data.pet.assets)) {
          if (asset?.path) probeAssetImage(asset.path);
        }
      }
      this.cache.set(mapId, data);
    } catch (err) {
      this.errorByMap.set(mapId, err instanceof Error ? err.message : String(err));
    } finally {
      if (this.loadingMap === mapId) this.loadingMap = null;
      if (this.mounted) {
        this.renderTabs();
        this.renderStageOnly();
        this.renderControls();
      }
    }
  }

  private getMapList(): WorldMapDef[] {
    const out = [...MAP_DEFINITIONS];
    for (const dm of this.dynamicMaps) {
      if (!out.some((m) => m.id === dm.id)) out.push(dm);
    }
    return out;
  }

  private getActiveMapDef(): WorldMapDef {
    const list = this.getMapList();
    return list.find((m) => m.id === this.viewedMapId) || list[0];
  }

  private resolveMapForPlace(placeId: string): WorldMapDef {
    const normalized = placeId === "kitchen" ? "home-living-room" : placeId;
    const list = this.getMapList();
    return list.find((m) => m.kernelPlaceId === normalized) || list.find((m) => m.id === placeId) || list[0];
  }

  private isAtoriSleeping(): boolean {
    return this.snapshot?.presence?.posture === "sleeping";
  }

  private isAtoriHere(): boolean {
    const locId = this.snapshot?.presence?.currentLocationId;
    if (!locId) return false;
    const activePlace = this.getActiveMapDef().kernelPlaceId;
    if (activePlace === locId) return true;
    if (activePlace === "home-living-room" && locId === "kitchen") return true;
    return false;
  }

  private resolveLocationDisplayName(placeId: string): string {
    if (placeId === "kitchen") return "Atori的家 · 厨房与餐台";
    const def = this.getMapList().find((m) => m.kernelPlaceId === placeId);
    if (def) return def.label;
    if (this.snapshot?.opportunity?.currentLocation?.placeId === placeId) {
      return this.snapshot.opportunity.currentLocation.name;
    }
    return placeId;
  }

  private renderTabs(): void {
    const tabsEl = document.getElementById("world-map-tabs");
    if (!tabsEl) return;
    const currentPlaceId = this.snapshot?.presence?.currentLocationId || "";
    const mapList = this.getMapList();

    // Build public place list from Kernel snapshot (fallback to default topology if snapshot not yet loaded)
    const fallbackPlaces: Array<{ placeId: string; name: string; connections: string[] }> = [
      { placeId: "study-desk", name: "卧室书房", connections: ["home-living-room"] },
      { placeId: "kitchen", name: "厨房餐台", connections: ["home-living-room"] },
      { placeId: "balcony", name: "花园阳台", connections: ["home-living-room"] },
      { placeId: "home-living-room", name: "客厅", connections: ["study-desk", "kitchen", "balcony", "lighthouse-square"] },
      { placeId: "lighthouse-square", name: "灯塔广场", connections: ["home-living-room", "bookshop"] },
      { placeId: "bookshop", name: "街角书店", connections: ["lighthouse-square"] },
    ];

    const rawPlaces = Array.isArray(this.snapshot?.places) && this.snapshot.places.length > 0
      ? this.snapshot.places.filter((pl) => !pl.isPrivate)
      : fallbackPlaces;

    // Ensure every map in mapList has a node even if places list lags behind
    const placeMap = new Map<string, { placeId: string; name: string; connections: string[] }>();
    for (const pl of rawPlaces) {
      placeMap.set(pl.placeId, {
        placeId: pl.placeId,
        name: pl.name,
        connections: Array.isArray(pl.connections) ? pl.connections : [],
      });
    }
    for (const m of mapList) {
      if (!placeMap.has(m.kernelPlaceId)) {
        placeMap.set(m.kernelPlaceId, {
          placeId: m.kernelPlaceId,
          name: m.shortLabel || m.label,
          connections: ["home-living-room"],
        });
      }
    }

    // Curated non-overlapping positions (percentage 0..100) for core topology
    const extraPlaceCount = Array.from(placeMap.keys()).filter(
      (id) => !["study-desk", "kitchen", "balcony", "home-living-room", "lighthouse-square", "bookshop"].includes(id),
    ).length;
    const totalRows = Math.max(2, 2 + Math.ceil(Math.max(0, extraPlaceCount - 2) / 4));
    const canvasHeightPx = totalRows * 108;
    const svgViewHeight = totalRows * 150;

    const rowY = (rowIdx: number): number => Number((((rowIdx + 0.5) / totalRows) * 100).toFixed(1));
    const FIXED_COORDS: Record<string, [number, number]> = {
      "study-desk": [12, rowY(0)],
      "home-living-room": [37, rowY(0)],
      "lighthouse-square": [63, rowY(0)],
      bookshop: [88, rowY(0)],
      kitchen: [12, rowY(1)],
      balcony: [37, rowY(1)],
    };

    const EXTRA_SLOTS: Array<[number, number]> = [
      [63, rowY(1)],
      [88, rowY(1)],
    ];
    for (let r = 2; r < totalRows; r++) {
      for (const cx of [12, 37, 63, 88]) {
        EXTRA_SLOTS.push([cx, rowY(r)]);
      }
    }

    const coords = new Map<string, [number, number]>();
    const occupied = new Set<string>();
    const markOccupied = (pt: [number, number]) => occupied.add(`${pt[0]},${pt[1]}`);

    for (const [pid, pt] of Object.entries(FIXED_COORDS)) {
      if (placeMap.has(pid)) {
        coords.set(pid, pt);
        markOccupied(pt);
      }
    }

    let extraIdx = 0;
    for (const pl of placeMap.values()) {
      if (coords.has(pl.placeId)) continue;
      const parentPt = pl.connections.map((c) => coords.get(c)).find(Boolean);
      let chosen: [number, number] | null = null;
      const freeSlots = EXTRA_SLOTS.filter((slot) => !occupied.has(`${slot[0]},${slot[1]}`));
      if (parentPt && freeSlots.length > 0) {
        freeSlots.sort((a, b) => {
          const da = (a[0] - parentPt[0]) ** 2 + (a[1] - parentPt[1]) ** 2;
          const db = (b[0] - parentPt[0]) ** 2 + (b[1] - parentPt[1]) ** 2;
          return da - db;
        });
        chosen = freeSlots[0];
      } else if (freeSlots.length > 0) {
        chosen = freeSlots[0];
      } else {
        chosen = [12 + ((extraIdx * 25) % 76), rowY(totalRows - 1)];
        extraIdx += 1;
      }
      coords.set(pl.placeId, chosen);
      markOccupied(chosen);
    }

    const activeMapDef = this.getActiveMapDef();
    const activePlaceFocus =
      this.viewedPlaceId && this.resolveMapForPlace(this.viewedPlaceId).id === this.viewedMapId
        ? this.viewedPlaceId
        : activeMapDef.kernelPlaceId;

    // Build deduplicated bidirectional edges using activePlaceFocus
    const edgeSet = new Set<string>();
    const edges: Array<{ a: string; b: string; highlighted: boolean }> = [];
    for (const pl of placeMap.values()) {
      for (const target of pl.connections) {
        if (!placeMap.has(target) || target === pl.placeId) continue;
        const key = [pl.placeId, target].sort().join("<->");
        if (edgeSet.has(key)) continue;
        edgeSet.add(key);
        const highlighted =
          pl.placeId === activePlaceFocus ||
          target === activePlaceFocus ||
          pl.placeId === currentPlaceId ||
          target === currentPlaceId;
        edges.push({ a: pl.placeId, b: target, highlighted });
      }
    }

    const svgLines = edges
      .map((e) => {
        const p1 = coords.get(e.a);
        const p2 = coords.get(e.b);
        if (!p1 || !p2) return "";
        return `<line class="world-minimap-edge ${e.highlighted ? "is-highlighted" : ""}" x1="${p1[0] * 10}" y1="${((p1[1] / 100) * svgViewHeight).toFixed(1)}" x2="${p2[0] * 10}" y2="${((p2[1] / 100) * svgViewHeight).toFixed(1)}" />`;
      })
      .join("");

    const charPinSrc = assetUrl(this.characterThumb || "thumb-atori-pin.png");

    const nodesHtml = Array.from(placeMap.values())
      .map((pl) => {
        const pt = coords.get(pl.placeId) || [50, 50];
        const mapDef = this.resolveMapForPlace(pl.placeId);
        const isSelected = pl.placeId === activePlaceFocus;
        const isHere = Boolean(currentPlaceId) && pl.placeId === currentPlaceId;
        const thumbFile = this.placeThumbs[pl.placeId];
        const shortName =
          pl.placeId === "home-living-room"
            ? "客厅"
            : pl.placeId === "study-desk"
              ? "卧室书房"
              : pl.placeId === "balcony"
                ? "花园阳台"
                : pl.placeId === "kitchen"
                  ? "厨房餐台"
                  : pl.placeId === "lighthouse-square"
                    ? "灯塔广场"
                    : pl.placeId === "bookshop"
                      ? "街角书店"
                      : pl.name;

        const thumbHtml = thumbFile
          ? `<img class="world-minimap-thumb" src="${escHtml(assetUrl(thumbFile))}" alt="${escHtml(shortName)}" loading="lazy">`
          : `<div class="world-minimap-thumb-fallback" aria-hidden="true">${escHtml(mapDef.icon || "🗺️")}</div>`;

        const actorPinHtml = isHere
          ? `<span class="world-minimap-actor-pin" title="Atori 当前在「${escHtml(shortName)}」"><img src="${escHtml(charPinSrc)}" alt="Atori"></span>`
          : "";

        return `
          <button
            type="button"
            role="tab"
            aria-selected="${isSelected ? "true" : "false"}"
            class="world-minimap-node ${isSelected ? "is-active" : ""} ${isHere ? "has-atori" : ""}"
            style="left:${pt[0]}%;top:${pt[1]}%;"
            data-world-map-tab="${escHtml(mapDef.id)}"
            data-place-id="${escHtml(pl.placeId)}"
            title="${escHtml(pl.name)}${isHere ? "（Atori 当前在这里）" : " · 点击切换视角"}"
          >
            ${actorPinHtml}
            <span class="world-minimap-thumb-wrap">${thumbHtml}</span>
            <span class="world-minimap-label">${escHtml(shortName)}</span>
          </button>`;
      })
      .join("");

    const compactStripHtml = this.minimapCollapsed
      ? `<div class="world-minimap-strip">${Array.from(placeMap.values())
          .map((pl) => {
            const mapDef = this.resolveMapForPlace(pl.placeId);
            const isSelected = pl.placeId === activePlaceFocus;
            const isHere = Boolean(currentPlaceId) && pl.placeId === currentPlaceId;
            return `<button type="button" role="tab" aria-selected="${isSelected ? "true" : "false"}" class="world-map-tab ${isSelected ? "is-active" : ""}" data-world-map-tab="${escHtml(mapDef.id)}" data-place-id="${escHtml(pl.placeId)}"><span>${escHtml(mapDef.icon || "🗺️")}</span><span>${escHtml(pl.name)}</span>${isHere ? '<span class="world-tab-here-badge">● Atori</span>' : ""}</button>`;
          })
          .join("")}</div>`
      : "";

    const curLocName = currentPlaceId ? this.resolveLocationDisplayName(currentPlaceId) : "未选择角色";
    tabsEl.className = "world-minimap-host";
    tabsEl.innerHTML = `
      <div class="world-minimap-shell ${this.minimapCollapsed ? "is-collapsed" : ""}">
        <div class="world-minimap-header">
          <div class="world-minimap-title-group">
            <span>🗺️ 世界拓扑小地图</span>
            <span class="world-minimap-sub">· Atori 当前在「${escHtml(curLocName)}」</span>
          </div>
          <button type="button" class="world-minimap-toggle" id="btn-toggle-minimap">
            ${this.minimapCollapsed ? "展开拓扑小地图" : "收起为紧凑列表"}
          </button>
        </div>
        <div class="world-minimap-canvas" style="height:${canvasHeightPx}px;" aria-label="世界地点拓扑小地图">
          <svg class="world-minimap-edges" viewBox="0 0 1000 ${svgViewHeight}" preserveAspectRatio="none" aria-hidden="true">
            ${svgLines}
          </svg>
          ${nodesHtml}
        </div>
        ${compactStripHtml}
      </div>`;

    document.getElementById("btn-toggle-minimap")?.addEventListener("click", () => {
      this.minimapCollapsed = !this.minimapCollapsed;
      this.renderTabs();
    });

    tabsEl.querySelectorAll<HTMLButtonElement>("[data-world-map-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-world-map-tab") as WorldMapId | null;
        const pid = btn.getAttribute("data-place-id") || undefined;
        if (id) this.selectMap(id, true, pid);
      });
    });
  }

  private resolveActionDef(payload: WorldScenePayload, animId: string): ActionDef | null {
    const animList: ActionDef[] = [];
    if (Array.isArray(payload.actions)) animList.push(...payload.actions);
    else if (payload.actions && typeof payload.actions === "object") {
      animList.push(...Object.values(payload.actions));
    }
    if (Array.isArray(payload.animations)) animList.push(...payload.animations);
    const candidates = [animId, `fish:${animId}`, animId.replace(/^fish:/, "")];
    for (const key of candidates) {
      const found = animList.find((a) => a && (a.id === key || a.tags?.includes(key)));
      if (found && Array.isArray(found.frames) && found.frames.length > 0) return found;
    }
    const idleFallback = animList.find((a) => a && (a.id === "idle" || a.id === "fish:idle"));
    return idleFallback && Array.isArray(idleFallback.frames) && idleFallback.frames.length > 0 ? idleFallback : null;
  }

  private renderStageOnly(): void {
    const container = document.getElementById("world-stage-container");
    if (!container) return;

    this.clearAnimTimer();
    this.activeCharSvg = null;
    this.activeActionDef = null;
    this.activePetAssets = null;
    const mapDef = this.getActiveMapDef();
    const payload = this.cache.get(this.viewedMapId);
    const err = this.errorByMap.get(this.viewedMapId);

    if (!payload) {
      if (err) {
        container.innerHTML = `
          <div class="world-stage-state is-error">
            <div>轻世界场景加载失败：${escHtml(err)}</div>
            <button type="button" class="btn btn-secondary btn-sm" id="btn-world-stage-retry">重试加载</button>
          </div>`;
        document.getElementById("btn-world-stage-retry")?.addEventListener("click", () => {
          this.errorByMap.delete(this.viewedMapId);
          void this.ensureMapLoaded(this.viewedMapId);
        });
        return;
      }
      container.innerHTML = `<div class="world-stage-state">正在搭建「${escHtml(mapDef.label)}」立体场景...</div>`;
      return;
    }

    const scene = payload.scene || { id: this.viewedMapId };
    const bg = payload.background || { layers: [], renderOrder: [] };
    const furniture = Array.isArray(payload.furniture) ? payload.furniture : [];
    const geom = applySceneGeom(scene);

    const PERIOD_HOUR_MAP: Record<PeriodId, number> = {
      deepNight: 2,
      dawn: 6,
      morning: 9,
      noon: 12.5,
      afternoon: 15.5,
      evening: 18.5,
      night: 22,
    };
    const realDate = new Date();
    const effectiveDate = new Date(realDate.getTime());
    if (this.periodOverride) {
      const hVal = PERIOD_HOUR_MAP[this.periodOverride];
      effectiveDate.setHours(Math.floor(hVal), Math.round((hVal % 1) * 60), 0, 0);
    }
    const nowMs = effectiveDate.getTime();
    const hour = effectiveDate.getHours() + effectiveDate.getMinutes() / 60;
    const period = this.periodOverride || periodOf(hour);
    const season = this.seasonOverride || seasonOf(effectiveDate);
    const day = daylightOf(hour);
    const isNightPeriod = period === "night" || period === "deepNight";
    const isDuskPeriod = period === "dawn" || period === "evening";

    // Room lighting state
    let roomLit = false;
    if (scene.roomLight?.mode === "prop" && scene.roomLight.prop) {
      roomLit = Boolean(this.roomProps[scene.roomLight.prop]);
    } else if (!this.behaviorId.startsWith("sleep") && !this.behaviorId.startsWith("nap")) {
      roomLit = isNightPeriod || day < 0.25;
    }

    let curtainFactor = 1;
    if (this.roomProps.curtainBlueClosed) curtainFactor = scene.curtainLight?.blue ?? 0.42;
    else if (this.roomProps.curtainWhiteClosed) curtainFactor = scene.curtainLight?.white ?? 0.94;
    else if (this.roomProps.curtainOpen === false) curtainFactor = 0.38;

    const lightDay = clamp01(day * curtainFactor);
    const isOutdoorMap = Boolean(scene.isOutdoor) || this.viewedMapId === "garden" || this.viewedMapId === "lighthouse-square";
    const isIndoorLightsOff = !isOutdoorMap && !roomLit && (this.viewedMapId === "bedroom" || isNightPeriod || isDuskPeriod);
    const isBedroomLightsOff = isIndoorLightsOff;
    let ambientAlpha = 0.02;
    if (isOutdoorMap) {
      ambientAlpha = isNightPeriod
        ? 0.46
        : isDuskPeriod
          ? 0.22
          : season === "autumn"
            ? 0.1
            : season === "winter"
              ? 0.08
              : 0.02;
    } else if (isIndoorLightsOff) {
      ambientAlpha = Math.max(0.48, 0.44 + (1 - lightDay) * 0.16);
    } else {
      ambientAlpha = isNightPeriod ? 0.18 : (0.01 + (1 - lightDay) * 0.14) * (roomLit ? 0.45 : 1);
    }

    const petHere = this.isAtoriHere();
    const ctx: RenderContext = {
      geom,
      scene,
      roomProps: this.roomProps,
      period,
      season,
      daylight: day,
      nowMs,
      behaviorId: petHere ? this.behaviorId : "idle",
      swingPhase: petHere ? this.swingPhase : "empty",
      mapId: this.viewedMapId,
      roomLit,
    };

    // Camera calculation
    const cam = geom.camera;
    const camW = this.zoomMode === "fit" ? geom.canvasW : Math.min(geom.canvasW, cam.windowW);
    const camH = this.zoomMode === "fit" ? geom.canvasH : Math.min(geom.canvasH, cam.windowH);
    const charAnchor = petHere ? resolveCharacterAnchor(geom, furniture, this.behaviorId, this.viewedMapId, this.lastInteractedFurnitureId) : null;
    const fallbackSpot = resolveSpotForBehavior(geom, this.behaviorId, this.viewedMapId);
    const charX = charAnchor ? charAnchor.x : fallbackSpot[0];
    const charY = charAnchor ? charAnchor.y : fallbackSpot[1];
    const charZ = charAnchor ? charAnchor.z : 100;

    let camX = 0;
    let camY = 0;
    if (cam.mode !== "fixed" && this.zoomMode !== "fit") {
      if (geom.canvasW > camW) camX = Math.max(0, Math.min(geom.canvasW - camW, (charX - camW / 2) * cam.follow));
      if (geom.canvasH > camH) camY = Math.max(0, Math.min(geom.canvasH - camH, (charY - camH * 0.62) * cam.follow));
    }

    // Build SVG DOM
    const svg = hSvg("svg", {
      viewBox: `0 0 ${camW} ${camH}`,
      preserveAspectRatio: "xMidYMid meet",
      className: "fh-scene",
      role: "img",
      "aria-label": `${mapDef.label} 等距立体场景`,
    });
    svg.appendChild(renderRoomDefs(geom, bg));

    const cameraG = hSvg("g", {
      className: "fh-camera",
      style: `transform: translate(${(-camX).toFixed(1)}px, ${(-camY).toFixed(1)}px);`,
    });
    cameraG.appendChild(renderBackdrop(geom, bg));

    interface RenderItem { key: string; z: number; layer: "scene" | "light"; node: SVGElement }
    const sceneItems: RenderItem[] = [];
    const lightItems: RenderItem[] = [];

    // Window lights
    const winSources = scene.light?.sources || (scene.light?.window ? [scene.light.window] : []);
    const winLightNode = renderWindowLight(geom, winSources, lightDay, period);
    if (winLightNode) {
      sceneItems.push({ key: "windowLight", z: 7, layer: "scene", node: winLightNode });
    }

    // Furniture parts
    for (const def of furniture) {
      let surfacePivot: number | undefined;
      if (def.surface) {
        const xs = def.parts.map((p) => (p.sprite?.rect ? Number(p.sprite.rect[0]) : NaN)).filter(Number.isFinite);
        if (xs.length) surfacePivot = Math.min(...xs);
      }

      const followMap: Record<string, [number, number, number, number]> = {};
      for (const p of def.parts) {
        if (!p?.sprite?.rect) continue;
        if (p.follow && followMap[p.follow.of]) {
          const base = followMap[p.follow.of];
          const w = Number(p.sprite.rect[2]) || base[2];
          const h = Number(p.sprite.rect[3]) || base[3];
          const x = base[0] + (Number(p.follow.x) || 0) * base[2] - w / 2;
          const y = base[1] + (Number(p.follow.y) || 0) * base[3] - h;
          p.sprite = { ...p.sprite, rect: [x, y, w, h] };
        }
        if (p.id && p.sprite.rect) followMap[p.id] = p.sprite.rect;
      }

      // TV / Screen glow
      if (def.screenGlow) {
        const partWithRect = def.parts.find((p) => p?.sprite?.rect);
        const propKey = def.screenGlow.prop || "tvOn";
        const behKey = def.screenGlow.behavior || "watch_tv";
        const glowOn = Boolean(this.roomProps[propKey]) || this.behaviorId === behKey;
        if (glowOn && partWithRect?.sprite?.rect) {
          const tvNode = renderTVGlow(geom, def.screenGlow, partWithRect.sprite.rect, day, roomLit);
          if (tvNode) lightItems.push({ key: `tv:${def.id}`, z: 200, layer: "light", node: tvNode });
        }
      }

      for (const part of def.parts) {
        if (!part || !partVisible(part, ctx)) continue;
        let partWithAnchor: FurniturePartDef & { anchorRect?: [number, number, number, number] } = part;
        if (part.anchor) {
          const target = furniture.find((item) => item.id === part.anchor);
          const targetPart = target?.parts.find((p) => p.sprite?.rect);
          if (targetPart?.sprite?.rect) partWithAnchor = { ...part, anchorRect: targetPart.sprite.rect };
        }

        let content: SVGElement | null = null;
        if (part.preset && PRESETS[part.preset]) {
          content = PRESETS[part.preset](ctx, partWithAnchor);
        } else if (part.sprite) {
          const spriteForRender = def.surface?.attach && !part.sprite.attach
            ? { ...part.sprite, attach: def.surface.attach }
            : part.sprite;
          content = renderSpritePart(geom, spriteForRender, localizeText(def.name, def.id), ctx, surfacePivot);
        }
        if (!content) continue;

        if (part.offset) {
          const ox = ((Number(part.offset.fx) || 0) - (Number(part.offset.fy) || 0)) * geom.kx;
          const oy = ((Number(part.offset.fx) || 0) + (Number(part.offset.fy) || 0)) * geom.ky;
          const wrapOffset = hSvg("g", { transform: `translate(${ox.toFixed(2)}, ${oy.toFixed(2)})` }, content);
          content = wrapOffset;
        }

        const isLightLayer = part.layer === "light";
        const clickable = !isLightLayer && (Boolean(def.click) || Boolean(FURNITURE_KERNEL_OBJECT_MAP[def.id]));
        const propG = hSvg("g", {
          className: clickable ? `fh-prop fh-prop-${def.id}` : `fh-prop-static fh-prop-${def.id}`,
          ...(clickable
            ? {
                "data-furniture-id": def.id,
                role: "button",
                tabindex: "0",
                "pointer-events": "bounding-box",
                style: "cursor:pointer",
                "aria-label": localizeText(def.name, def.id),
              }
            : isLightLayer
              ? { "pointer-events": "none" }
              : {}),
        }, content);

        if (clickable) {
          const activate = () => this.handleFurnitureActivate(def);
          propG.addEventListener("click", (ev) => {
            ev.stopPropagation();
            activate();
          });
          propG.addEventListener("keydown", (ev) => {
            if (ev.key === "Enter" || ev.key === " ") {
              ev.preventDefault();
              activate();
            }
          });
        }

        const item: RenderItem = {
          key: `${def.id}:${part.id || "p"}`,
          z: Number(part.z) || 0,
          layer: part.layer === "light" ? "light" : "scene",
          node: propG,
        };
        if (item.layer === "light") lightItems.push(item);
        else sceneItems.push(item);
      }
    }

    if (roomLit && !isOutdoorMap) {
      lightItems.push({ key: "room-light", z: -1000, layer: "light", node: renderRoomGlow(geom) });
    }


    // Animated Atori Sprite (ONLY when petHere)
    if (petHere) {
      const hideBodyForSwing = false;
      if (!hideBodyForSwing) {
        const animId = mapActionToAnimationId(this.behaviorId, charAnchor?.animation || null);
        const actionDef = this.resolveActionDef(payload, animId);
        const sceneOverride = scene.characterHeight && scene.characterHeight > 0 ? scene.characterHeight : 0;
        const sceneScale = scene.characterScale && scene.characterScale > 0 ? scene.characterScale : 1;
        const charHeight = (sceneOverride > 0 ? sceneOverride : (geom.wall || 280) * 0.62) * sceneScale;

        const charG = hSvg("g", {
          className: "fh-character",
          "pointer-events": "none",
          transform: `translate(${charX.toFixed(1)}, ${charY.toFixed(1)})`,
        });
        const breatheG = hSvg("g", { className: "fh-sprite-breathe" });

        let usedSpriteSheet = false;
        if (actionDef && payload.pet?.assets) {
          const frames = actionDef.frames;
          const curFrame = frames[this.animFrameIdx % frames.length];
          const assetKey = curFrame.asset || actionDef.asset || "sheetIdle";
          const assetInfo = payload.pet.assets[assetKey];
          if (assetInfo?.path) {
            const st = probeAssetImage(assetInfo.path);
            if (st !== "error") {
              usedSpriteSheet = true;
              const cellW = actionDef.cell?.[0] || curFrame.rect[2];
              const cellH = actionDef.cell?.[1] || curFrame.rect[3];
              const h = charHeight - (curFrame.squash || 0);
              const w = h * (cellW / cellH);
              const nestedSvg = hSvg("svg", {
                x: (-w / 2).toFixed(1),
                y: (-h).toFixed(1),
                width: w.toFixed(1),
                height: h.toFixed(1),
                viewBox: `${curFrame.rect[0]} ${curFrame.rect[1]} ${curFrame.rect[2]} ${curFrame.rect[3]}`,
                preserveAspectRatio: "none",
                overflow: "hidden",
              });
              nestedSvg.appendChild(hSvg("image", {
                href: assetUrl(assetInfo.path),
                x: 0,
                y: 0,
                width: assetInfo.width,
                height: assetInfo.height,
                preserveAspectRatio: "none",
              }));
              breatheG.appendChild(nestedSvg);
              this.activeCharSvg = nestedSvg;
              this.activeActionDef = actionDef;
              this.activePetAssets = payload.pet.assets;
              this.activeCharHeight = charHeight;
            }
          }
          if (frames.length > 1) {
            const delayMs = clampNumber(curFrame.durationMs, 250, 8000, 1200);
            this.animTimer = setTimeout(() => {
              if (!this.mounted) return;
              this.animFrameIdx = (this.animFrameIdx + 1) % frames.length;
              this.updateCharacterFrameOnly();
            }, delayMs);
          }
        }

        if (!usedSpriteSheet) {
          breatheG.appendChild(renderFallbackAtoriSvg(charHeight, animId, period));
        }

        const animTransform = hSvg("animateTransform", {
          attributeName: "transform",
          type: "scale",
          values: "1 1; 1 1.025; 1 1",
          keyTimes: "0;0.5;1",
          calcMode: "spline",
          keySplines: "0.42 0 0.58 1;0.42 0 0.58 1",
          dur: "2.2s",
          repeatCount: "indefinite",
        });
        breatheG.appendChild(animTransform);
        charG.appendChild(breatheG);
        if (this.behaviorId.startsWith("sleep") || this.behaviorId.startsWith("nap")) {
          const zNode = hSvg("text", {
            x: "34",
            y: String(-Math.round(charHeight * 0.72)),
            "font-size": "15",
            "font-weight": "700",
            fill: isBedroomLightsOff ? "#d9e6ff" : "#8b7da8",
            className: "fh-zzz",
          });
          zNode.textContent = "Zzz";
          charG.appendChild(zNode);
        }
        sceneItems.push({ key: "character", z: charZ, layer: "scene", node: charG });
      }
    }

    sceneItems.sort((a, b) => a.z - b.z || a.key.localeCompare(b.key));
    lightItems.sort((a, b) => a.z - b.z || a.key.localeCompare(b.key));

    for (const item of sceneItems) {
      cameraG.appendChild(item.node);
    }
    if (lightItems.length) {
      const lightsG = hSvg("g", { className: "fh-lights" });
      for (const item of lightItems) lightsG.appendChild(item.node);
      cameraG.appendChild(lightsG);
    }
    svg.appendChild(cameraG);
    svg.appendChild(hSvg("rect", {
      className: "fh-ambient",
      x: 0,
      y: 0,
      width: camW,
      height: camH,
      "pointer-events": "none",
    }));

    // Build stage wrapper
    const hh = String(effectiveDate.getHours()).padStart(2, "0");
    const mm = String(effectiveDate.getMinutes()).padStart(2, "0");
    const stageEl = document.createElement("div");
    stageEl.className = "fh-stage";
    stageEl.setAttribute("data-period", period);
    stageEl.setAttribute("data-season", season);
    stageEl.setAttribute("data-map", this.viewedMapId);
    stageEl.setAttribute("data-room-light", roomLit ? "on" : "off");
    stageEl.style.aspectRatio = `${camW} / ${camH}`;
    stageEl.style.maxWidth = `${Math.round(580 * (camW / camH))}px`;
    stageEl.style.setProperty("--fh-ambient-alpha", ambientAlpha.toFixed(3));
    stageEl.appendChild(svg);

    // Top-left room badge
    const badge = document.createElement("div");
    badge.className = "fh-room-badge";
    badge.innerHTML = `
      <span class="fh-room-name">${escHtml(mapDef.label)}</span>
      <span class="fh-room-meta">${hh}:${mm} · ${SEASON_LABELS[season]} · ${PERIOD_LABELS[period]}</span>`;
    stageEl.appendChild(badge);

    // Top-right camera fit toggle (for follow cameras like living) + away banner
    const actionsEl = document.createElement("div");
    actionsEl.className = "fh-room-actions";
    if (cam.mode !== "fixed") {
      const zoomBtn = document.createElement("button");
      zoomBtn.type = "button";
      zoomBtn.className = "fh-room-action";
      zoomBtn.textContent = this.zoomMode === "fit" ? "跟随视角" : "全景视角";
      zoomBtn.addEventListener("click", () => {
        this.zoomMode = this.zoomMode === "fit" ? "default" : "fit";
        this.renderStageOnly();
      });
      actionsEl.appendChild(zoomBtn);
    }
    stageEl.appendChild(actionsEl);

    // Floating status/thought pill above Atori when petHere
    if (petHere) {
      const relX = clampNumber(((charX - camX) / camW) * 100, 14, 86, 50);
      const relY = clampNumber(((charY - camY - 190) / camH) * 100, 14, 78, 35);
      const activeThought = Date.now() < this.thoughtExpiresAt ? this.behaviorThought : "";
      const customActionTitle = this.behaviorId.startsWith("custom:")
        ? this.cache.get(this.viewedMapId)?.customActions?.find((a) => a.animId === this.behaviorId.slice("custom:".length) || a.actionId === `action:${this.behaviorId.slice("custom:".length)}`)?.title
        : "";
      const postureText = this.isAtoriSleeping()
        ? "安稳入睡中 · Zzz（不可打扰）"
        : customActionTitle || POSTURE_LABELS[this.behaviorId] || POSTURE_LABELS[this.snapshot?.presence?.posture || ""] || "轻声陪伴中";
      const pillText = activeThought || postureText;

      const pill = document.createElement("div");
      pill.className = "world-atori-pill";
      pill.style.left = `${relX.toFixed(1)}%`;
      pill.style.top = `${relY.toFixed(1)}%`;
      pill.innerHTML = `<span class="world-atori-pill-dot" aria-hidden="true"></span><span>${escHtml(pillText)}</span>`;
      stageEl.appendChild(pill);
    } else if (this.snapshot?.presence?.currentLocationId) {
      const actualName = this.resolveLocationDisplayName(this.snapshot.presence.currentLocationId);
      const away = document.createElement("div");
      away.className = "world-away-banner";
      away.innerHTML = `
        <span class="world-away-text">Atori 当前在「${escHtml(actualName)}」</span>
        <button type="button" class="btn btn-primary btn-sm" id="btn-world-summon-atori" ${this.movingToPlace || this.isAtoriSleeping() ? "disabled" : ""}>
          ${this.isAtoriSleeping() ? "Atori 安睡中（不可操作）" : this.movingToPlace ? "移动中..." : "让 Atori 来这里"}
        </button>`;
      stageEl.appendChild(away);
      away.querySelector("#btn-world-summon-atori")?.addEventListener("click", async () => {
        if (this.movingToPlace) return;
        this.movingToPlace = true;
        this.renderStageOnly();
        try {
          const targetPlaceId = this.viewedPlaceId && this.resolveMapForPlace(this.viewedPlaceId).id === mapDef.id ? this.viewedPlaceId : mapDef.kernelPlaceId;
          await this.callbacks.onMoveTo(targetPlaceId);
        } finally {
          this.movingToPlace = false;
          if (this.mounted) {
            this.renderTabs();
            this.renderStageOnly();
          }
        }
      });
    } else {
      const preview = document.createElement("div");
      preview.className = "world-away-banner is-muted";
      preview.innerHTML = `<span class="world-away-text">未选择角色 · 场景预览模式</span>`;
      stageEl.appendChild(preview);
    }

    container.innerHTML = "";
    container.appendChild(stageEl);
  }

  private async handleFurnitureActivate(def: FurnitureDef): Promise<void> {
    this.lastInteractedFurnitureId = def.id;
    const click = def.click;
    if (click?.type === "toggle" && click.key) {
      this.roomProps[click.key] = !this.roomProps[click.key];
      this.renderStageOnly();
      this.renderControls();
      return;
    }

    if (click?.type === "scene" && click.id) {
      const nextMap = click.id as WorldMapId;
      if (MAP_DEFINITIONS.some((m) => m.id === nextMap)) {
        this.selectMap(nextMap, true);
        return;
      }
    }

    if (this.isAtoriSleeping()) {
      this.callbacks.onNotify?.("Atori 正在安睡中，入睡期间不可操作角色哦 ~");
      return;
    }

    const mappedObjectId =
      (click?.type === "kernel_interact" && click.objectId) ||
      FURNITURE_KERNEL_OBJECT_MAP[def.id] ||
      "";

    if (mappedObjectId) {
      const inObjects = Boolean(this.snapshot?.objects?.some((o) => o.objectId === mappedObjectId));
      if (inObjects || click?.type === "kernel_interact") {
        if (!this.isAtoriHere()) {
          this.callbacks.onNotify?.(`Atori 不在当前地点，点击上方「让 Atori 来这里」即可与${localizeText(def.name, def.id)}互动`);
          return;
        }
        if (this.intentInFlight) return;
        this.intentInFlight = true;
        try {
          const ok = await this.callbacks.onInteractObject(mappedObjectId);
          if (ok) {
            this.lastInteractedFurnitureId = def.id;
            this.setLastAction(`interact:${mappedObjectId}`);
          }
        } finally {
          this.intentInFlight = false;
        }
        return;
      }
    }

    // Event or cozy local reaction
    if (click?.type === "event" && click.id) {
      if (!this.isAtoriHere()) {
        this.callbacks.onNotify?.("Atori 不在当前地点，点击「让 Atori 来这里」即可互动");
        return;
      }
      await this.handleCozyEvent(click.id, localizeText(def.name, def.id), def.id);
    }
  }

  private async handleCozyEvent(eventId: string, label: string, furnitureId = ""): Promise<void> {
    const reactionMap: Record<string, { behavior: string; thought: string; action?: string }> = {
      nap_bedroom: { behavior: "sleep", thought: "熄灯钻进被窝安心入睡 ~", action: "action:sleep" },
      sleep_bedroom: { behavior: "sleep", thought: "熄灯盖好被子安心入睡…", action: "action:sleep" },
      work_bedroom: { behavior: "work", thought: "在书桌前整理笔记", action: "action:journal" },
      play_bedroom: { behavior: "play", thought: "抱起软绵绵的小鲸鱼玩偶 ~" },
      read_bedroom: { behavior: "read", thought: "靠在床边翻几页短篇", action: "action:read_book" },
      stargaze: { behavior: "stargaze", thought: "透过望远镜看看夜空星辰" },
      sit: { behavior: "sit", thought: "窝在沙发上歇一会儿 ~", action: "action:rest" },
      watch_tv: { behavior: "watch_tv", thought: "打开客厅电视看一会儿" },
      cook: { behavior: "cook", thought: "在厨房台面准备热茶点心", action: "action:brew_tea" },
      meal: { behavior: "meal", thought: "乖乖坐在餐桌前享用暖餐", action: "action:brew_tea" },
      eat: { behavior: "meal", thought: "认真吃顿暖乎乎的饭", action: "action:brew_tea" },
      play_living: { behavior: "play", thought: "在茶几旁发现小惊喜 ~", action: "action:tidy_room" },
      stretch_living: { behavior: "stretch", thought: "伸个懒腰看看绿植" },
      window_living: { behavior: "stargaze", thought: "看着客厅鲸鱼挂画发会儿呆" },
      idle_living: { behavior: "idle", thought: "在客厅书架前整理了一下书脊 ~", action: "action:tidy_room" },
      swing: { behavior: "swing", thought: "在阳台吊椅里轻轻晃呀晃 ~" },
      tea: { behavior: "tea", thought: "在阳台藤椅旁泡杯热茶", action: "action:brew_tea" },
      stretch_garden: { behavior: "stretch", thought: "呼吸一下花园阳台的新鲜空气" },
      play_garden: { behavior: "play", thought: "在阳台石子路上开心晃悠" },
      idle_garden: { behavior: "idle", thought: "吹着微风发会儿呆 ~" },
    };

    const entry = reactionMap[eventId] || { behavior: eventId, thought: `正在和${label}互动` };
    if (eventId === "watch_tv") {
      this.roomProps.tvOn = !this.roomProps.tvOn;
    }

    if (entry.action && this.isAtoriHere()) {
      const allowed = this.snapshot?.opportunity?.allowedTransitions?.some((t) => t.actionId === entry.action);
      if (allowed && this.callbacks.onTriggerTransition) {
        if (this.intentInFlight) return;
        this.intentInFlight = true;
        try {
          const ok = await this.callbacks.onTriggerTransition(entry.action);
          if (!ok) {
            this.renderStageOnly();
            this.renderControls();
            return;
          }
          this.lastKernelAction = entry.action;
        } finally {
          this.intentInFlight = false;
        }
      }
    }

    if (furnitureId) {
      this.lastInteractedFurnitureId = furnitureId;
    }
    this.setBehavior(entry.behavior, entry.thought);
    this.renderStageOnly();
    this.renderControls();
  }

  private renderControls(): void {
    const controlsEl = document.getElementById("world-stage-controls");
    if (!controlsEl) return;

    const payload = this.cache.get(this.viewedMapId);
    const controls = payload?.scene?.controls || [];
    const parts: string[] = [];

    controls.forEach((ctrl, idx) => {
      const baseLabel = localizeText(ctrl.label, "操作");
      if (ctrl.kind === "toggle" && ctrl.key) {
        const isOn = Boolean(this.roomProps[ctrl.key]);
        let text = baseLabel;
        if (ctrl.variants) {
          text = localizeText(isOn ? ctrl.variants.on : ctrl.variants.off, baseLabel);
        } else if (ctrl.suffix === "state") {
          text = `${baseLabel} · ${isOn ? "开" : "关"}`;
        }
        parts.push(`
          <button type="button" class="fh-toggle ${isOn ? "is-on" : ""}" aria-pressed="${isOn ? "true" : "false"}" data-stage-ctrl="${idx}">
            ${escHtml(text)}
          </button>`);
      } else if (ctrl.kind === "kernel_interact" && ctrl.objectId) {
        const dis = this.isAtoriSleeping() ? 'disabled title="Atori 入睡期间不可操作"' : "";
        parts.push(`
          <button type="button" class="fh-toggle" data-stage-ctrl="${idx}" ${dis}>
            ${escHtml(baseLabel)}
          </button>`);
      } else if (ctrl.kind === "event" && ctrl.id) {
        const isAct = this.behaviorId === ctrl.id;
        const dis = this.isAtoriSleeping() ? 'disabled title="Atori 入睡期间不可操作"' : "";
        parts.push(`
          <button type="button" class="fh-toggle ${isAct ? "is-on" : ""}" data-stage-ctrl="${idx}" ${dis}>
            ${escHtml(baseLabel)}
          </button>`);
      } else if (ctrl.kind === "reset") {
        const dis = this.isAtoriSleeping() ? 'disabled title="Atori 入睡期间不可操作"' : "";
        parts.push(`
          <button type="button" class="fh-toggle" data-stage-ctrl="${idx}" ${dis}>
            ${escHtml(baseLabel)}
          </button>`);
      }
    });

    {
      const seasons: Array<[SeasonId | "auto", string]> = [["auto", "实时"], ["spring", "春"], ["summer", "夏"], ["autumn", "秋"], ["winter", "冬"]];
      const activePeriod = this.periodOverride || "auto";
      const periods: Array<[PeriodId | "auto", string]> = [["auto", "实时"], ["dawn", "清晨"], ["noon", "正午"], ["evening", "黄昏"], ["night", "夜晚"]];
      parts.push(`
        <div class="world-season-picker" role="group" aria-label="全局季节切换">
          <span class="world-season-label">季节</span>
          ${seasons.map(([sid, sLabel]) => `
            <button type="button" class="fh-toggle fh-toggle-sm ${(sid === "auto" ? !this.seasonOverride : this.seasonOverride === sid) ? "is-on" : ""}" data-world-season="${sid}">
              ${sLabel}
            </button>`).join("")}
        </div>
        <div class="world-season-picker" role="group" aria-label="昼夜时段切换">
          <span class="world-season-label">时段</span>
          ${periods.map(([pid, pLabel]) => `
            <button type="button" class="fh-toggle fh-toggle-sm ${activePeriod === pid ? "is-on" : ""}" data-world-period="${pid}">
              ${pLabel}
            </button>`).join("")}
        </div>`);
    }

    controlsEl.innerHTML = parts.join("");

    controlsEl.querySelectorAll<HTMLButtonElement>("[data-stage-ctrl]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const idx = Number(btn.getAttribute("data-stage-ctrl"));
        const ctrl = controls[idx];
        if (!ctrl) return;
        if (ctrl.kind === "toggle" && ctrl.key) {
          this.roomProps[ctrl.key] = !this.roomProps[ctrl.key];
          this.renderStageOnly();
          this.renderControls();
        } else if (ctrl.kind === "kernel_interact" && ctrl.objectId) {
          if (this.isAtoriSleeping()) {
            this.callbacks.onNotify?.("Atori 正在安睡中，入睡期间不可操作角色哦 ~");
            return;
          }
          if (!this.isAtoriHere()) {
            this.callbacks.onNotify?.("Atori 不在当前地点，点击「让 Atori 来这里」即可互动");
            return;
          }
          if (this.intentInFlight) return;
          this.intentInFlight = true;
          try {
            const ok = await this.callbacks.onInteractObject(ctrl.objectId);
            if (ok) {
              this.setLastAction(`interact:${ctrl.objectId}`);
            }
          } finally {
            this.intentInFlight = false;
          }
        } else if (ctrl.kind === "event" && ctrl.id) {
          if (this.isAtoriSleeping()) {
            this.callbacks.onNotify?.("Atori 正在安睡中，入睡期间不可操作角色哦 ~");
            return;
          }
          if (!this.isAtoriHere()) {
            this.callbacks.onNotify?.("Atori 不在当前地点，点击「让 Atori 来这里」即可互动");
            return;
          }
          await this.handleCozyEvent(ctrl.id, localizeText(ctrl.label, ctrl.id));
        } else if (ctrl.kind === "reset") {
          if (this.isAtoriSleeping()) {
            this.callbacks.onNotify?.("Atori 正在安睡中，入睡期间不可操作角色哦 ~");
            return;
          }
          this.lastKernelAction = "";
          this.lastInteractedFurnitureId = "";
          this.roomProps.bedroomLight = true;
          this.setBehavior("idle", "回到房间中央站好 ~");
          this.renderStageOnly();
          this.renderControls();
        }
      });
    });

    controlsEl.querySelectorAll<HTMLButtonElement>("[data-world-season]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sid = btn.getAttribute("data-world-season") as SeasonId | "auto" | null;
        if (sid) {
          this.seasonOverride = sid === "auto" ? null : sid;
          this.renderStageOnly();
          this.renderControls();
        }
      });
    });
    controlsEl.querySelectorAll<HTMLButtonElement>("[data-world-period]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const pid = btn.getAttribute("data-world-period") as PeriodId | "auto" | null;
        if (pid) {
          this.periodOverride = pid === "auto" ? null : pid;
          this.renderStageOnly();
          this.renderControls();
        }
      });
    });
  }
}
