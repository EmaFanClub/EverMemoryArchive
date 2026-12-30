import { BoxGeometry, CircleGeometry, CylinderGeometry, PlaneGeometry, SphereGeometry, type BufferGeometry } from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { books } from "../../../scripts/expression/room/rig/shelf-parts.mjs";
import { plots } from "../../../scripts/expression/room/scene/plant-layout.mjs";
import { binary } from "./starter-bin.ts";

// HD0 uses material names to pick up objects, dim lamps and fold the curtains.
const paint = {
  Concrete: 0xf7e5d0, Plaster: 0xe7d2b9, Oak: 0xd19968, OakLight: 0xdba877, Walnut: 0x764637,
  Linen: 0xffefd4, LinenGrey: 0xbcc0c7, LinenNavy: 0x5277a4, LinenRust: 0xf0915b, Knit: 0xffca78,
  FrameBlack: 0x393249, Steel: 0x50536a, Brass: 0xf4c17a, LampShade: 0xffe7af, Curtain: 0x8985b1,
  PlasticBlack: 0x222333, BlackGlass: 0x232840, Ceramic: 0xffeccc, Coffee: 0x51352b, Soil: 0x442821,
  Monstera: 0x499470, Pothos: 0x82be78, Galvanized: 0x6597ae, GlassFrost: 0xadcfed, Paper: 0xfce8c8,
  Book_A: 0xf2ac63, Book_B: 0x509692, Book_C: 0xa45855, Book_D: 0x4c638d, Rug: 0xaf6764,
  Stoneware: 0xa7cfbc, Black: 0x332431, Art: 0x78b7c8,
};
type Finish = keyof typeof paint | "C_Skyline" | "C_Office" | "C_Lamp" | "C_SignA" | "C_Ground";

