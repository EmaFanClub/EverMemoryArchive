// A closed set of source entrypoints, not a recursive copy of a resident's
// directory. Credentials, grants, state, assets and tests are not build inputs.
import { build } from "esbuild";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync, readFileSync, writeFileSync, lstatSync } from "node:fs";

const base=fileURLToPath(new URL(".",import.meta.url));
const life=join(base,"life");
const contracts=["life-continuity","semantic-memory","world-attention","vision"];
// Avoid an extra top-level alias: a CLI may already use "req" for its input.
const banner={js:'const require=process.getBuiltinModule("node:module").createRequire(import.meta.url);'};

// Life always runs in UseEma. Optional read/interaction clients do not start a clock.
export async function assemble(output, { tools = false } = {}) {
  const adapter = join(base, "../../use-ema/life");
  const root=resolve(output), outdir=join(root,"life");
  // Never overwrite a running installation, including a partially built one.
  mkdirSync(root,{mode:0o700});
  mkdirSync(outdir);
  const options={outdir,outExtension:{".js":".mjs"},platform:"node",target:"node24",format:"esm",bundle:true,banner};
  function project(folder,file) {
    const f=join(folder,file);
    if (!lstatSync(f).isFile()) throw Error("Expected a source file: "+file);
    // The decision adapter discovers these pinned contracts relative to
    // itself. No TS loader in an installed package, including node_modules.
    const data=readFileSync(f,"utf8").replaceAll("../../src/cognition/life-continuity.ts","./life-continuity.mjs").replace("../../ema/runtime/life/life-frame.mjs","./life-frame.mjs").replace(/(life-continuity|semantic-memory|world-attention|vision)\.ts(["'])/g,"$1.mjs$2");
    writeFileSync(join(outdir,file),data,{flag:"wx"});
  }
  for (const file of ["semantic.mjs","life-frame.mjs"]) project(life,file);
  for (const file of ["turn.mjs","private-route.mjs"]) project(adapter,file);
  const entries=Object.fromEntries(contracts.map(k=>[k,join(base,"../src/cognition",k+".ts")]));
  entries["eye-world"]=join(base,"../src/worlds/hd0-vision.ts");
  await build({...options,entryPoints:entries});
  await build({...options,entryPoints:{managed:join(life,"managed.mjs"),engine:join(adapter,"engine.mjs")},minify:true,keepNames:true});
  if (tools) {
    await build({...options,entryPoints:{offline:join(base,"tests/offline.mjs")}});
    const clients={owner:"owner",feed:"feed",trajectory:"trajectory",inbox:"inbox",
      "ema-observer":"observer-entry",lens:"lens"};
    await build({...options,entryPoints:Object.fromEntries(Object.entries(clients).map(([key,value])=>
      [key,join(life,value+".mjs")]))});
    const { buildScreen }=await import("../../use-ema/scripts/build-screen.mjs");
    await buildScreen(join(outdir,"screen.mjs"));
  }
  return root;
}

if (import.meta.main) {
  if (process.argv.length !== 3) throw Error("usage: build-life.mjs NEW_DIRECTORY");
  await assemble(process.argv[2]);
}
