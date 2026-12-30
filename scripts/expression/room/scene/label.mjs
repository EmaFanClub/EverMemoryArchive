// Node fixtures use the original resident. The browser receives only a display name.
export let residentLabel = typeof __HD0_LABEL__ === "string" ? __HD0_LABEL__ : "鱼鱼";
// A local room can acquire its first chat partner without replacing the frame.
export function setResidentLabel(name) { residentLabel=name; }
