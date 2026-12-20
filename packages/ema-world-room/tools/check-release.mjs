import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname, resolve, relative, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
const root=realpathSync(dirname(fileURLToPath(new URL("../package.json",import.meta.url))));
const manifest=JSON.parse(readFileSync(resolve(root,"package.json")));
// Penguin ignores contributions whose name differs from the folder basename.
const table=JSON.parse(readFileSync(resolve(root,"ifaces.json")));
const entries=table.modules.EmaRoomPlugin.contributes["PluginLibraryModule.workbenches"];
if (!entries.length) throw Error("No registered room");
for (const {name,path} of entries) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(name) ||
      path!=="workbenches/"+name ||
      !manifest.files.includes(path+"/package.json") || !manifest.files.includes(path+"/ui/index.html"))
    throw Error("Penguin will ignore the workbench: "+name);
}
let total=0;
for (const path of manifest.files) {
  const file=resolve(root,path);
  const rel=relative(root,realpathSync(file));
  const stat=lstatSync(file);
  if (!stat.isFile() || rel.startsWith("..") || isAbsolute(rel) || rel.replaceAll("\\","/")!==path ||
      !/(?:\.(?:ts|js|mjs|css|json|md|svg|html)|\/LICENSE)$/.test(path) ||
      /(?:^|[./_-])(?:snow|private|local|sessions?|shelf|fixtures?)(?:[./_-]|$)/i.test(path))
    throw Error("Non-release file: "+path);
  const data=readFileSync(file,"utf8");
  if (data.includes("\0") || /snow\.bin|snow-texture\/|\.local\.bin|[A-Z]:[\\/]+Users[\\/]|\.ema-(?:avatar|room)["']:\s*["']?[A-Za-z0-9+/]{40}|;base64,[A-Za-z0-9+/]{2000}|BEGIN [A-Z ]*PRIVATE KEY/i.test(data))
    throw Error("Review private input in "+path);
  total+=stat.size;
}
if (total>8*1024*1024) throw Error("Review app size before packing");
console.log("Verified "+manifest.files.length+" explicit app files, "+total+" bytes; assets excluded");
