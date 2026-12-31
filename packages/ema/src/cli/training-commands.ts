/**
 * @prism-shadow/EverMemoryArchive - Training, Persona, Eval, Compact & Dream CLI Subcommands
 */

import fs from "node:fs";
import path from "node:path";
import { EmaMemoryCompactor } from "@prism-shadow/ema-training/compactor.js";
import { loadOrCreateCognitiveState } from "@prism-shadow/ema-persona/state.js";
import { EmaDreamEngine, startParallelRouteSessionConsolidator } from "@prism-shadow/ema-training/dreamer.js";
import { loadExternalPersonaSeed } from "@prism-shadow/ema-training/student.js";
import {
  EmaPersonaTrainer,
  loadGalgameDataset,
  loadUnifiedTomlConfig,
  managePersonaFromConfig,
  runHeldOutImComparison,
  trainFromConfig,
  washDatasetFromConfig,
} from "@prism-shadow/ema-training";

export async function runWashCliCommand(args: string[]): Promise<void> {
  let configPath = "";
  let promptText = "";
  let outPath = "";
  const positional: string[] = [];

  for (let i = 1; i < args.length; i++) {
    if ((args[i] === "--config" || args[i] === "-c") && i + 1 < args.length) {
      configPath = args[++i];
    } else if ((args[i] === "--prompt" || args[i] === "-p") && i + 1 < args.length) {
      promptText = args[++i];
    } else if (args[i] === "--out" && i + 1 < args.length) {
      outPath = args[++i];
    } else if (!args[i].startsWith("-")) {
      positional.push(args[i]);
    }
  }

  if (!configPath && positional.length > 0) configPath = positional[0];
  if (!promptText && positional.length > 1) promptText = positional.slice(1).join(" ");

  if (!configPath) {
    console.error(
      'Error: Missing --config <persona.toml>. Example: ema wash --config personas/sakana-kawaii/persona.toml --prompt "清洗日常与自主意识剧本"',
    );
    process.exitCode = 1;
    return;
  }

  const res = washDatasetFromConfig({
    configPath,
    prompt: promptText,
    outPath: outPath || undefined,
  });

  console.log(`=== EMA Dataset Washer (Single-TOML) ===`);
  console.log(`Config File:       ${res.configFile}`);
  console.log(`Persona ID:        ${res.personaId} (${res.targetCharacter} <-> ${res.protagonistCharacter})`);
  console.log(`Wash Prompt:       ${res.washPrompt || "(default causal alignment & golden exemplars)"}`);
  console.log(`Washed Scenes:     ${res.totalScenes}`);
  console.log(`Washed Turns:      ${res.totalTurns} (explicit <OS>: ${res.turnsWithExplicitOS})`);
  console.log(`Golden Exemplars:  ${res.goldenExemplarCount}`);
  console.log(`Washed Output:     ${res.washedDatasetPath}`);
}

export async function runPersonaCliCommand(args: string[]): Promise<void> {
  let configPath = "";
  let action: "show" | "sync" | "init" | undefined;
  let promptText = "";
  let appDataDir: string | undefined;
  const positional: string[] = [];

  for (let i = 1; i < args.length; i++) {
    if ((args[i] === "--config" || args[i] === "-c") && i + 1 < args.length) {
      configPath = args[++i];
    } else if ((args[i] === "--prompt" || args[i] === "-p") && i + 1 < args.length) {
      promptText = args[++i];
    } else if (args[i] === "--app-data-dir" && i + 1 < args.length) {
      appDataDir = args[++i];
    } else if (!args[i].startsWith("-")) {
      positional.push(args[i]);
    }
  }

  if (
    positional.length > 0 &&
    (positional[0] === "show" || positional[0] === "sync" || positional[0] === "init")
  ) {
    action = positional.shift() as "show" | "sync" | "init";
  }
  if (!configPath && positional.length > 0) configPath = positional.shift()!;
  if (!promptText && positional.length > 0) promptText = positional.join(" ");

  if (!configPath) {
    console.error(
      "Error: Missing --config <persona.toml>. Example: ema persona --config personas/sakana-kawaii/persona.toml",
    );
    process.exitCode = 1;
    return;
  }

  const res = managePersonaFromConfig({
    configPath,
    action,
    prompt: promptText || undefined,
    appDataDir,
  });

  console.log(`=== EMA Persona Manager (${res.action.toUpperCase()}) ===`);
  console.log(`Config File:       ${res.configFile}`);
  console.log(`Persona ID:        ${res.personaId} (Agent: ${res.agentId})`);
  console.log(`Display Name:      ${res.displayName}`);
  console.log(`Traits / Rules:    ${res.traitCount} traits, ${res.invariantCount} hard invariants`);
  console.log(`Script Chapters:   ${res.chaptersCount} daily + ${res.autonomyChaptersCount} autonomy`);
  console.log(
    `Checkpoint:        ${res.checkpointExists ? `Yes (${res.checkpointVersion || "P_0_0"})` : "Not trained yet"}`,
  );
  console.log(`AGENTS.md Path:    ${res.agentsMdPath}`);
  if (res.syncedAgentPath) {
    console.log(`Synced Agent:      ${res.syncedAgentPath}`);
  }
}

