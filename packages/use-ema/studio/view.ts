import type { StudioActions, StudioView } from "../workbenches/ema/ui/view.js";

export let studioView: StudioView;

export async function mount(actions: StudioActions) {
  studioView = (await import(new URL("./studio.js", document.baseURI).href)).mountStudio(actions);
}
