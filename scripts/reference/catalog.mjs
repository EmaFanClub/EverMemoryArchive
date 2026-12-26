// Declarations are data, not entry points: no imports from an EMA package, no network, no build.
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { endpoints } from "./endpoints.mjs";

const core = "packages/ema/src/",
  host = "packages/use-ema/src/";
const packages = {
  "use-ema": [
    "宿主",
    "在 Penguin 内运行感知、注意力、Actor Session 和记忆，持有 Room 与 World 子进程。",
    "角色从前台队列进入模型；插件 setup 完成不代表每个角色已在线。",
    "boot",
  ],
  "ema-world-room": [
    "入口",
    "在工作台打开本机已配对的 Room。",
    "房间工作台通过 UseEmaPlugin.rooms 取得启动函数，不驱动角色。",
    "boot",
  ],
  "ema-world-qqbot": [
    "世界",
    "将 QQ 事件交给已绑定的角色，接收发送结果。",
    "工厂注入的 onInbound 才通向托管队列。平台确认不能用模型草稿代替。",
    "world",
  ],
  "ema-world-bilibili": [
    "世界",
    "提供 Bilibili 浏览、登录、视听和平台动作。",
    "注册 World 不等于已观看。浏览器连接、预算和本轮感知要分别判断。",
    "world",
  ],
  "ema-world-web": [
    "世界",
    "提供 Web 聊天空间、历史与订阅。",
    "Web 会话和事件记录属于 World，不能用来替代 Actor 会话提交。",
    "world",
  ],
  "ema-real-world": [
    "世界",
    "经授权向其他 World 提供本地时间、天气与室外信息。",
    "管理路由与面向 World 的只读端口分离。没有伴侣聊天入口。",
    "world",
  ],
  "ema-persona-aoi-rei": [
    "角色卡",
    "贡献苍星怜的人格素材目录。",
    "素材、导入后的项目副本与运行中的 Actor 是三个不同对象。",
    "actor",
  ],
  "ema-persona-sakana": [
    "角色卡",
    "贡献 Sakana 的人格素材目录。",
    "安装角色卡不自动创建对话或启动生活。",
    "actor",
  ],
  ema: [
    "核心",
    "提供认知、记忆、生活循环、World SDK、训练和命令行。",
    "核心声明契约，平台适配器由 World 加载。CLI 是客户端，不另起宿主。",
    "actor",
  ],
};

// Include the public DI table plus the runtime contracts used at the boundaries in the handbook.
const contracts = [
  [host + "index.ts", "PenguinPaths PenguinAppData PenguinSetupUsage", "boot"],
  [
    host + "persona-contract.ts",
    "EmaPersonaRegistry EmaPersonaRegistrySlots EmaPersonaCardContribution EmaPersonaCardBundle",
    "boot",
  ],
  [
    host + "world-contract.ts",
    "EmaWorldPluginRegistry EmaWorldPluginRegistrySlots EmaWorldContribution EmaWorldFactoryDeps EmaWorldCompanionDispatchRequest EmaWorldCompanionDispatchResult EmaWorldMediaEnrichRequest",
    "world",
  ],
  [
    core + "interfaces.ts",
    "EmaActor EmaWorld EmaCtx EmaInput EmaInputBatcher EmaRouter Disposable",
    "world",
  ],
  [core + "senses/types.ts", "EmaTtsSynthesizer", "world"],
  [core + "world-access.ts", "WorldAccessPort", "world"],
  ["packages/ema-world-bilibili/src/media-sense.ts", "BilibiliMediaSenseResult", "world"],
  [core + "world-hub.ts", "SharedWorldHub", "boot"],
  [host + "world-ipc.ts", "WorldCalls HostCalls", "boot"],
  [core + "cognition/attention.ts", "AttentionState", "attention"],
  [core + "cognition/world-attention.ts", "VisibleChange AttentionEvidence AttentionSample AttentionOpportunity", "attention"],
  [host + "services/actor-host.ts", "ActorStatus", "attention"],
  ["packages/ema/runtime/actor/managed.d.mts", "ActorPort WorldObservation", "attention"],
  [core + "world-state.ts", "WorldState", "world"],
  [host + "services/actor-actions.ts", "Act", "actor"],
  [host + "world-client.ts", "OpenScene", "world"],
  [core + "cognition/actor-session.ts", "ActorSession ActorAudience", "actor"],
  [core + "cognition/actor-memory.ts", "ActorMessage ActorScene", "memory"],
  [core + "cognition/actor-turn.ts", "ActorFrame ActorBinding", "actor"],
  [
    core + "cognition/types.ts",
    "LiveConversationTurn MemoryItem SceneMemoryIndexItem EpochMemoryIndexItem CompanionCognitiveState",
    "memory",
  ],
  [host + "services/chat-session.ts", "PersonaChatSession PersonaChatMessage", "actor"],
  [host + "services/companion-runtime.ts", "CompanionRuntime CompanionRuntimeDeps", "resources"],
];

