// Shared whitelist for the SSH pipe and renderer. No titles or filenames on the wire.
export const placeLabel = Object.freeze({
  sofaWindow:"沙发靠窗", sofaInner:"沙发内侧", desk:"书桌前", bed:"床边",
  shelf:"书架前", table:"茶几旁", night:"床头柜旁",
});
const integer=(n,lo,hi)=>Number.isSafeInteger(n)&&n>=lo&&n<=hi;
// The server checks the wire capacity; a compiled room also rejects retired slots.
const limit = typeof __HD0_SPINES__ === "number" ? __HD0_SPINES__ : 11;
const id=n=>integer(n,0,limit-1);
export function readHabitat(h){
  if(h?.v!==1 || typeof h.at!=="string" || !Object.hasOwn(placeLabel,h.at) ||
    !integer(h.revision,0,Number.MAX_SAFE_INTEGER) || typeof h.vase!=="boolean")return null;
  const {at,revision,hand,version,page,vase}=h;
  if(hand===null ? page!==null||version!==null :
    !id(hand)||!integer(version,0,0xffffffff)||!integer(page,1,64))return null;
  const bins={},seen=new Set([hand]);
  for(const [name,n] of [["table",11],["night",1],["tray",3]]){
    const pile=h.bins?.[name];
    if(!Array.isArray(pile)||pile.length>n)return null;
    for(const i of pile){if(!id(i)||seen.has(i))return null;seen.add(i);}
    bins[name]=[...pile];
  }
  if(h.layout!==undefined){
    const row=h.bins.sofa;
    if(!integer(h.layout,0,Number.MAX_SAFE_INTEGER)||!Array.isArray(row)||row.length>1||
      row.some(i=>!id(i)||seen.has(i)))return null;
    bins.sofa=[...row];
  }
  return {v:1,at,revision,hand,version,page,vase,bins,...(h.layout===undefined?{}:{layout:h.layout})};
}
