import { weatherNames } from "./real-world.mjs";

// Transient visual projection only. Nothing in the provider, climate or
// activity pipeline should consume the debug feed.
export const debugWindow = () => typeof location === "undefined" || location.hash === "#debug";

export function setWindowPreview(state, next) {
  if (next === null) {
    delete state.windowPreview;
    delete state.previewCurtains;
    return true;
  }
  if (
    !debugWindow() ||
    state.rehearsal ||
    typeof next?.time !== "string" ||
    !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(next.time) ||
    typeof next.condition !== "string" ||
    !Object.hasOwn(weatherNames, next.condition)
  )
    return false;
  state.windowPreview = {
    time: { time: next.time },
    weather: { condition: next.condition, source: "preview" },
  };
  return true;
}
const waiting=Object.freeze({live:true});
export function windowDisplay(state) {
  if (state.rehearsal) return undefined;
  if (debugWindow() && state.windowPreview) return state.windowPreview;
  const data=state.realWorld?.data;
  return state.house && !data?.time && !data?.weather ? waiting : data;
}
