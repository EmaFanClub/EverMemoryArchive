import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { isMap, isSeq, parseDocument } from "yaml";
import { ACTOR_MEMORY_MARKER, NATIVE_DIALOGUE_MARKER, type EmaGlobalConfig } from "@prism-shadow/EverMemoryArchive";
import { getAgentStateDir, SAFE_SEGMENT_RE, toAgentId, warnNonFatal, type UseEmaRuntimeOptions } from "../shared.js";
import { personaExists } from "./persona-store.js";

function endpoint(url: unknown): url is string {
  if (typeof url !== "string") return false;
  const port = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):([1-9]\d{0,4})\/api\/ema\/mcp$/.exec(url)?.[1];
  return !!port && Number(port) <= 65535;
}

// Check the *existing* agent before registration or guide refresh can create files.
// A 409 or an agent name alone is not evidence that the agent belongs to EMA.
export function actorMcpConfig(runtime: UseEmaRuntimeOptions | undefined, cfg: EmaGlobalConfig | undefined,
  directory: string, project: string, agentId: string) {
  const url = runtime?.actors?.actions?.mcpUrl?.();
  const id = basename(directory);
  if (!endpoint(url) || !runtime?.dataRoot || !cfg || !SAFE_SEGMENT_RE.test(project) || agentId !== toAgentId(id) ||
      /^(?:system|default)_agent$/i.test(agentId) ||
      relative(cfg.appDataDir, join(runtime.dataRoot, "projects", project)) ||
      relative(cfg.personasDir, dirname(directory)) || !personaExists(id, cfg.personasDir)) return;
  const state = getAgentStateDir(id, cfg);
  if (fs.existsSync(join(state, "skills", "ema-teacher", "SKILL.md"))) return;
  const file = join(state, "system_config.yaml");
  try {
    if (fs.existsSync(state) && relative(state, fs.realpathSync(state))) return;
    const agents = join(state, "AGENTS.md");
    const text = !fs.existsSync(join(directory, ".creation.json")) && fs.lstatSync(agents, { throwIfNoEntry: false })?.isFile()
      ? fs.readFileSync(agents, "utf8") : "";
    const legacy = text.startsWith(NATIVE_DIALOGUE_MARKER) || text.includes(ACTOR_MEMORY_MARKER) ||
      text.includes("## 7. 情景记忆索引 (In-Context MemoryIndex") ||
      text.includes("— EMA Companion Agent") && text.includes("(Agent ID: `" + agentId + "`)");
    return (instance?: string) => (instance || legacy) ? syncEndpoint(file, url) : undefined;
  } catch (err) { warnNonFatal("actor-mcp", err); return; }
}

function syncEndpoint(file: string, url: string) {
  try {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.nlink !== 1 || relative(file, fs.realpathSync(file))) return;
    const raw = fs.readFileSync(file, "utf8");
    const doc = parseDocument(raw);
    if (doc.errors.length || doc.warnings.length || !isMap(doc.contents)) return;
    const tools = doc.get("tools", true);
    if (tools && (!isMap(tools) || tools.anchor)) return;
    const path = ["tools", "mcpServers"];
    const servers = doc.getIn(path, true);
    const entry = { name: "ema", config: { transport: "http", url } };
    if (!servers) doc.setIn(path, [entry]);
    else {
      if (!isSeq(servers) || servers.anchor ||
          servers.items.some(s => !isMap(s) || typeof s.get("name") !== "string")) return;
      const matches = servers.items.filter(s => isMap(s) && s.get("name") === "ema");
      if (!matches.length) servers.add(doc.createNode(entry));
      else {
        // Update only our exact two-field template. Never adopt custom headers or another server.
        const old = matches[0];
        if (matches.length !== 1 || !isMap(old) || old.anchor || old.items.length !== 2) return;
        const config = old.get("config");
        if (!isMap(config) || config.anchor || config.items.length !== 2 ||
            config.get("transport") !== "http" || !endpoint(config.get("url"))) return;
        if (config.get("url") === url) return url;
        config.set("url", url);
      }
    }
    const next = doc.toString({ lineWidth: 0 });
    const tmp = file + "." + randomUUID() + ".tmp";
    fs.writeFileSync(tmp, raw.includes("\r\n") ? next.replaceAll("\n", "\r\n") : next, { flag: "wx", mode: 0o600 });
    try {
      if (fs.readFileSync(file, "utf8") !== raw) return;
      fs.renameSync(tmp, file);
    } finally { fs.rmSync(tmp, { force: true }); }
    return url;
  } catch (err) { warnNonFatal("actor-mcp", err); return; }
}
