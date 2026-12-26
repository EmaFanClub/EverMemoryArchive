// Declarations are data, not entry points: no imports from an EMA package, no network, no build.
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { endpoints } from "./endpoints.mjs";

const core = "packages/ema/src/",
  host = "packages/use-ema/src/";
const packages = {
  "use-ema": [
    "接入",
    "在 Penguin 中运行 EMA 工坊和角色，管理世界服务（World）与房间界面（Room）两个子进程。",
    "UseEmaPlugin 收集角色卡和世界适配器，把来信交给对应角色。宿主启动 World，访客打开房间时再按需启动 Room。",
    "boot",
  ],
  "ema-world-room": [
    "入口",
    "核对本机配对信息，为工作台打开对应角色的房间（Room）。",
    "房间插件通过 UseEmaPlugin.rooms 取得启动函数。它把启动方案交给宿主，等 Room 就绪后取回本次访问地址。角色仍由宿主管理。",
    "boot",
  ],
  "ema-world-qqbot": [
    "世界",
    "接收 QQ 私聊和群消息，按频道发送或撤回消息。",
    "适配器通过 onInbound 把来信交给宿主排队。入队只说明已接收；回复发出后，QQ 返回的消息编号才是发送凭据。",
    "world",
  ],
  "ema-world-bilibili": [
    "世界",
    "读取 B 站频道和视频，按请求分析画面、声音或提交平台操作。",
    "适配器把视频资料和视听结果分开返回。标题和简介来自详情页；画面或声音的观察结果另有取样方式、缓存和用量信息。",
    "world",
  ],
  "ema-world-web": [
    "世界",
    "接收 Web 聊天室的消息、触碰和设备数据，提供历史查询与事件订阅。",
    "Web 聊天室按会话把事件写入 SQLite，向订阅者推送发布的消息和表情。入站接口返回事件编号，确认聊天室已接收。默认宿主不把这些事件派给角色。",
    "world",
  ],
  "ema-real-world": [
    "世界",
    "按授权向其他世界提供当地时间、天气和室外温湿度。",
    "所有者在现实世界工作台配置数据源，在 EMA 工坊逐项审批。适配器通过只读端口返回申请方获准读取的字段。",
    "world",
  ],
  "ema-persona-aoi-rei": [
    "角色卡",
    "向工坊提供苍星怜的角色卡和素材。",
    "插件登记角色标识 aoi_rei 和显示名，工坊通过绑定函数取得包内只读素材目录。导入后的角色存档由项目管理。",
    "actor",
  ],
  "ema-persona-sakana": [
    "角色卡",
    "向工坊提供大肥鱼（Sakana）的角色卡和素材。",
    "插件登记角色标识 sakana-kawaii 和显示名，工坊通过绑定函数取得包内只读素材目录。导入后的角色存档由项目管理。",
    "actor",
  ],
  ema: [
    "核心",
    "处理角色的感知、注意力、会话与记忆，提供世界适配器开发接口、训练工具和命令行。",
    "核心把现场变化整理成可供角色判断的观察，按已提交的记录重建会话上下文。平台插件通过世界开发接口（World SDK）接入，由 World 子进程加载。",
    "actor",
  ],
};

