export async function runSandboxCliCommand(args: string[]): Promise<void> {
  const sub = args[1] || "status";
  let configPath: string | undefined;
  let agentId: string | undefined;
  let targetBin: string | undefined;
  let targetPlatform: string | undefined;
  let workspaceRoot = process.cwd();
  let scratchpadDir: string | undefined;
  let distro = "penguin-sandbox";

  for (let i = 2; i < args.length; i++) {
    const a = args[i];
    if (a === "--config" && i + 1 < args.length) {
      configPath = args[++i];
    } else if (a === "--agent" && i + 1 < args.length) {
      agentId = args[++i];
    } else if (a === "--platform" && i + 1 < args.length) {
      targetPlatform = args[++i];
    } else if (a === "--workspace" && i + 1 < args.length) {
      workspaceRoot = args[++i];
    } else if (a === "--scratchpad" && i + 1 < args.length) {
      scratchpadDir = args[++i];
    } else if (a === "--distro" && i + 1 < args.length) {
      distro = args[++i];
    } else if (!a.startsWith("--") && !targetBin) {
      targetBin = a;
    }
  }

  const { assertSandboxBinaryAllowed, loadEmaAgentConfig, loadEmaGlobalConfig } = await import("../config.js");
  const globalCfg = loadEmaGlobalConfig(configPath);
  const agentCfg = agentId
    ? loadEmaAgentConfig(agentId, { globalConfigPath: configPath })
    : null;

  if (sub === "status") {
    const { getEmaSandboxStatus } = await import("../sandbox/index.js");
    const status = getEmaSandboxStatus({
      configPath,
      agentId,
      platform: targetPlatform as NodeJS.Platform | undefined,
    });
    console.log(JSON.stringify(status, null, 2));
    return;
  }
  if (sub === "check-bin") {
    if (!targetBin) {
      console.error("Usage: ema sandbox check-bin <binName> [--agent <id>] [--config <path>]");
      process.exitCode = 1;
      return;
    }
    assertSandboxBinaryAllowed(targetBin, globalCfg, agentCfg);
    console.log(JSON.stringify({ ok: true, bin: targetBin, allowed: true }, null, 2));
    return;
  }
  if (sub === "profile") {
    const {
      buildLinuxBwrapWhitelistArgs,
      buildMacosSeatbeltWhitelistProfile,
      buildWindowsWslBwrapWhitelistArgs,
    } = await import("../sandbox/index.js");
    const plat = targetPlatform || process.platform;
    if (plat === "linux") {
      console.log(
        JSON.stringify(
          buildLinuxBwrapWhitelistArgs({ workspaceRoot, scratchpadDir, globalCfg, agentCfg }),
          null,
          2,
        ),
      );
    } else if (plat === "win32") {
      console.log(
        JSON.stringify(
          buildWindowsWslBwrapWhitelistArgs({
            workspaceRoot,
            scratchpadDir,
            distro,
            globalCfg,
            agentCfg,
          }),
          null,
          2,
        ),
      );
    } else if (plat === "darwin") {
      console.log(
        buildMacosSeatbeltWhitelistProfile({ workspaceRoot, scratchpadDir, globalCfg, agentCfg }),
      );
    } else {
      throw new Error(`[EMA Sandbox Panic] Unsupported platform '${plat}'`);
    }
    return;
  }
  console.error(`Unknown 'sandbox' subcommand: ${sub}. Use 'status', 'check-bin', or 'profile'.`);
  process.exitCode = 1;
}
