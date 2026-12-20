// Export only the authored pocket books. Never use a --book replacement, an
// asset directory, a browser's save, someone's library or a live reading session.
import { editions } from "../scene/editions.mjs";
const published = [2723055388,485022695,437728374,739049302,3731383338,2662951755,3616532374,2050612207,4024571233,285150216,1508367873];
if (editions.length !== published.length || editions.some((b,i)=>b.id!==i || b.version!==published[i]))
  throw Error("Unreviewed edition. Do not export.");
process.stdout.write(JSON.stringify(editions.map(({id,title,blurb,paper,version})=>({id,title,blurb,paper,version})))+"\n");
