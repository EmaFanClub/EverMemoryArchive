import {readHabitat as project} from "../../../../packages/ema/src/worlds/hd0-view.ts";
export {placeLabel} from "../../../../packages/ema/src/worlds/hd0-view.ts";
// A compiled room also rejects retired slots.
const limit=typeof __HD0_SPINES__==="number"?__HD0_SPINES__:11;
export const readHabitat=h=>project(h,limit);