// Include the public DI table plus the runtime contracts used at the boundaries in the handbook.
const contracts = [
  [host + "index.ts", "boot", {
    PenguinPaths: "Penguin 向插件提供的数据根目录。",
    PenguinAppData: "按项目和应用标识查询数据、缓存和状态目录。",
    PenguinSetupUsage: "按项目、会话和时间范围查询每日费用。",
  }],
  [host + "persona-contract.ts", "boot", {
    EmaPersonaRegistry: "列出已收集的角色卡，或按角色标识查找一张卡。",
    EmaPersonaRegistrySlots: "规定角色卡插件向宿主提交哪些信息和素材读取函数。",
    EmaPersonaCardContribution: "工坊展示角色卡所需的标识、名称和简介。",
    EmaPersonaCardBundle: "角色卡插件返回的只读素材目录及来源包名。",
  }],
  [host + "world-contract.ts", "world", {
    EmaWorldPluginRegistry: "列出世界插件的声明，或按世界标识查询一项声明。",
    EmaWorldPluginRegistrySlots: "分别接收世界适配器的模块来源和房间插件的启动回调。",
    EmaWorldContribution: "世界插件声明的标识、能力、配置项及可申请的跨世界操作。",
    EmaWorldFactoryDeps: "创建适配器时传入的配置、存储和可选的来信、媒体处理函数。",
    EmaWorldCompanionDispatchRequest: "适配器交给宿主的来信，包含来源频道、说话人、内容和可选的接收角色。",
    EmaWorldCompanionDispatchResult: "宿主返回接收角色和处理状态，适配器据此判断由谁发送回复。",
    EmaWorldMediaEnrichRequest: "按原消息编号补交迟到的附件和摘要。",
  }],
  [core + "interfaces.ts", "world", {
    EmaActor: "角色与世界交互时使用的身份和会话标识。",
    EmaWorld: "世界适配器的启动、交互与资源释放接口。",
    EmaCtx: "适配器启动时取得的路由器和可选服务。托管模式下输入队列留在宿主。",
    EmaInput: "带有来源、发送者、时间和消息编号的输入事件，可附带媒体。",
    EmaInputBatcher: "接收单条输入，在一批消息就绪时通知订阅者。",
    EmaRouter: "按路径前缀登记处理器，读取资源或列出已登记的路由。",
    Disposable: "调用 dispose 结束订阅或释放相应资源。",
  }],
  [core + "senses/types.ts", "world", {
    EmaTtsSynthesizer: "查询语音服务状态，或把文字合成为语音。",
  }],
  [core + "world-access.ts", "world", {
    WorldAccessPort: "世界通过此端口提供操作、申请访问或使用已获准的操作。",
  }],
  ["packages/ema-world-bilibili/src/media-sense.ts", "world", {
    BilibiliMediaSenseResult: "B 站视听请求的结果，含处理方式、成功状态和可用的观察内容。",
  }],
  [core + "world-hub.ts", "boot", {
    SharedWorldHub: "World 子进程集中管理适配器、访问权限、动作和路由的对象。",
  }],
  [host + "world-ipc.ts", "boot", {
    WorldCalls: "宿主调用 World 子进程，启动适配器、转交请求或操作现场。",
    HostCalls: "World 子进程回调宿主，报告现场变化、递交来信或核对回复条件。",
  }],
  [core + "cognition/attention.ts", "attention", {
    AttentionState: "用于决定下次观察时机的忙闲状态、时限和近期调用记录。",
  }],
  [core + "cognition/world-attention.ts", "attention", {
    VisibleChange: "一件可见物件的某项属性在变化前后的值。",
    AttentionEvidence: "把目标与交付、牵挂或经历关联起来的限时线索。",
    AttentionSample: "一次判断所用的可见目标、变化次数、相关线索和已用线索标识。",
    AttentionOpportunity: "判断结果：有关联、多项变化或暂无机会，并列出匹配的线索。",
  }],
  [host + "services/actor-host.ts", "attention", {
    ActorStatus: "宿主报告的角色托管状态、当前活动和下次检查时间。",
  }],
  ["packages/ema/runtime/actor/managed.d.mts", "attention", {
    ActorPort: "宿主通过此端口通知角色有来信、转交房间请求或订阅现场变化。",
    WorldObservation: "一次观察中的现场事实、可选动作和执行函数。房间动作和可用设备可以同时列出。",
  }],
  [core + "world-state.ts", "world", {
    WorldState: "某一时刻的现场快照，列出角色位置、活动、物件和可选动作。",
  }],
  [host + "services/actor-actions.ts", "actor", {
    Act: "接收动作标识及参数，返回当前任务的处理结果。",
  }],
  [host + "world-client.ts", "world", {
    OpenScene: "打开居住场景，返回初始状态和用于发送请求、关闭场景的方法。",
  }],
  [core + "cognition/actor-session.ts", "actor", {
    ActorSession: "记录角色会话标识、已处理到的消息位置和可复用的模型会话句柄。",
    ActorAudience: "本轮交谈的世界、频道和可选范围，用于标明哪些经历发生在别处。",
  }],
  [core + "cognition/actor-memory.ts", "memory", {
    ActorMessage: "角色日志中的一条来信或发言记录。通过设备主动发送的消息可凭平台回执单独入档。",
    ActorScene: "供本轮回忆的场景或时期摘要及关键事实。",
  }],
  [core + "cognition/actor-turn.ts", "actor", {
    ActorFrame: "汇集角色的近期对话、记忆和生活经历。各处的对话按入档顺序排列，共用本轮的篇幅预算。",
    ActorBinding: "核对安装授权后得到的角色、项目、私有目录和来源信息。",
  }],
  [core + "cognition/types.ts", "memory", {
    LiveConversationTurn: "供后台整理的一轮对话，分开记录来信、角色表达的私有想法（OS）和对外发言。私有表达可以留空。",
    MemoryItem: "单轮归档。保留原始输入，并区分私有想法（OS）和行动各自的预测值与提交值。",
    SceneMemoryIndexItem: "场景整理（D0）把符合条件的回合归为一个场景。索引保存摘要、关键事实和可选的原文位置。",
    EpochMemoryIndexItem: "索引压缩（D1）把多个场景归入同一时期，保留时期摘要和来源场景编号。",
    CompanionCognitiveState: "角色保存的人格、记忆索引和各会话的整理进度。",
  }],
  [host + "services/chat-session.ts", "actor", {
    PersonaChatSession: "单个角色的聊天存档，包含消息列表、重置标识和会话进度。",
    PersonaChatMessage: "带有消息编号的聊天记录，可附带表达方式和世界动作回执。",
  }],
  [host + "services/companion-runtime.ts", "resources", {
    CompanionRuntime: "宿主接收来信、安排延后处理和协调记忆整理的服务。",
    CompanionRuntimeDeps: "创建托管服务所需的数据目录、配置、媒体暂存区和可选的角色与世界接口。",
  }],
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
  "UseEmaPlugin.personas": "角色卡插件交给工坊的是名称、标识和读取素材目录的函数。工坊据此列出可导入的角色卡。",
  "UseEmaPlugin.worlds": "插件声明世界标识、能力和配置项，并提供已安装模块的地址。宿主收集这些信息，World 子进程调用 createWorld 创建适配器。",
  "UseEmaPlugin.rooms": "房间插件登记一个接收启动函数的回调。宿主把启动函数交给插件，插件核对本机配对后再请求宿主打开 Room。",
  "PluginLibraryModule.cards": "插件提供名称、简介和分类，Penguin 据此在插件库展示卡片。",
  "PluginLibraryModule.skills": "插件提供技能名称和说明文件目录，供宿主加载。执行命令时仍需核对调用者的权限。",
  "PluginLibraryModule.workbenches": "插件登记工作台名称和入口目录，Penguin 据此打开对应界面。",
  "HttpModule.routes": "插件声明请求路径的公共前缀和认证要求。Penguin 按前缀把请求交给绑定的处理器。",
  "PluginCliCommandsProvider.commands":
    "插件把命令名和处理函数交给 Penguin。以 penguin ema 开头的命令经此执行，独立的 ema 命令由核心包分派。",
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
  const types = contracts.flatMap(([file, guide, descriptions]) =>
    Object.entries(descriptions).map(([name, purpose]) => ({
      file,
      name,
      purpose,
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
      "包是工作区中有独立 `package.json` 的代码或素材目录。按职责找到包后，打开目录名可查导出入口、插件模块和依赖。",
      "## 包与职责",
      table(["目录", "类别", "职责"], all.map(summary)),
      "## 如何读依赖",
      "依赖来自包清单，包含开发依赖。宿主还通过贡献槽接收插件扩展。例如，QQ 插件依赖核心包 ema，同时向 use-ema 登记适配器。use-ema 无须把 QQ 插件列为依赖。" +
        " " + link("贡献槽", "slots"),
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
        p.boundary + " " + link("查看运行路径", guide),
        "## 入口与导出",
        [manifest, owned.length && fileLink("ifaces.json", "packages/" + dir + "/ifaces.json")]
          .filter(Boolean)
          .join(" · "),
        table(
          ["导出路径", "对应源码", "构建产物"],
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
        "依赖本包的工作区包：" + list(all.filter((q) => depends(q).includes(p)).map((q) => pkg(q.dir))),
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
      "模块是 Penguin 按插件清单 `ifaces.json` 的 `plugin.modules` 加载的类。模块通过贡献槽向宿主登记扩展。打开模块名可查它使用、提供的接口和绑定的实现。",
      "## 模块装配",
      table(
        ["模块", "职责", "所属包", "贡献槽"],
        modules.map((m) => [mod(m.name), packages[m.dir][1], pkg(m.dir), list(Object.keys(m.contributes).map(slot))]),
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
        packages[m.dir][2],
        "## 注入与提供",
        "使用的接口（`@Use`）：" + list(use(m)),
        "提供的接口（`@Provide`）：" + list(provide(m)),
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
      ["接口或类型", "用途", "声明包", "成员数"],
      items.map(({ name, purpose, dir, node }) => [
        iface(name), purpose, pkg(dir), (node.members ?? node.type?.members)?.length ?? "—",
      ]),
    );
  add(
    "interfaces",
    "索引",
    "接口",
    page(
      "接口与数据契约",
      "插件接口规定宿主和插件向彼此提供什么服务。运行时契约规定调用双方传入什么、返回什么。打开名称可查源码中的完整声明，包含内部类型。",
      "## 插件声明",
      "这些接口登记在插件清单 `ifaces.json` 中。依赖注入指宿主把提供方的实现交给使用它的模块。",
      inventoryRows(types.filter((t) => pluginIfaces.has(t.name))),
      "## 运行时契约",
      "例如，适配器用 `EmaInput` 表示一次输入，角色用 `ActorMessage` 记录已提交的对话。两者的来源字段可以对照，写入时机不同。",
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
        t.purpose,
        list([pkg(t.dir), fileLink(code(t.name), t.file), link("相关运行路径", t.guide)]),
        wiring && "## 依赖注入",
        wiring &&
          "提供者：" +
            (providers.join(" · ") || "Penguin 宿主") +
            "。使用方：" +
            (consumers.join(" · ") || "工作区模块未通过 `@Use` 直接引用") +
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
      "贡献槽是模块接收扩展的入口。例如，多个世界插件都可把适配器登记到 `UseEmaPlugin.worlds`。贡献项数来自工作区声明，实际加载哪些插件取决于本机安装。",
      "## 扩展点",
      table(
        ["槽", "接收方", "贡献项数"],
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
      "符号指手册引用的函数、类、成员或类型。打开符号可定位源码声明，打开相关主题可回到它参与的运行步骤。每个包的详情页列出可供其他包导入的入口。" +
        " " + link("工作区包", "packages"),
      ...[...sections].map(
        ([name, items]) => "## " + name + "\n\n" + table(["源码符号", "所属包", "相关主题"], items),
      ),
    ),
  );
  return graph;
}
