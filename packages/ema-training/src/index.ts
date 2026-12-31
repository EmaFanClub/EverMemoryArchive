/**
 * @prism-shadow/ema - Training Subsystem Exports (RFC-0003 / RFC-0004 / RFC-0005)
 */

export {
  type WashDatasetOptions, isTargetSpeaker, extractChapterFromSceneId, formatInputLine,
  formatTargetActionLines, washGalgameScript, loadGalgameDataset,
} from "./dataset.js";
export * from "./persona-toml.js";
export * from "./unified-cli.js";
export { EmaPersonaTrainer, type TrainerConfig } from "./trainer.js";
export { runModelAndThinkingAblation, type RunAblationOptions } from "./ablation.js";
export * from "./im-benchmark.js";
