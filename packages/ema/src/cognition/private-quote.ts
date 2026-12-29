/** Compare individual source fields, never a concatenation of adjacent lines.
 * Callers decide whether a short utterance is eligible for this check. */
export function copies(text:unknown, value:unknown):boolean {
  if (typeof text!=="string") return false;
  const chars=Array.from(text), excerpts:string[]=[];
  for (let i=0; i+8<=chars.length; i++) excerpts.push(chars.slice(i,i+8).join(""));
  const values=[value], seen=new WeakSet<object>();
  while (values.length) {
    const source=values.pop();
    if (typeof source==="string") {
      if (source.includes(text) || (text.includes(source) && Array.from(source).length>=4) ||
          excerpts.some(part=>source.includes(part))) return true;
    } else if (source && typeof source==="object" && !seen.has(source)) {
      seen.add(source);
      for (const child of Object.values(source)) values.push(child);
    }
  }
  return false;
}
