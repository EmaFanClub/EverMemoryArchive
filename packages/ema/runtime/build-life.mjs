// Source-only, explicit projection. Never copy a state directory, bindings,
// reader cache, personal model, connector config or even a local piano bank.
import {build} from "esbuild";
import {fileURLToPath} from "node:url";
import {join, resolve} from "node:path";
import {mkdirSync,readFileSync,writeFileSync,lstatSync} from "node:fs";

const base=fileURLToPath(new URL(".",import.meta.url));
const owner=`ambient.py association.py contact.py continuity.py course.py device_session.py dwelling.py
energy.py eyes.py feed.py habitat.py identity.py keeper.py kernel.py kernel.mjs home_state.py world_state.py life-frame.mjs lingering.py
media_access.py owner.py perception.py private_route.py rank.mjs reflection.py
review_store.py semantic.mjs service.py trajectory.py world_attention.py`.trim().split(/\s+/);
const contracts=["life-continuity","semantic-memory","world-attention","vision"];

export async function assemble(output,adapter,{managed=false}={}){
  const root=resolve(output);
  // Refuse reuse: in particular this command is never an in-place upgrade.
  mkdirSync(root,{mode:0o700});
  mkdirSync(join(root,"life"));
  function project(folder,file,target="life/"+file){
    const f=join(folder,file);
    if(!lstatSync(f).isFile())throw Error("Not a regular input: "+file);
    // Node refuses native TS execution under node_modules. Installed images
    // reference the compiled contracts; the development image stays unchanged.
    const data=managed && file.endsWith(".mjs")
      ? readFileSync(f,"utf8").replace(/(life-continuity|semantic-memory|world-attention|vision)\.ts"/g,'$1.mjs"').replace("'./vision.ts'","'./vision.mjs'")
      : readFileSync(f);
    writeFileSync(join(root,target),data,{flag:"wx"});
  }
  if(managed){
    // No system interpreter, service image or private connector in the plugin.
    for(const file of ["semantic.mjs","life-frame.mjs"])project(join(base,"life"),file);
    project(resolve(adapter),"turn.mjs");
    // Optional adapter, isolated from the plugin entry and loaded only on enrolment.
    await build({entryPoints:[join(resolve(adapter),"engine.mjs")],
      outfile:join(root,"life/engine.mjs"),platform:"node",target:"node24",format:"esm",bundle:true,
      minify:true,keepNames:true,banner:{js:'import {createRequire as req} from "node:module";const require=req(import.meta.url);'}});

    await build({entryPoints:contracts.map(stem=>join(base,"../src/cognition",stem+".ts")),
      outdir:join(root,"life"),outExtension:{".js":".mjs"},bundle:true,platform:"node",format:"esm",target:"node24"});
    project(join(base,"../src/worlds"),"hd0-vision.ts","life/eye-world.mjs");
    return root;
  }
  mkdirSync(join(root,"scripts"));
  for(const file of owner)project(join(base,"life"),file);
  await build({entryPoints:[join(base,"../src/life-kernel.ts")],
    outfile:join(root,"life/life-kernel.mjs"),bundle:true,platform:"node",format:"esm",target:"node24"});
  for(const file of ["room.py","library_world.py"])project(join(base,"scripts"),file,"scripts/"+file);
  for(const stem of contracts)project(join(base,"../src/cognition"),stem+".ts");
  project(join(base,"../src/worlds"),"hd0-vision.ts","life/eye-world.mjs");
  // Adapter selection is an explicit composition step, not an SDK dependency.
  if(adapter)for(const file of ["plan.mjs","turn.mjs","private-route.mjs"])project(resolve(adapter),file);
  await build({entryPoints:[join(base,"life/observer-entry.mjs")],
    outfile:join(root,"life/ema-observer.mjs"),bundle:true,platform:"node",
    format:"esm",target:"node22",logLevel:"silent"});
  return root;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  if(!process.argv[2]||process.argv.length>4)throw Error("usage: build-life.mjs NEW_DIRECTORY [ADAPTER_DIRECTORY]");
  await assemble(process.argv[2],process.argv[3]);
}
