// Public display/service identifiers only. No persona directory, grants or account mapping.
const bindings = Object.freeze({
  "sakana-kawaii": { service:"ema-sakana-life", label:"鱼鱼" },
  aoi_rei: { service:"ema-aoi-rei-life", label:"苍星怜" }
});

// Local launch policy only. Neither a room client nor generated text selects a
// process, a persona, or a memory directory. Unknown deployments must stop.
export function resolveIdentity(id = "sakana-kawaii") {
  if (typeof id !== "string" || !Object.hasOwn(bindings,id)) throw Error("Unknown resident");
  const {service,label}=bindings[id];
  if(!/^[a-z][a-z0-9_-]+$/.test(id) || !/^ema-[a-z0-9-]+-life$/.test(service)
    || !/^[\p{L}\p{N} ·]{1,32}$/u.test(label)) throw Error("Invalid resident");
  return Object.freeze({id,service,label});
}
const local=process.connected && process.env.EMA_ROOM_LOCAL==="1";
const actor=process.env.EMA_ROOM_ACTOR;
if(local && (!actor || !/^[a-zA-Z0-9_-]{1,80}$/.test(actor))) throw Error("Unknown resident");
export const residentIdentity=local ? Object.freeze({id:actor,label:bindings[actor]?.label??actor}) : resolveIdentity(actor);

// Book moves only probe the greeting. The read-only viewer keeps that same
// socket: the writer projects the frame and a closed stream revokes it.
const probe=String.raw`const fs=require("node:fs");
const actor=process.argv[1],service=process.env.EMA_EXPECTED_SERVICE;
const base=process.env.HOME+"/.local/share/"+service,home=base+"/state",path=home+"/books.sock";
const fail=()=>process.exit(1);
function read(name,max){
  const file=base+"/current/life/"+name,stat=fs.lstatSync(file);
  if(!stat.isFile() || stat.nlink!==1 || stat.size>max) fail();
  return fs.readFileSync(file,"utf8");
}
function check(){
  const dir=fs.lstatSync(home), sock=fs.lstatSync(path);
  if(fs.realpathSync(home)!==home || !dir.isDirectory() || !sock.isSocket() ||
     [dir,sock].some(s=>s.uid!==process.getuid() || s.mode&0o077)) fail();
  if(actor) {
    if(read("installed-resident",128).trim()!==actor) fail();
    const entry=JSON.parse(read("identities.json",1048576))[actor];
    if(entry?.service!==service || typeof entry.root!=="string" ||
       !/^[a-z0-9_-]+(?:\/[a-z0-9_-]+)+$/.test(entry.root) || !entry.root.endsWith("/"+actor)) fail();
  }
  return sock;
}
const opened=check(),timer=setTimeout(fail,2000);
let banner="";
const peer=require("node:net").createConnection(path).once("error",fail).once("close",fail);
peer.on("data",function greet(part){
  banner+=part;
  if(!"book-v1\n".startsWith(banner)) fail();
  if(banner!=="book-v1\n") return;
  if(!actor) return process.exit(0);
  clearTimeout(timer);
  setTimeout(fail,86400000);
  peer.off("data",greet).on("data",chunk=>{
    const current=check();
    if(current.ino!==opened.ino || current.dev!==opened.dev || !process.stdout.write(chunk)) fail();
  });
  peer.write(JSON.stringify({op:"watch",monitor:process.argv[2]==="monitor"})+"\n");
});`;

// Non-interactive SSH sessions do not read the login shell profile. All
// interpolated words come from resolveIdentity, never from a client request.
function remote() {
  if (local) throw Error("Local Room has no SSH host");
  const {service}=residentIdentity;
  return 'cd "$HOME/.local/share/'+service+'/current" && '+
    'for bin in /opt/node/node-v24.*/bin; do if [ -x "$bin/node" ]; then PATH="$bin:$PATH"; fi; done && '+
    'export PATH="$HOME/.local/bin:$HOME/.penguin/data/bin:$PATH" EMA_EXPECTED_SERVICE='+service+' && ';
}
export function residentNode(active=false) {
  return remote()+(active ? `node --no-warnings -e '${probe}' && ` : '')+'node --no-warnings life/';
}
export function residentFeed(monitor) {
  return remote()+`node --no-warnings -e '${probe}' ${residentIdentity.id}${monitor===true?" monitor":""}`;
}
