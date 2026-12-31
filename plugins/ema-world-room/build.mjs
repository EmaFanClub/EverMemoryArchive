// Build only the browser graph. No development server, scene, saved shelf,
// keys, runtime credentials or actor paths are build inputs.
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { HD0_SOURCE } from "../ema-world-room-hd0/src/source.ts";
import { acquireNotices } from "../ema-world-room-hd0/notices.mjs";

const here=dirname(fileURLToPath(import.meta.url));
const ui=join(here,"workbenches/room/ui");
const src=join(here,"runtime");
const out=join(ui,"dist/hd0");
mkdirSync(join(out,"vendor"),{recursive:true});
const browserOnly = {name:"room-browser",setup(api) {
  api.onLoad({filter:/[\\/]ema-world-room-hd0[\\/](runtime|resident)[\\/]/},({path})=>{
    throw Error("Unexpected room build input: "+path);
  });
}};
const web = {target:"es2022",platform:"browser",bundle:true,format:"esm",charset:"utf8",minify:true};
const vendor = dir => ({name:"room-three",setup(api) {
  api.onResolve({filter:/^three$/},()=>({path:dir+"/vendor/three.module.min.js",external:true}));
}});
const menu=await build({...web,entryPoints:[join(ui,"app.mjs")],outdir:join(ui,"dist"),write:false,
  define:{__HD0_SOURCE__:JSON.stringify(HD0_SOURCE)},
  splitting:true,chunkNames:"[name]",plugins:[browserOnly,vendor("./hd0")]});
for (const file of menu.outputFiles) {
  writeFileSync(file.path,basename(file.path)==="acquire.js" ? acquireNotices+"\n"+file.text : file.contents);
}
const three = dirname(fileURLToPath(import.meta.resolve("three")));
for (const file of ["three.module.min.js","three.core.min.js","../LICENSE"]) {
  copyFileSync(join(three,file),join(out,"vendor",basename(file)));
}
function replace(text,from,to) {
  if(!text.includes(from)) throw Error("Room shell changed: "+from);
  return text.replace(from,to);
}
const read = path=>readFileSync(join(src,path),"utf8");
const stamp = data=>createHash("sha256").update(data).digest("hex").slice(0,18);
const graph = await build({
  ...web,
  absWorkingDir:src,write:false,metafile:true,outdir:"dist",
  entryPoints:{boot:"client/boot.mjs",room:"client/room.css",behavior:"scene/entry.mjs",rig:"rig/entry.mjs",camera:"client/camera.mjs"},
  outExtension:{".js":".mjs"},
  define:{__HD0_LABEL__:"document.documentElement.dataset.label",__HD0_SPINES__:"11"},
  plugins:[browserOnly,vendor("."),{name:"packaged-room",setup(api){
    // The standalone client cannot request a developer skin as a fallback.
    api.onLoad({filter:/[\\/]rig[\\/]avatar\.mjs$/},()=>({
      contents:'function absent(){throw Error("请在入口选择外观包")} export {absent as decode,absent as snow,absent as loadSnow};',
    }));
    // Exclude the optional sampled bank even on a developer checkout.
    api.onLoad({filter:/[\\/]scene[\\/]grand\.mjs$/},()=>{
      const code=read("scene/grand.mjs");
      const start=code.indexOf("async function localKeys()"), end=code.indexOf("function strike(");
      if(start<0 || end<start) throw Error("Review local piano inputs");
      return {contents:code.slice(0,start)+"async function localKeys(){}\n"+code.slice(end)};
    });
    // No development stories, private shelf or external book texts in the app.
    api.onLoad({filter:/[\\/]rehearsal-editions\.mjs$/},()=>({
      contents:'export const retired=[], editions=Array.from({length:11},(_,id)=>({id,title:"空白册 "+(id+1),blurb:"尚未装入读本",color:"#778fa7",paper:[["尚未装入读本"],[""]],version:id+1}));',
    }));
  }}],
});
for (const input of Object.keys(graph.metafile.inputs)) {
  if (!/\.(?:ts|css|mjs|js|json)$/.test(input) || /(?:\.local\.|[\\/]resident[\\/]life[\\/]|[\\/]ema[\\/]runtime[\\/]|[\\/]use-ema[\\/]life[\\/]|[\\/](?:tests|fixtures)[\\/])/.test(input))
    throw Error("Unexpected room build input: "+input);
}
const revs={};
for (const file of graph.outputFiles) {
  const name=basename(file.path);
  writeFileSync(join(out,name),file.contents);
  if(name!=="boot.mjs") revs[name]=stamp(file.contents);
}
const tuning=read("client/tuning.json");
JSON.parse(tuning);
writeFileSync(join(out,"tuning.json"),tuning);
revs["tuning.json"]=stamp(tuning);
const revision={seq:stamp(JSON.stringify(revs)),revs};
let shell=read("client/index.html");
shell=replace(shell,'<html lang="zh-CN">','<html lang="zh-CN" data-together data-studio-chat>');
shell=replace(shell,'src="boot.mjs"','src="entry.js"');
shell=replace(shell,"SNOW &nbsp; × &nbsp; ASTRA","EMA · ROOMS");
shell=shell.replaceAll("HD0 和两只 Snow","房间与两份外观").replaceAll("Astra","EMA");
writeFileSync(join(out,"index.html"),shell);
await build({...web,entryPoints:[join(ui,"hd0-entry.mjs")],outfile:join(out,"entry.js"),
  plugins:[browserOnly],external:["./boot.mjs"],define:{__ROOM_REVISION__:JSON.stringify(revision)}});
console.log("EMA Rooms: "+Object.keys(graph.metafile.inputs).length+" runtime inputs; no asset directories copied");