const code = (s) => "`" + s + "`";
const link = (label, id) => `[${label}](#${id})`;
const fileLink = (label, file) => `[${label}](../../${file})`;
const lineOf = (node) => node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1;
const at = (label, file, node) => fileLink(label, file + "#L" + lineOf(node));
function table(names, rows) {
  const row = (cols) => "| " + cols.join(" | ") + " |";
  return [row(names), row(names.map(() => "---")), ...rows.map(row)].join("\n");
}
const page = (title, ...content) => ["# " + title, ...content].filter(Boolean).join("\n\n");
const pkg = (dir) => link(dir, "packages/" + dir);
const mod = (name) => link(name, "modules/" + name);
const iface = (name) => link(name, "interfaces/" + name);
const slot = (name) => link(name, "slots/" + name);
const list = (items) => items.join(" · ") || "—";
const short = (qualified) => qualified.split("#").at(-1);
const itemName = (c) =>
  c.prefix || c.key || c.worldId || c.personaId || c.name || c.titleZh || c.id;
const use = (m) =>
  Object.entries(m.requires).map(
    ([k, v]) => at(code(k), m.file, m.fields.get(k)) + " → " + iface(short(v.iface)),
  );
const provide = (m) =>
  Object.entries(m.provides).map(
    ([k, v]) => at(code(k), m.file, m.fields.get(k)) + " → " + iface(short(v)),
  );
const slotInfo = {
  "UseEmaPlugin.personas": "角色卡的元数据与素材工厂。被工坊收集，不是活跃角色列表。",
  "UseEmaPlugin.worlds": "World 元数据和已安装模块的来源。只有 World 子进程调用 createWorld 并挂载适配器。",
  "UseEmaPlugin.rooms": "房间工作台接收 UseEma 提供的启动函数。工作台校验配对，UseEma 持有子进程。",
  "PluginLibraryModule.cards": "插件库展示卡片，不会自动分配角色或启动服务。",
  "PluginLibraryModule.skills": "交给宿主的技能目录。技能注册与命令权限分开。",
  "PluginLibraryModule.workbenches": "工作台的名称与入口目录，供宿主展示。",
  "HttpModule.routes": "用户侧 HTTP 路由组及挂载前缀。组内分派见 HTTP 索引。",
  "PluginCliCommandsProvider.commands":
    "由 Penguin 命令行装配的命令。与核心 ema CLI 的分派表不同。",
};