/** Star loft. Metres, with the entry at negative Z, as in the HD0 fixture rig. */
export function starterRoom(): Uint8Array<ArrayBuffer> {
  const batches = new Map<string, { name: string; fixture: string; base?: number[]; vertices: number[] }>();
  let models = 0;
  function place(color: Finish, x: number, y: number, z: number, g: BufferGeometry, fixture = "") {
    const key = color + fixture;
    if (!batches.has(key)) {
      const rgb = color in paint ? paint[color as keyof typeof paint] : undefined;
      const base = rgb === undefined ? undefined : [16, 8, 0].map(shift => ((rgb >> shift) & 255) / 255);
      batches.set(key, { name: base ? "M_" + color : color, fixture, base, vertices: [] });
    }
    const out = batches.get(key)!.vertices;
    const { position: p, normal: n, uv } = g.attributes;
    for (let j = 0; j < (g.index?.count ?? p.count); j++) {
      const i = g.index?.getX(j) ?? j;
      out.push(p.getX(i) + x, p.getY(i) + y, p.getZ(i) + z, n.getX(i), n.getY(i), n.getZ(i), uv.getX(i), uv.getY(i));
    }
    models++;
  }
  function box(c: Finish, x: number, y: number, z: number, w: number, h: number, d: number, r = 0, fixture = "") {
    place(c, x, y, z, r ? new RoundedBoxGeometry(w, h, d, 1, r) : new BoxGeometry(w, h, d), fixture);
  }
  function drum(c: Finish, x: number, y: number, z: number, radius: number, h: number, base = radius) {
    place(c, x, y, z, new CylinderGeometry(radius, base, h, 12));
  }

  // A distant strip of paper-cut towers. City materials follow the existing daylight pass.
  place("C_Ground", 3, -18, -2, new PlaneGeometry(90, 90).rotateX(-Math.PI / 2));
  for (let i = 0; i < 48; i++) {
    const angle = i * Math.PI / 24, radius = 16 + i % 3 * 3, top = 2 + 5 * Math.sin(13 * angle);
    const x = Math.sin(angle), z = Math.cos(angle);
    place(i % 3 ? "C_Skyline" : "C_Office", 3 + radius * x, top / 2 - 9, radius * z - 2,
      new PlaneGeometry(3.1, top + 18).rotateY(angle));
    for (let j = 0; j < 30; j++) {
      const u = ((i * 13 + j * 7) % 9 - 4) * .306;
      place((i + j) % 3 ? "C_Lamp" : "C_SignA", 3 + (radius - .02) * x + u * z, top - Math.floor(j / 2) * .84 - .42,
        (radius - .02) * z - 2 - u * x, new PlaneGeometry(j % 3 ? .12 : .21, .135).rotateY(angle));
    }
  }
  place("C_Lamp", 21, 4, 3, new CircleGeometry(1.1, 32).rotateY(Math.PI / 2));
  for (let i = 0; i < 34; i++) box(i % 3 ? "Oak" : "OakLight", 2.8, -.04, -.1 - i * .2, 5.6, .08, .199);
  box("Concrete", -.05, 1.28, -3.4, .1, 2.56, 6.8);
  box("Concrete", 5.65, 1.28, -5.65, .1, 2.56, 2.3);
  box("Concrete", 6.45, -.19, -2.25, 1.7, .08, 4.5);
  box("FrameBlack", 7.17, .75, -2.22, .06, .055, 4.52);
  for (let j = 0; j <= 12; j++) box("FrameBlack", 7.17, .29, -j * .37, .025, .9, .025);
  for (const z of [0, -.6, -1.6, -2.6, -4.4]) box("FrameBlack", 5.63, 1.2, z, .06, 2.4, .05);
  for (let i = 0; i < 5; i++) box("FrameBlack", i * 1.4, 1.2, 0, .05, 2.4, .05);
  for (let i = 0; i < 10; i++) {
    const fold = (i % 2) * .034;
    box("Curtain", 5.5 + fold, 1.22, -4.31 + i * .06, .05, 2.32, .06);
    for (const x of [.07 + i * .055, 5.525 - i * .05]) box("Curtain", x, 1.22, -.11 - fold, .055, 2.32, .05);
  }

  // Bed nook, bedside lamps, book and handset.
  box("Walnut", 4.51, .575, -4.45, 2.18, 1.15, .18);
  box("Oak", 4.77, .14, -3.325, 1.63, .28, 2.07, .045);
  box("Linen", 4.77, .385, -3.325, 1.63, .21, 2.07, .075);
  box("LinenNavy", 4.77, .461, -3.055, 1.65, .08, 1.54, .04);
  for (const z of [-2.49, -2.55, -3.7]) box("Knit", 4.77, .503, z, 1.59, .006, .022);
  const star = new CircleGeometry(1, 8), points = star.attributes.position;
  for (let i = 2; i <= 8; i += 2) points.setXY(i, points.getX(i) * .32, points.getY(i) * .32);
  star.rotateX(-Math.PI / 2);
  for (const [x, z, r] of [[4.54, -3.16, .18], [4.7, -3.33, .066], [4.39, -2.99, .053], [5.12, -2.91, .094], [5.27, -3.03, .038]])
    place("Knit", x, .504, z, star.clone().scale(r, 1, r));
  for (const x of [4.37, 5.13]) box("Linen", x, .563, -4.103, .66, .16, .39, .075);
  for (const x of [4, 5.4]) {
    drum("Brass", x, 1.81, -4.216, .009, 1.45);
    drum("LampShade", x, 1.083, -4.216, .048, .15, .084);
  }
  box("Oak", 3.68, .21, -4.16, .38, .42, .4);
  for (const y of [.124, .309]) {
    box("OakLight", 3.68, y, -3.955, .334, .171, .014);
    box("Walnut", 3.68, y, -3.934, .087, .022, .033);
  }
  box("Book_C", 3.61, .439, -4.22, .16, .038, .21);
  box("BlackGlass", 3.78, .425, -4.11, .074, .009, .145);

  // Study and living room. Keys and Chair are mounted on the moving rigs.
  box("OakLight", 4.1, .69, -.425, 1.6, .06, .65, .018);
  for (const x of [3.38, 4.82]) box("Walnut", x, .33, -.425, .08, .66, .56);
  box("PlasticBlack", 4.099, 1.009, -.24, .63, .36, .04);
  box("Steel", 4.1, .78, -.23, .07, .19, .05);
  box("Steel", 4.154, .733, -.42, .406, .022, .144, 0, "Keys");
  for (let i = 0; i < 4; i++) box("LinenGrey", 4.154, .747, -.37 - i * .033, .38, .009, .024, 0, "Keys");
  box("PlasticBlack", 3.83, .739, -.53, .06, .03, .106, .012);
  box("LinenNavy", 4.65, .736, -.55, .15, .03, .2);
  drum("Steel", 2.75, .64, -.55, .019, 1.28);
  drum("LampShade", 2.75, 1.39, -.55, .13, .28, .216);
  box("LinenNavy", 4.12, .425, -1.15, .56, .11, .53, .052, "Chair");
  box("LinenNavy", 4.12, .78, -1.38, .56, .72, .11, .05, "Chair");
  box("Steel", 4.12, .2, -1.15, .08, .4, .08, 0, "Chair");
  box("Steel", 4.12, .035, -1.15, .47, .07, .47, 0, "Chair");
  box("Rug", 1.5, .007, -2, 1.7, .014, 2.2);
  box("LinenGrey", 2.58, .25, -2, .87, .38, 1.92, .08);
  box("LinenGrey", 2.94, .47, -2, .22, .65, 1.92, .07);
  for (const z of [-1.13, -2.87]) box("LinenGrey", 2.5, .44, z, .7, .29, .18, .06);
  box("LinenNavy", 2.74, .6, -1.55, .2, .38, .425, .09);
  box("LinenRust", 2.74, .6, -2.5, .2, .37, .415, .09);
  box("Knit", 2.43, .4475, -1.515, .395, .03, .53);
  box("Oak", 1.45, .348, -2, .5, .052, .9, .023);
  for (const z of [-1.64, -2.36]) box("Walnut", 1.45, .17, z, .42, .31, .045);
  box("PlasticBlack", 1.58, .383, -1.97, .077, .017, .164);
  for (const [x, y, z] of [[1.37, .42, -1.76], [3.55, .766, -.56]]) {
    drum("Ceramic", x, y, z, .044, .091, .033);
    drum("Coffee", x, y + .046, z, .038, .003);
  }
  box("Oak", .215, .24, -2, .43, .48, 1.8);
  for (const z of [-1.4, -2, -2.6]) box("OakLight", .433, .27, z, .014, .36, .56);
  box("BlackGlass", .02, 1.15, -2, .04, .71, 1.25);
  for (const z of [-3, -3.79]) box("Oak", .16, .95, z, .32, 1.9, .02);
  for (const y of [.02, .4, .8, 1.2, 1.578, 1.9]) box("Oak", .16, y - .01, -3.395, .32, .02, .79);
  box("LinenGrey", .16, .13, -3.59, .256, .22, .34);
  drum("Stoneware", .17, .535, -3.635, .045, .119, .066);
  box("Art", .029, .89, -3.11, .017, .18, .122);
  drum("Black", .12, 1.261, -3.74, .002, .009);
  const covers: Finish[] = ["Book_C", "Book_D", "LinenRust", "Book_A", "LinenNavy", "Book_C",
    "Book_B", "Book_C", "Book_D", "Book_A", "Book_B"];
  books.forEach(([x, y, z, w, h, d, axis], i) => {
    box(covers[i], x, y, z, axis === 2 ? h : w, axis ? d : h, axis === 2 ? w : axis ? h : d);
  });
  for (const { soil: [x, y, z], radius: r } of plots) {
    drum("Ceramic", x, y - r * .85, z, r, r * 1.7, r * .7);
    drum("Soil", x, y, z, r * .94, .008);
    for (let i = 0; i < 6; i++) place(i % 2 ? "Pothos" : "Monstera", x, y, z,
      new SphereGeometry(r, 6, 4).scale(.65, 1.83, .28).translate(0, 1.72 * r, 0).rotateZ(.22 + i * .18).rotateY(i * 2.4));
  }
  drum("Galvanized", 6.45, -.05, -.36, .082, .16);

  // The hall wraps behind the headboard. Keep the open bathroom and balcony thresholds clear.
  for (const x of [.67, 1.3, 1.93]) box("Oak", x, 1.15, -4.09, .624, 2.3, .62);
  box("Plaster", 1.2, 1.27, -4.45, 2.4, 2.54, .1);
  box("Plaster", 2.35, 1.27, -5.99, .12, 2.54, 1.3);
  box("GlassFrost", .99, 1.02, -6.23, .025, 2.04, 1.14);
  box("Oak", .235, .45, -5, .47, .9, .84);
  box("Ceramic", 1.75, .211, -6.37, .36, .42, .42, .1);
  box("Concrete", 2.3, 1.27, -6.86, 4.6, 2.54, .12);
  box("Oak", 5.1, 1.07, -6.86, 1, 2.14, .075, 0, "Door");
  box("Brass", 5.41, .87, -6.78, .16, .034, .076, 0, "Door");
  box("Oak", 5.42, .4, -5.85, .36, .8, .6);
  box("LinenGrey", 2.75, 1, -6.5, .55, 2, .64);
  box("Paper", 2.6624, 1.416, -6.176, .082, .105, .003);
  box("Book_A", 2.82, 1.313, -6.176, .093, .07, .003);
  box("Oak", 3.76, .45, -6.47, 1.48, .9, .66);
  for (const x of [3.27, 3.76, 4.25]) box("OakLight", x, 1.85, -6.6, .484, .64, .4);
  box("Linen", 3.76, .923, -6.47, 1.48, .046, .69);
  const data: number[] = [];
  const objects = Array.from(batches.values(), ({ vertices, ...surface }) => {
    const start = data.length;
    for (const n of vertices) data.push(n);
    return { ...surface, start, count: vertices.length };
  });
  return binary({ models, objects }, new Uint8Array(new Float32Array(data).buffer));
}
