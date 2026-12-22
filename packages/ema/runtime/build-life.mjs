// A closed set of source entrypoints, not a recursive copy of a resident's
// directory. Credentials, grants, state, assets and tests are not build inputs.
import { build } from "esbuild";
import { join, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync, readFileSync, writeFileSync, lstatSync } from "node:fs";

const base=fileURLToPath(new URL(".",import.meta.url));
const life=join(base,"life");
const contracts=["life-continuity","semantic-memory","world-attention","vision"];
// Avoid an extra top-level alias: a CLI may already use "req" for its input.
const banner={js:'const require=process.getBuiltinModule("node:module").createRequire(import.meta.url);'};

export async function assemble(output,adapter,{managed=false}={}) {
  const root=resolve(output), outdir=join(root,"life");
  // Never overwrite a running installation, including a partially built one.
  mkdirSync(root,{mode:0o700});
  mkdirSync(outdir);
  const options={outdir,outExtension:{".js":".mjs"},platform:"node",target:"node24",format:"esm",bundle:true,banner};
  if (adapter) {
    function project(folder,file) {
      const f=join(folder,file);
      if (!lstatSync(f).isFile()) throw Error("Expected a source file: "+file);
      // The decision adapter discovers these pinned contracts relative to
      // itself. No TS loader in an installed package, including node_modules.
      const data=readFileSync(f,"utf8").replaceAll("../../src/cognition/life-continuity.ts","./life-continuity.mjs").replace("../../ema/runtime/life/life-frame.mjs","./life-frame.mjs").replace(/(life-continuity|semantic-memory|world-attention|vision)\.ts(["'])/g,"$1.mjs$2");
      writeFileSync(join(outdir,file),data,{flag:"wx"});
    }
    for (const file of ["semantic.mjs","life-frame.mjs"]) project(life,file);
    for (const file of ["turn.mjs","private-route.mjs"]) project(resolve(adapter),file);
    if (!managed) {
      project(resolve(adapter),"plan.mjs");
      project(resolve(adapter),"private-route-cli.mjs");
    }
    const entries=Object.fromEntries(contracts.map(k=>[k,join(base,"../src/cognition",k+".ts")]));
    entries["eye-world"]=join(base,"../src/worlds/hd0-vision.ts");
    await build({...options,entryPoints:entries});
  }
  if (managed) {
    if (!adapter) throw Error("Managed Life needs a decision adapter");
    await build({...options,entryPoints:{managed:join(life,"managed.mjs"),engine:join(resolve(adapter),"engine.mjs")},minify:true,keepNames:true});
  } else {
    // CLI entrypoints retain independent import.meta.main checks.
    const entries={service:"standalone",owner:"owner",feed:"feed",trajectory:"trajectory",
      inbox:"inbox","ema-observer":"observer-entry"};
    if (adapter) entries.lens="lens";
    await build({...options,entryPoints:Object.fromEntries(Object.entries(entries).map(([key,value])=>
      [key,join(life,value+".mjs")]))});
    // The Room screen is a host-specific bridge, not a script discovered
    // in an arbitrary adapter directory or a capability of the managed host.
    if (adapter && relative(join(base,"../../use-ema/life"),resolve(adapter))==="") {
      const { buildScreen }=await import("../../use-ema/scripts/build-screen.mjs");
      await buildScreen(join(outdir,"screen.mjs"));
    }
  }
  return root;
}

if (import.meta.main) {
  if (!process.argv[2] || process.argv.length>4) throw Error("usage: build-life.mjs NEW_DIRECTORY [ADAPTER_DIRECTORY]");
  await assemble(process.argv[2],process.argv[3]);
}
