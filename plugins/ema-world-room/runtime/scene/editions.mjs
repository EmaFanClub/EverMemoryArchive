import { editions } from "./rehearsal-editions.mjs";
export { editions, retired } from "./rehearsal-editions.mjs";
export const catalog = editions[0]?.digest ? editions[0].version : 0;
export const volume = (id) => (Number.isInteger(id) && editions[id] ? editions[id] : editions[0]);
export const spreadCount = (id) => Math.ceil(volume(id).paper.length / 2);
