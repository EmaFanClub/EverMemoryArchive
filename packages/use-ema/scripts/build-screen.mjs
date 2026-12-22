// Produce a relocatable single-file adapter. No installed plugin rebuild.
import { build } from "esbuild";
import { isBuiltin } from "node:module";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { writeFileSync } from "node:fs";

const root=fileURLToPath(new URL("../",import.meta.url));
export async function buildScreen(output) {
  const built=await build({
    absWorkingDir:root,entryPoints:["life/screen.mjs"],platform:"node",format:"esm",
    bundle:true,target:"node24",treeShaking:true,write:false,metafile:true,
    plugins:[{name:"narrow-actor-api",setup(api){
      api.onResolve({filter:/^@prism-shadow\/EverMemoryArchive$/},()=>({path:"actor",namespace:"ema"}));
      api.onLoad({filter:/.*/,namespace:"ema"},()=>({resolveDir:root,contents:
        "export * from '../ema/src/cognition/actor-turn.ts';export * from '../ema/src/world-state.ts';"}));
    }}]
  });
  const [meta]=Object.values(built.metafile.outputs);
  if(built.outputFiles.length!==1 || meta.exports.join()!=="screen" ||
     meta.imports.some(i=>!i.external||!isBuiltin(i.path)))throw Error("unexpected screen dependency");
  writeFileSync(resolve(output),built.outputFiles[0].contents,{flag:"wx",mode:0o600});
}

if(import.meta.main) {
  if(process.argv.length!==3)throw Error("usage: build-screen.mjs NEW_FILE");
  await buildScreen(process.argv[2]);
}
