// Owner-side build: a trusted host is code, not a room or avatar pack.
// No checkout, package manager, developer junction or system JS runtime at open.
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { constants, copyFileSync, lstatSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const room = "scripts/expression/room/";
const require = createRequire(import.meta.url);

export async function buildHost(target, reality = false) {
  const out = resolve(target);
  const files = new Map();
  function include(name, file = join(root, name)) {
    if (name.includes("..") || !lstatSync(file).isFile() || realpathSync(file) !== file)
      throw Error("Unexpected host input: " + name);
    files.set(name, file);
  }

  // Follow the actual code graph, not a recursive copy of local working files.
  // Preserve source paths: the publisher still compiles the owner's shelf and
  // optional instrument locally, and supports hot updates without a rebuild.
  const entries = ["start.mjs","client/boot.mjs","client/room.css","client/camera.mjs",
    "rig/entry.mjs","scene/entry.mjs","client/resident.mjs","client/resident.css"].map(p=>room+p);
  if (reality) entries.push("packages/ema-real-world/dist/host.js");
  const {metafile} = await build({
    absWorkingDir:root, entryPoints:entries, bundle:true, write:false, metafile:true,
    platform:"node", format:"esm", outdir:"dist", external:["esbuild","three","*.local.bin"],
    logLevel:"silent",
  });
  for (const name of Object.keys(metafile.inputs)) {
    if (name===room+"rig/style.json" || name===room+"client/tuning.json") { include(name); continue; }
    if (!/^(?:scripts\/expression\/room\/|packages\/(?:ema\/src\/|ema-real-world\/dist\/|ema-world-room\/workbenches\/room\/ui\/))[\w/.-]+\.(?:m?js|ts|css)$/.test(name))
      throw Error("Unapproved host input: " + name);
    include(name);
  }
  for (const item of ["client/index.html","client/resident.html","client/tuning.json"]) include(room+item);
  const deps = (id, dir, names) => {
    for (const name of names) include("node_modules/"+id+"/"+name, join(dir,name));
  };
  const esbuild = require.resolve("esbuild");
  const native = "@esbuild/"+process.platform+"-"+process.arch;
  const resolveBinary = createRequire(esbuild).resolve;
  deps("esbuild", resolve(dirname(esbuild),".."), ["lib/main.js","package.json","LICENSE.md"]);
  deps(native, dirname(resolveBinary(native+"/package.json")),
    ["package.json",process.platform==="win32"?"esbuild.exe":"bin/esbuild"]);
  deps("three", resolve(dirname(require.resolve("three")),".."), ["package.json","LICENSE",
    "examples/jsm/loaders/FBXLoader.js","examples/jsm/libs/fflate.module.js",
    "examples/jsm/curves/NURBSCurve.js","examples/jsm/curves/NURBSUtils.js",
    "build/three.module.js","build/three.core.js","build/three.module.min.js","build/three.core.min.js"]);

  mkdirSync(out, {mode:0o700}); // fresh release only; never overlay an active host
  writeFileSync(join(out,"package.json"), '{"private":true,"type":"module"}\n', {flag:"wx"});
  for (const [name,file] of files) {
    const to=join(out,name);
    mkdirSync(dirname(to),{recursive:true,mode:0o700});
    copyFileSync(file,to,constants.COPYFILE_EXCL);
  }
  const entry=join(out,room,"start.mjs");
  const ready=execFileSync(process.execPath, [entry,"--check"], {
    env:{SystemRoot:process.env.SystemRoot,PATH:"",ELECTRON_RUN_AS_NODE:"1"},
    cwd:dirname(entry),windowsHide:true,encoding:"utf8",timeout:35000,
  });
  if (!ready.startsWith("Room build OK")) throw Error("Incomplete host");
  return entry;
}

if (import.meta.main) {
  if (!process.argv[2] || process.argv.length>4 || (process.argv[3] && process.argv[3]!=="--real-world"))
    throw Error("usage: build-host.mjs NEW_RELEASE_DIRECTORY [--real-world]");
  await buildHost(process.argv[2],process.argv[3]==="--real-world");
}
