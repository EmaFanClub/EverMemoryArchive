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

// Non-interactive SSH sessions do not read the login shell profile. All
// interpolated words come from resolveIdentity, never from a client request.
export function residentNode(active=false) {
  if (local) throw Error("Local Room has no SSH host");
  const {service}=residentIdentity;
  const check=active ? 'systemctl --user is-active --quiet '+service+'.service && ' : '';
  return 'cd "$HOME/.local/share/'+service+'/current" && '+check+
    'for bin in /opt/node/node-v24.*/bin; do if [ -x "$bin/node" ]; then PATH="$bin:$PATH"; fi; done && '+
    'PATH="$HOME/.local/bin:$HOME/.penguin/data/bin:$PATH" EMA_EXPECTED_SERVICE='+service+' node --no-warnings life/';
}
