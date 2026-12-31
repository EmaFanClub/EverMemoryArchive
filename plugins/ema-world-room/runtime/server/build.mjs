import { residentIdentity } from "./identity.mjs";
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { basename, isAbsolute, join } from "node:path";
import { validateShelf } from "./print-shelf.mjs";
import { editions } from "../scene/editions.mjs";
import { paginate } from "./pages.mjs";

const here = fileURLToPath(new URL("../", import.meta.url));
const hash = (data) => createHash("sha256").update(data).digest("hex").slice(0, 18);
const entryPoints = {
  room: "client/room.css",
  boot: "client/boot.mjs",
  rig: "rig/entry.mjs",
  camera: "client/camera.mjs",
  behavior: "scene/entry.mjs",
};
const stamp = (file) => {
  const info = statSync(file, { bigint: true });
  return [info.ino, info.mtimeNs, info.size].join(":");
};

// The entire graph is built in memory. No previous build or asset export is an input.
// Three is shared: changing a pose module must not load a second copy of the renderer.
export async function compile({ root = here, book, cue, resident = false, shelf } = {}) {
  if (shelf !== undefined && book) throw Error("A resident shelf cannot be overridden");
  const shelfFile = shelf instanceof URL ? fileURLToPath(shelf) : shelf;
  const archive = join(root, "scene/rehearsal-editions.mjs");
  const entries = shelfFile === null ? [] : shelfFile && validateShelf(JSON.parse(readFileSync(shelfFile, "utf8")),residentIdentity.id);
  const output = await build({
    absWorkingDir: root,
    entryPoints: resident ? {...entryPoints, boot:"client/resident.mjs", room:"client/resident.css"} : entryPoints,
    bundle: true,
    platform: "browser",
    target: "es2022",
    format: "esm",
    write: false,
    charset: "utf8",
    define: { __HD0_LABEL__: JSON.stringify(residentIdentity.label), __HD0_SPINES__: String(entries?.length ?? 11) },
    metafile: true,
    logLevel: "silent",
    outdir: "dist",
    outExtension: { ".js": ".mjs" },
    plugins: [
      {
        name: "room-inputs",
        setup(api) {
          api.onResolve({ filter: /^three$/ }, () => ({
            path: "./vendor/three.module.min.js",
            external: true,
          }));
          // Replace the whole fixture module: no sample prose or default opening pages
          // reach the resident, even in chunks loaded by the alternate viewer.
          if (entries) api.onLoad({ filter: /[\\/]rehearsal-editions\.mjs$/ }, () => {
            const titles = shelfFile ? editions.map(b=>b.title) : [];
            return { contents: "export const editions=" + JSON.stringify(entries) +
              ";export const retired=" + JSON.stringify(titles) + ";" };
          });
          if (book)
            api.onLoad({ filter: /[\\/]edition\.mjs$/ }, () => {
              const pages = paginate(readFileSync(book, "utf8"));
              if (!pages.length) throw new Error("Empty book");
              return { contents: "export const pages = " + JSON.stringify(pages) };
            });
        },
      },
    ],
  });
  const data = new Map(
    output.outputFiles.map((file) => [basename(file.path), Buffer.from(file.contents)]),
  );
  const files = Object.keys(output.metafile.inputs).map((x) => (isAbsolute(x) ? x : join(root, x)));
  if (shelfFile) files.push(shelfFile,archive);
  if (book) files.push(book);
  if (cue) {
    files.push(cue);
    const { id, gesture } = JSON.parse(readFileSync(cue, "utf8"));
    if (
      !Number.isSafeInteger(id) ||
      ![
        "wave",
        "nod",
        "listen",
        "smile",
        "stay",
        "lookWindow",
        "come",
        "home",
        "offer",
        "inviteHug",
      ].includes(gesture)
    )
      throw Error("Invalid local cue");
    data.set("cue.json", Buffer.from(JSON.stringify({ id, gesture })));
  }
  for (const key of ["tuning.json", "index.html"]) {
    const path = join(root, "client", resident && key === "index.html" ? "resident.html" : key);
    files.push(path);
    const raw = key === "index.html" && resident ? Buffer.from(readFileSync(path,"utf8").replaceAll("{{resident}}",residentIdentity.label)) : readFileSync(path);
    data.set(key, key === "tuning.json" ? Buffer.from(JSON.stringify(JSON.parse(raw))) : raw);
  }
  const deps = new Map(files.map((file) => [file, stamp(file)]));
  return { data, changed: () => [...deps].some(([file, previous]) => stamp(file) !== previous) };
}

// Publish a complete generation, never some files from each of two builds.
// Keep the previous set until the browser can commit or roll its rig back.
export function createPublisher(options, buildClient = compile) {
  let current, previous, pending;
  async function refresh() {
    if (!current || current.changed()) {
      const next = await buildClient(options);
      const revs = {};
      const assets = new Map();
      for (const [key, buf] of next.data) {
        if (key === "index.html" || key === "boot.mjs") continue;
        revs[key] = hash(buf);
        assets.set(key + "?v=" + revs[key], buf);
      }
      const seq = hash(JSON.stringify(revs));
      previous = current;
      current = { ...next, assets, revision: { seq, revs } };
    }
    return current.revision;
  }
  return {
    scan() {
      return (pending ??= refresh().finally(() => {
        pending = undefined;
      }));
    },
    get(key) {
      return current?.assets.get(key) ?? previous?.assets.get(key) ?? current?.data.get(key);
    },
  };
}