export function catalog(ctx) {
  const { root, read, declaration, add, guidesBySymbol } = ctx;
  const modules = [],
    slots = new Map(),
    pluginIfaces = new Map();
  const inventory = fs
    .readdirSync(path.join(root, "packages"))
    .filter((d) => fs.existsSync(path.join(root, "packages", d, "package.json")));
  const dirs = Object.keys(packages);
  if (inventory.sort().join() !== [...dirs].sort().join())
    throw Error("Update reference package boundaries: " + inventory.join(", "));
  const all = dirs.map((dir) => {
    const base = "packages/" + dir + "/",
      file = base + "src/index.ts";
    const meta = JSON.parse(read(base + "package.json"));
    if (meta.files?.includes("ifaces.json")) {
      const manifest = JSON.parse(read(base + "ifaces.json"));
      for (const entry of Object.values(manifest.ifaces)) pluginIfaces.set(entry.name, entry);
      for (const name of manifest.plugin.modules) {
        const m = manifest.modules[name];
        const cls = declaration(file, name);
        const bindings = new Map(),
          fields = new Map();
        for (const member of cls.members) {
          for (const dec of ts.getDecorators(member) ?? []) {
            const call = dec.expression;
            const kind = call.expression?.text;
            if (kind === "Bind") bindings.set(call.arguments[0].text, member);
            if (kind === "Use" || kind === "Provide") {
              const key = member.name.text;
              const value = kind === "Use" ? m.requires[key]?.iface : m.provides[key];
              if (!value || short(value) !== member.type.getText())
                throw Error("Refresh ifaces.json for " + name + "." + key);
              fields.set(key, member);
            }
          }
        }
        if (fields.size !== Object.keys(m.requires).length + Object.keys(m.provides).length)
          throw Error("Missing @Use or @Provide in " + name);
        const entries = [];
        const ids = new Set(
          Object.values(m.contributes)
            .flat()
            .map((c) => c.id),
        );
        for (const id of bindings.keys())
          if (!ids.has(id)) throw Error("Refresh ifaces.json for @Bind " + id);
        for (const [key, cs] of Object.entries(m.contributes)) {
          if (!slotInfo[key]) throw Error("Document new slot: " + key);
          if (!slots.has(key)) slots.set(key, []);
          for (const c of cs) {
            const binding = bindings.get(c.id);
            const bind = binding ? at("@Bind · " + binding.name.text, file, binding) : "声明数据";
            if (!binding && (key.startsWith("UseEmaPlugin.") || c.prefix || c.key))
              throw Error("Missing @Bind: " + c.id);
            slots.get(key).push({ dir, name, c, bind });
            entries.push([slot(key), code(c.id), bind]);
          }
        }
        modules.push({
          ...m,
          dir,
          file,
          entries,
          fields,
          setup: cls.members.some((f) => f.name?.text === "setup"),
        });
      }
    }
    const [role, summary, boundary, guide] = packages[dir];
    return { dir, meta, role, summary, boundary, guide };
  });
  const types = contracts.flatMap(([file, names, guide]) =>
    names.split(" ").map((name) => ({
      file,
      name,
      guide,
      dir: file.split("/")[1],
      node: declaration(file, name),
    })),
  );
  for (const name of pluginIfaces.keys()) {
    if (!types.some((t) => t.name === name)) throw Error("Document new plugin interface: " + name);
  }
  const registry = new Map();
  for (const m of modules) {
    for (const qualified of Object.values(m.provides)) {
      const name = short(qualified);
      for (const key of Object.keys(pluginIfaces.get(name).slots))
        registry.set(m.name + "." + key, name);
    }
  }
  const depends = (p) => {
    const deps = {
      ...p.meta.dependencies,
      ...p.meta.optionalDependencies,
      ...p.meta.devDependencies,
      ...p.meta.peerDependencies,
    };
    return all.filter((q) => Object.hasOwn(deps, q.meta.name));
  };
  const received = (m) => [...registry.keys()].filter((key) => key.startsWith(m.name + "."));
  const graph = all.map((p) => ({
    dir: p.dir,
    role: p.role,
    deps: depends(p).map((q) => q.dir),
    receives: modules.filter((m) => m.dir === p.dir).flatMap(received),
    contributes: [...slots]
      .filter(([key, rows]) => registry.has(key) && rows.some((r) => r.dir === p.dir))
      .map(([key]) => key),
  }));
  const summary = (p) => [pkg(p.dir), p.role, p.summary];
  add(
    "packages",
    "索引",
    "包",
    page(
      "工作区包",
      "从各包的 package.json 读取导出和包关系。工作区依赖包括开发依赖；贡献槽是装配关系，不是 npm 依赖。",
      "## 包与职责",
      table(["目录", "角色", "边界"], all.map(summary)),
      "## 如何读依赖",
      "工作区的 World 插件通过 SDK 使用核心，由宿主在启动时收集。插件向宿主贡献，不等于宿主静态导入插件。" +
        link("查看贡献槽", "slots"),
    ),
  );
  for (const p of all) {
    const { dir, meta, guide } = p;
    const owned = modules.filter((m) => m.dir === dir);
    const accepts = owned.flatMap(received);
    const offered = types.filter((t) => t.dir === dir).map((t) => iface(t.name));
    const file = "packages/" + dir + "/package.json";
    const manifest = fileLink("package.json", file);
    add(
      "packages/" + dir,
      "包",
      dir,
      page(
        meta.name,
        p.summary,
        "## 职责与边界",
        p.boundary + " " + link("运行路径", guide),
        "## 入口与导出",
        [manifest, owned.length && fileLink("ifaces.json", "packages/" + dir + "/ifaces.json")]
          .filter(Boolean)
          .join(" · "),
        table(
          ["导出", "源码", "构建入口"],
          Object.entries(meta.exports).map(([k, v]) => {
            const entry = typeof v === "string" ? v : (v.default ?? v.import);
            const src = entry.replace(/^\.\/dist\//, "src/").replace(/\.js$/, ".ts");
            return [code(k), fileLink(src, "packages/" + dir + "/" + src), code(entry)];
          }),
        ),
        owned.length && "## 模块与贡献",
        owned.length &&
          table(
            ["模块", "贡献槽"],
            owned.map((m) => [mod(m.name), list(Object.keys(m.contributes).map(slot))]),
          ),
        accepts.length && "接收扩展：" + list(accepts.map(slot)),
        offered.length && "## 相关接口",
        offered.length && list(offered),
        "## 工作区关系",
        "依赖：" + list(depends(p).map((q) => pkg(q.dir))),
        "被依赖：" + list(all.filter((q) => depends(q).includes(p)).map((q) => pkg(q.dir))),
      ),
      { file, line: read(file).split("\n").findIndex((s) => /"name"\s*:/.test(s)) + 1 },
    );
  }

  add(
    "modules",
    "索引",
    "模块",
    page(
      "插件模块",
      "按插件清单的 plugin.modules 列出可由宿主加载的模块。ActorHost 等服务由模块内部构造，不属于此清单。",
      "## 模块装配",
      table(
        ["模块", "包", "贡献槽"],
        modules.map((m) => [mod(m.name), pkg(m.dir), list(Object.keys(m.contributes).map(slot))]),
      ),
    ),
  );
  for (const m of modules) {
    const accepted = received(m);
    add(
      "modules/" + m.name,
      "模块",
      m.name,
      page(
        m.name,
        code("@Module") +
          " · " +
          pkg(m.dir) +
          " · " +
          fileLink(code(m.name), m.file) +
          (m.setup ? " · " + fileLink(code(m.name + ".setup"), m.file) : ""),
        packages[m.dir][1] + " " + packages[m.dir][2],
        "## 注入与提供",
        "@Use：" + list(use(m)),
        "@Provide：" + list(provide(m)),
        accepted.length && "## 接收的扩展",
        accepted.length &&
          table(
            ["槽", "贡献模块"],
            accepted.map((key) => [
              slot(key),
              list((slots.get(key) ?? []).map((row) => mod(row.name))),
            ]),
          ),
        "## 贡献与绑定",
        table(["贡献槽", "ID", "绑定成员"], m.entries),
        "## 继续阅读",
        list([
          link("所属包", "packages/" + m.dir),
          link("运行路径", packages[m.dir][3]),
          link("全部模块", "modules"),
        ]),
      ),
      { file: m.file, line: lineOf(declaration(m.file, m.name)) },
    );
  }
  const provider = (t) =>
    modules
      .filter((m) => Object.values(m.provides).some((v) => short(v) === t.name))
      .map((m) => mod(m.name));
  const consumer = (t) =>
    modules
      .filter((m) => Object.values(m.requires).some((v) => short(v.iface) === t.name))
      .map((m) => mod(m.name));
  const inventoryRows = (items) =>
    table(
      ["接口", "声明包", "成员"],
      items.map(({ name, dir, node }) => [iface(name), pkg(dir), (node.members ?? node.type?.members)?.length ?? "—"]),
    );
  add(
    "interfaces",
    "索引",
    "接口",
    page(
      "接口与数据契约",
      "第一组来自插件的 ifaces.json，第二组是运行路径用到的核心、宿主与 World 契约。签名取自当前源码，并非所有内部类型都是公共 API。",
      "## 插件声明",
      inventoryRows(types.filter((t) => pluginIfaces.has(t.name))),
      "## 运行时契约",
      inventoryRows(types.filter((t) => !pluginIfaces.has(t.name))),
    ),
  );
  for (const t of types) {
    const regs = [...registry].filter(([, v]) => v === t.name).map(([k]) => slot(k));
    const providers = provider(t),
      consumers = consumer(t);
    const wiring = providers.length || consumers.length;
    const signature = t.node.getText().replace(/\n\s*\n/g, "\n");
    add(
      "interfaces/" + t.name,
      "接口",
      t.name,
      page(
        t.name,
        list([pkg(t.dir), fileLink(code(t.name), t.file), link("相关运行路径", t.guide)]),
        wiring && "## 依赖注入",
        wiring &&
          "提供者：" +
            (providers.join(" · ") || "Penguin 宿主") +
            "。消费者：" +
            (consumers.join(" · ") || "本仓无直接 @Use 声明") +
            "。",
        regs.length && "贡献槽：" + list(regs),
        "## 源码声明",
        "```ts\n" + signature + "\n```",
        "## 相关契约",
        list(
          types
            .filter(
              (other) =>
                other !== t &&
                (other.file === t.file || new RegExp("\\b" + other.name + "\\b").test(signature)),
            )
            .map((v) => iface(v.name))
            .concat(link("接口索引", "interfaces")),
        ),
      ),
      { file: t.file, line: lineOf(t.node) },
    );
  }
  const rows = [...slots].sort(([a], [b]) => a.localeCompare(b, "en"));
  add(
    "slots",
    "索引",
    "贡献槽",
    page(
      "贡献槽",
      "从接收方查贡献者。这里列出仓库中声明的关系，不是当前机器的启用清单。",
      "## 扩展点",
      table(
        ["槽", "接收方", "贡献项"],
        rows.map(([key, items]) => [
          slot(key),
          registry.has(key) ? iface(registry.get(key)) : "Penguin",
          items.length,
        ]),
      ),
    ),
  );
  for (const [key, items] of rows) {
    add(
      "slots/" + key,
      "贡献槽",
      key,
      page(
        key,
        slotInfo[key],
        "## 接收方",
        registry.has(key)
          ? list([
              mod(key.split(".")[0]),
              iface(registry.get(key)),
              iface(registry.get(key) + "Slots"),
            ])
          : "Penguin 宿主 · " + code(key.split(".")[0]),
        "## 贡献者",
        table(
          ["贡献模块", "名称或前缀", "实现"],
          items.map(({ name, c, bind }) => [mod(name), code(itemName(c)), bind]),
        ),
        "## 声明 ID",
        items.map(({ dir, c }) => "- " + pkg(dir) + " · " + code(c.id)).join("\n"),
        key === "HttpModule.routes" && link("查看 HTTP 路由", "http"),
        key === "PluginCliCommandsProvider.commands" && link("查看命令行", "cli"),
      ),
    );
  }
  endpoints(ctx, slots, { code, link, fileLink, at, table, page, mod, slot });
  const symbols = [...guidesBySymbol.values()];
  const sections = new Map();
  for (const { name, file, topics } of symbols.sort((a, b) => a.name.localeCompare(b.name, "en"))) {
    const dir = file.split("/")[1];
    const section = file.startsWith(core)
      ? "EMA 核心"
      : file.startsWith(host)
        ? "Penguin 宿主"
        : file.startsWith("packages/ema/runtime/actor/")
          ? "常驻角色"
          : "World 与房间";
    if (!sections.has(section)) sections.set(section, []);
    const reference = types.find((t) => t.name === name && t.file === file);
    const links = [...topics].map(([title, id]) => link(title, id));
    if (reference) links.push(iface(name));
    sections
      .get(section)
      .push([
        fileLink(code(name), file),
        file.startsWith("packages/") ? pkg(dir) : "Room",
        list(links),
      ]);
  }
  add(
    "kernel",
    "索引",
    "运行时符号",
    page(
      "运行时符号",
      "从实现反查运行路径。此处收录手册引用的声明，包括内部函数；它们并不都是对外导出的 API。包的导出边界见" +
        link("工作区包", "packages") +
        "。",
      ...[...sections].map(
        ([name, items]) => "## " + name + "\n\n" + table(["源码符号", "所属包", "相关主题"], items),
      ),
    ),
  );
  return graph;
}
