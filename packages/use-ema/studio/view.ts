import type { StudioView } from "../workbenches/ema/ui/view.js";

export let studioView: StudioView;

export async function mount() {
  studioView = (await import(new URL("./studio.js", document.baseURI).href)).mountStudio();
}