export async function runTrainCliCommand(args: string[]): Promise<void> {
  let configPath = "";
  let promptText = "";
  let scriptPath = "";
  let seedPath = "";
  let outPath = "./ema-persona-checkpoint.json";
  let agentId = "";
  let targetCharacter = "";
  let protagonistCharacter = "";
  let maxScenes: number | undefined;
  let studentModelId = "gemini-3.8-flash";
  let teacherModelId = "gemini-3.8-flash";
  let thinkingLevel: "low" | "medium" | "high" = "medium";
  let noSync = false;
  let appDataDir: string | undefined;
  const positional: string[] = [];

  for (let i = 1; i < args.length; i++) {
    if ((args[i] === "--config" || args[i] === "-c") && i + 1 < args.length) configPath = args[++i];
    else if ((args[i] === "--prompt" || args[i] === "-p") && i + 1 < args.length)
      promptText = args[++i];
    else if (args[i] === "--script" && i + 1 < args.length) scriptPath = args[++i];
    else if (args[i] === "--seed" && i + 1 < args.length) seedPath = args[++i];
    else if (args[i] === "--out" && i + 1 < args.length) outPath = args[++i];
    else if (args[i] === "--agent-id" && i + 1 < args.length) agentId = args[++i];
    else if (args[i] === "--target" && i + 1 < args.length) targetCharacter = args[++i];
    else if (args[i] === "--protagonist" && i + 1 < args.length) protagonistCharacter = args[++i];
    else if (args[i] === "--scenes" && i + 1 < args.length) maxScenes = Number(args[++i]);
    else if (args[i] === "--student-model" && i + 1 < args.length) studentModelId = args[++i];
    else if (args[i] === "--teacher-model" && i + 1 < args.length) teacherModelId = args[++i];
    else if (args[i] === "--thinking" && i + 1 < args.length)
      thinkingLevel = args[++i] as "low" | "medium" | "high";
    else if (args[i] === "--no-sync") noSync = true;
    else if (args[i] === "--app-data-dir" && i + 1 < args.length) appDataDir = args[++i];
    else if (!args[i].startsWith("-")) positional.push(args[i]);
  }

  if (!configPath && !scriptPath && positional.length > 0) {
    configPath = positional[0];
  }
  if (!promptText && positional.length > 1) {
    promptText = positional.slice(1).join(" ");
  }

  if (configPath) {
    console.log(`=== EMA Persona Trainer (Single-TOML) ===`);
    console.log(`Config File: ${path.resolve(configPath)}`);
    if (promptText) {
      console.log(`Prompt:      ${promptText}`);
    }
    const res = await trainFromConfig({
      configPath,
      prompt: promptText || undefined,
      maxScenes,
      syncAgent: noSync ? false : undefined,
      appDataDir,
      onSceneProgress: (r, idx, total) => {
        console.log(
          `[Train ${idx}/${total}] ${r.sceneId} (${r.title}) | ${r.initialMeanScore} -> ${r.finalMeanScore} | P=${r.personalityMutatedTo || r.personalityVersionUsed} | cost=$${r.metrics.costUsd}`,
        );
      },
    });
    console.log(`-----------------------------------------`);
    console.log(
      `Completed ${res.trainedSceneCount} scene(s) | Mean Score: ${res.initialMeanScore} -> ${res.finalMeanScore} | Final P: ${res.finalPersonalityVersion}`,
    );
    console.log(
      `Memory Policy: retained ${res.retainedMemoryCount} peer scene(s), pruned ${res.prunedMemoryCount} rehearsal scene(s)`,
    );
    console.log(`Checkpoint:    ${res.checkpointPath}`);
    console.log(`AGENTS.md:     ${res.agentsMdPath}`);
    if (res.syncedAgentPath) {
      console.log(`Synced Agent:  ${res.syncedAgentPath}`);
    }
    return;
  }

  if (!scriptPath) {
    console.error(
      'Error: --config <persona.toml> is required for `ema train`. Example: ema train --config personas/sakana-kawaii/persona.toml --prompt "强化类人口语自然度"',
    );
    process.exitCode = 1;
    return;
  }

  const effectiveMaxScenes = maxScenes ?? 10;
  const seed = seedPath ? loadExternalPersonaSeed(seedPath) : null;
  const ds = loadGalgameDataset(scriptPath, {
    targetCharacter: targetCharacter || seed?.targetCharacter,
    protagonistCharacter: protagonistCharacter || seed?.protagonistCharacter,
    speakerAliases: seed?.speakerAliases,
    sceneSpeakerOverrides: seed?.sceneSpeakerOverrides,
  });

  const selected = ds.scenes.slice(0, effectiveMaxScenes);
  const trainer = new EmaPersonaTrainer(
    {
      targetCharacter: ds.targetCharacter,
      protagonistCharacter: ds.protagonistCharacter,
      companionAgentId: agentId || "ema_minimal",
      studentModel: { provider: "penguin-go", modelId: studentModelId, thinkingLevel },
      teacherModel: { provider: "penguin-go", modelId: teacherModelId, thinkingLevel: "medium" },
      rsiScoreThreshold: 85,
      maxWindowAttempts: 2,
      studentBatchSize: 12,
      enableReflectionCheck: true,
      syncAgentOnDisk: Boolean(agentId) && !noSync,
    },
    {
      initialPersonality: seed?.personality,
      appDataDir,
    },
  );

  if (!seed?.personality && selected.length > 0) {
    console.log(`[Warmup] Distilling initial P_0_0 for ${ds.targetCharacter}...`);
    await trainer.distillInitialPersonalityFromWarmup(selected.slice(0, 3));
  }

  const counter = { count: 0 };
  const results = [];
  for (const s of selected) {
    const r = await trainer.trainSceneWindow(s, counter);
    results.push(r);
    console.log(
      `[Train] ${s.sceneId} (${s.title}) | ${r.initialMeanScore} -> ${r.finalMeanScore} | P=${trainer.personality.version} | cost=$${r.metrics.costUsd}`,
    );
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(
    outPath,
    JSON.stringify(
      {
        personality: trainer.personality,
        memoryIndex: trainer.memoryIndex,
        results,
      },
      null,
      2,
    ),
    "utf8",
  );
  console.log(`Saved checkpoint to ${outPath}`);
}

export async function runEvalCliCommand(args: string[]): Promise<void> {
  let configPath = "";
  let baselinePath = "";
  let candidatePath = "";
  let baselineLabel = "baseline (v1)";
  let candidateLabel = "candidate (v2)";
  let modelId = "";
  let provider = "";
  let thinkingLevel = "";
  let workerAgentId = "";
  let outMd = "";
  let outJson = "";
  let runPairwiseJudge = false;

  for (let i = 1; i < args.length; i++) {
    if ((args[i] === "--config" || args[i] === "-c") && i + 1 < args.length) configPath = args[++i];
    else if (args[i] === "--baseline" && i + 1 < args.length) baselinePath = args[++i];
    else if (args[i] === "--candidate" && i + 1 < args.length) candidatePath = args[++i];
    else if (args[i] === "--baseline-label" && i + 1 < args.length) baselineLabel = args[++i];
    else if (args[i] === "--candidate-label" && i + 1 < args.length) candidateLabel = args[++i];
    else if (args[i] === "--model" && i + 1 < args.length) modelId = args[++i];
    else if (args[i] === "--provider" && i + 1 < args.length) provider = args[++i];
    else if (args[i] === "--thinking" && i + 1 < args.length) thinkingLevel = args[++i];
    else if (args[i] === "--worker-agent" && i + 1 < args.length) workerAgentId = args[++i];
    else if (args[i] === "--out-md" && i + 1 < args.length) outMd = args[++i];
    else if (args[i] === "--out-json" && i + 1 < args.length) outJson = args[++i];
    else if (args[i] === "--judge") runPairwiseJudge = true;
  }

  const cfg = configPath ? loadUnifiedTomlConfig(configPath) : null;
  if (!candidatePath && cfg) {
    candidatePath = cfg.agentsMdPath;
  }
  if (!baselinePath || !candidatePath) {
    console.error(
      "Error: --baseline <v1/AGENTS.md> and --candidate <v2/AGENTS.md> (or --config <persona.toml>) are required.",
    );
    process.exitCode = 1;
    return;
  }

  const resolvedProvider = provider || cfg?.training.provider || "penguin-go";
  const resolvedModelId = modelId || cfg?.training.studentModel || "gemini-4-hydrogen";
  const resolvedThinking = (thinkingLevel || cfg?.training.studentThinkingLevel || "medium") as
    | "low"
    | "medium"
    | "high";
  const resolvedWorker = workerAgentId || cfg?.training.workerAgentId || "default_agent";

  console.log(`=== EMA Held-Out Multi-Turn IM A/B Eval ===`);
  console.log(`Model:     ${resolvedProvider}/${resolvedModelId}@${resolvedThinking}`);
  console.log(`Worker:    ${resolvedWorker}`);
  console.log(`Baseline:  ${path.resolve(baselinePath)}`);
  console.log(`Candidate: ${path.resolve(candidatePath)}`);

  const res = await runHeldOutImComparison({
    baselinePath,
    candidatePath,
    baselineLabel,
    candidateLabel,
    objectiveEvalConfig: {
      targetCharacter: cfg?.targetCharacter || "大肥鱼",
      protagonistCharacter: cfg?.protagonistCharacter || "主人",
    },
    workerAgentId: resolvedWorker,
    provider: resolvedProvider,
    modelId: resolvedModelId,
    thinkingLevel: resolvedThinking,
    teacherModelId: cfg?.training.teacherModel,
    teacherThinkingLevel: cfg?.training.teacherThinkingLevel,
    runPairwiseJudge,
  });

  if (outMd) {
    fs.mkdirSync(path.dirname(path.resolve(outMd)), { recursive: true });
    fs.writeFileSync(path.resolve(outMd), res.blindTranscriptMarkdown, "utf8");
    console.log(`Saved Markdown report: ${path.resolve(outMd)}`);
  }
  if (outJson) {
    fs.mkdirSync(path.dirname(path.resolve(outJson)), { recursive: true });
    fs.writeFileSync(path.resolve(outJson), JSON.stringify(res, null, 2), "utf8");
    console.log(`Saved JSON report:     ${path.resolve(outJson)}`);
  }
  if (!outMd) {
    console.log("\n" + res.blindTranscriptMarkdown);
  }
}

export async function runCompactCliCommand(args: string[]): Promise<void> {
  let agentId = "aoi_rei";
  let routeSessionId = "";
  let statePath = "";
  let archivePath = "";
  let targetCharacter = "";
  let protagonistCharacter = "Owner";
  let rollupThreshold = 40;
  let modelId = "gemini-3.8-flash";

  for (let i = 1; i < args.length; i++) {
    if ((args[i] === "--agent-id" || args[i] === "--agent") && i + 1 < args.length)
      agentId = args[++i];
    else if ((args[i] === "--route-session" || args[i] === "--session") && i + 1 < args.length)
      routeSessionId = args[++i];
    else if (args[i] === "--state" && i + 1 < args.length) statePath = args[++i];
    else if (args[i] === "--archive" && i + 1 < args.length) archivePath = args[++i];
    else if (args[i] === "--target" && i + 1 < args.length) targetCharacter = args[++i];
    else if (args[i] === "--protagonist" && i + 1 < args.length) protagonistCharacter = args[++i];
    else if (args[i] === "--rollup-threshold" && i + 1 < args.length)
      rollupThreshold = Number(args[++i]);
    else if (args[i] === "--model" && i + 1 < args.length) modelId = args[++i];
  }

  if (!statePath) {
    statePath = path.resolve(process.cwd(), "data", `${agentId}-ema-state.json`);
  }
  if (!archivePath) {
    archivePath = path.resolve(path.dirname(statePath), `${agentId}-memory-archive.sqlite`);
  }

  const state = loadOrCreateCognitiveState({
    statePath,
    archiveDbPath: archivePath,
    agentId,
    companionName: targetCharacter || agentId,
    protagonistName: protagonistCharacter,
  });
  if (state.agentId !== agentId) throw Error("Cognitive state belongs to another actor");

  const compactor = new EmaMemoryCompactor({
    targetCharacter: state.personality.name,
    protagonistCharacter: state.protagonistName,
    model: { provider: "penguin-go", modelId, thinkingLevel: "medium" },
    companionAgentId: agentId,
    l0RollupThreshold: rollupThreshold,
    archiveDbPath: archivePath,
    statePath,
    syncAgentOnDisk: true,
  });

  if (!routeSessionId) {
    console.error("Error: --route-session <id> is required for `ema compact`.");
    process.exitCode = 1;
    return;
  }

  const res = await compactor.compactRouteSession(routeSessionId, state);
  console.log(
    `[Compact] Agent=${agentId} Session=${routeSessionId} | CompactedTurns=${res.compactedTurnCount} (${res.previousCursor}->${res.newCursor}) | +${res.newL0Items.length} L0, +${res.newL1Items.length} L1 | cost=$${res.metrics.costUsd}`,
  );
}

export async function runDreamCliCommand(args: string[]): Promise<void> {
  let agentId = "aoi_rei";
  let routeSessionId = "";
  let statePath = "";
  let archivePath = "";
  let outPath = "";
  let watch = false;
  let pollIntervalMs = 10_000;
  let forceRefine = false;
  let modelId = "gemini-3.8-flash";

  for (let i = 1; i < args.length; i++) {
    if ((args[i] === "--agent-id" || args[i] === "--agent") && i + 1 < args.length)
      agentId = args[++i];
    else if ((args[i] === "--route-session" || args[i] === "--session") && i + 1 < args.length)
      routeSessionId = args[++i];
    else if (args[i] === "--state" && i + 1 < args.length) statePath = args[++i];
    else if (args[i] === "--archive" && i + 1 < args.length) archivePath = args[++i];
    else if (args[i] === "--out" && i + 1 < args.length) outPath = args[++i];
    else if (args[i] === "--watch") watch = true;
    else if (args[i] === "--poll-interval" && i + 1 < args.length)
      pollIntervalMs = Number(args[++i]);
    else if (args[i] === "--force-refine") forceRefine = true;
    else if (args[i] === "--model" && i + 1 < args.length) modelId = args[++i];
  }

  if (!statePath) {
    statePath = path.resolve(process.cwd(), "data", `${agentId}-ema-state.json`);
  }
  if (!archivePath) {
    archivePath = path.resolve(path.dirname(statePath), `${agentId}-memory-archive.sqlite`);
  }

  const state = loadOrCreateCognitiveState({
    statePath,
    archiveDbPath: archivePath,
    agentId,
  });
  if (state.agentId !== agentId) throw Error("Cognitive state belongs to another actor");

  const dreamer = new EmaDreamEngine({
    targetCharacter: state.personality.name,
    protagonistCharacter: state.protagonistName,
    companionAgentId: agentId,
    studentModel: { provider: "penguin-go", modelId, thinkingLevel: "medium" },
    teacherModel: { provider: "penguin-go", modelId, thinkingLevel: "medium" },
    forcePersonaRefinement: forceRefine,
    archiveDbPath: archivePath,
    statePath,
    syncAgentOnDisk: true,
  });

  if (watch && routeSessionId) {
    console.log(
      `[Dream Daemon] Attached in parallel to Route Session ${routeSessionId} (agent=${agentId}, poll=${pollIntervalMs}ms)...`,
    );
    const handle = startParallelRouteSessionConsolidator({
      dreamer,
      state,
      routeSessionId,
      pollIntervalMs,
      onCompact: (c) => {
        if (c) {
          console.log(
            `[Parallel Compact] +${c.newL0Items.length} L0, +${c.newL1Items.length} L1 | cursor=${c.newCursor} | cost=$${c.metrics.costUsd}`,
          );
        }
      },
      onDream: (d) => {
        console.log(
          `[Parallel Dream] Scenes=${d.evaluatedSceneCount} Score=${d.meanDaytimeScore} | P: ${d.personalityVersionBefore}->${d.personalityVersionAfter} (gate=${d.gatePassed}) | cost=$${d.metrics.costUsd}`,
        );
      },
    });
    await handle.tickNow();
    process.on("SIGINT", () => {
      handle.dispose();
      process.exit(0);
    });
    return;
  }

  const res = await dreamer.runDreamCycle(state, {
    routeSessionId: routeSessionId || undefined,
  });
  console.log(
    `[Dream] Agent=${agentId} | Scenes=${res.evaluatedSceneCount} Turns=${res.evaluatedTurnCount} MeanScore=${res.meanDaytimeScore} | P: ${res.personalityVersionBefore}->${res.personalityVersionAfter} (mutated=${res.personalityMutated}, gate=${res.gatePassed}) | cost=$${res.metrics.costUsd}`,
  );
  if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(res, null, 2), "utf8");
  }
}
