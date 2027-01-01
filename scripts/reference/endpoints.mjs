// Index explicit dispatch branches. A router registration isn't a promise about HTTP verbs.
import ts from "typescript";

const host = "plugins/use-ema/src/";
const registry = host + "routes/index.ts";
const terminal = "packages/ema/src/cli/";
function walk(node, visit) {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

// Follow the registered spreads and local policy constants without running the plugin.
export function workbenchRoutes(ast) {
  const routes = new Map();
  function collect(file, symbol) {
    const { statements } = ast(file);
    const vars = new Map(statements.filter(ts.isVariableStatement)
      .flatMap(s => s.declarationList.declarations.map(d => [d.name.text, d.initializer])));
    function properties(value) {
      if (!value) return;
      if (ts.isIdentifier(value)) return properties(vars.get(value.text));
      if (ts.isSatisfiesExpression(value) || ts.isAsExpression(value)) return properties(value.expression);
      if (ts.isObjectLiteralExpression(value)) return value.properties;
    }
    function policy(value, result) {
      for (const field of properties(value) ?? []) {
        if (ts.isSpreadAssignment(field)) policy(field.expression, result);
        else if (["access", "edit", "studioOnly"].includes(field.name.text))
          result[field.name.text] = ts.isStringLiteral(field.initializer) ? field.initializer.text : JSON.parse(field.initializer.getText());
      }
      return result;
    }
    const table = properties(vars.get(symbol));
    if (!table) throw Error("Check operation table: " + file);
    for (const node of table) {
      if (ts.isSpreadAssignment(node)) {
        const name = node.expression.getText();
        const source = statements.filter(ts.isImportDeclaration).find(s =>
          s.importClause?.namedBindings?.elements?.some(e => e.name.text === name))?.moduleSpecifier.text;
        const stem = source?.match(/^\.\/([\w-]+)\.js$/)?.[1];
        if (!stem) throw Error("Check workbench route import: " + name);
        collect(host + "routes/" + stem + ".ts", name);
        continue;
      }
      const key = node.name.text;
      const match = key?.match(/^([A-Z]+) (\/\S*)$/);
      if (!match || routes.has(key)) throw Error("Invalid or duplicate workbench route: " + key);
      routes.set(key, policy(node.initializer, { method: match[1], path: match[2], file, node }));
    }
  }
  collect(registry, "routes");
  return [...routes.values()];
}

export function endpoints(
  { ast, declaration, add, read },
  slots,
  { code, link, fileLink, at, lineOf, table, page, mod, slot },
  packages,
) {
  const http = slots.get("HttpModule.routes");
  const commands = slots.get("PluginCliCommandsProvider.commands");
  function mount(id, auth) {
    const route = http.find(({ c }) => c.id === id)?.c;
    if (route?.auth !== auth) throw Error("Review HTTP mount and authentication: " + id);
    return route.prefix;
  }
  const mcp = mount("UseEmaRoutes.mcp", "none");
  const admin = mount("UseEmaRoutes.routes", "user");
  const vrc = "plugins/ema-world-vrc/src/";
  const desktop = mount("EmaVrcRoutes.routes", "user") + "/desktop/vrc";
  if (!declaration(vrc + "index.ts", "EmaWorldVrcPlugin.setup").getText().includes('"/desktop/vrc"') ||
      !declaration(vrc + "vrc-desktop.ts", "createVrcDesktop").getText().includes('req.method !== "POST"'))
    throw Error("Review VRChat desktop route");
  const actorMcp = "packages/ema-actor/src/mcp.ts";
  const registrations = new Map(), tools = [];
  walk(declaration(actorMcp, "ActorMcp.routes"), (n) => {
    if (ts.isCallExpression(n) && n.expression.name?.text === "registerTool")
      registrations.set(n.arguments[0].text, n);
  });
  const actionFile = "packages/ema-action/src/index.ts";
  const actionInputs = declaration(actionFile, "ActionInputs").type.members;
  function tool(name, type, section) {
    const node = registrations.get(name);
    if (!node) throw Error("Missing EMA tool: " + name);
    const argument = actionInputs.find((m) => m.name.text === name)?.type;
    const shape = type === "ActionInputs" ? argument
      : argument?.typeName?.text === type && declaration(actionFile, type).type;
    if (!shape || !ts.isTypeLiteralNode(shape)) throw Error("Check ActionInputs against " + type);
    const fields = shape.members.map((m) => m.name.text + (m.questionToken ? "?" : ""));
    const input = node.arguments[1].properties.find((p) => p.name?.text === "inputSchema")?.initializer;
    const schema = input?.expression?.name?.text === "refine" ? input.expression.expression : input;
    const inputs = schema?.arguments[0].properties.map((p) =>
      p.name.text + (p.initializer.expression?.name?.text === "optional" ? "?" : ""));
    if (inputs?.join() !== fields.join()) throw Error("Check MCP input against " + type);
    const symbol = "mcp__ema__" + name;
    tools.push({ name: symbol, file: actorMcp + "#L" + lineOf(node), topics: new Map([[section, "http:" + section]]) });
    return link(code(name + "({" + fields.join(",") + "})"), "interfaces/" + type) +
      " · " + at(code(symbol), actorMcp, node);
  }
  const location = (file, node) => at(file.split("/").at(-1), file, node);
  const operations = workbenchRoutes(ast);
  const studio = operations.map(({ path, method, file, node, access, studioOnly, edit }) =>
    [code(method + " " + path), code(access ?? "user"), studioOnly ? "—" : "可用", edit ? "支持" : "—", location(file, node)]);
  const groups = [
    [
      "World 子进程 · Hub 与内建通道",
      ["packages/ema-world/src/world-hub.ts", "packages/ema-penguin/src/channel-world.ts"],
      "WorldHub 列出已登记的路由，包括宿主提供的路由名称。内建频道可查消息。",
    ],
    [
      "VRChat",
      [vrc + "vrc.ts"],
      "启用插件并在 Penguin 中指定 `agentId` 后，World 只提供状态查询。本机桌面入口另走 " +
        code("POST " + desktop) + "。" + fileLink(code("createVrcDesktop"), vrc + "vrc-desktop.ts") +
        " 核对本机同源请求；`prepare` 取得的短期凭据须在用户确认后随 `open` 交回。",
    ],
    [
      "World 子进程 · 书架、贴图与浏览",
      ["packages/ema/src/world/hub-sticker-surf-routes.ts"],
      "`GET /world/personal/discoveries?persona=ID` 只查获准来源的本地缓存。`q` 匹配来源、标题或摘录，`count` 为匹配总数。`offset` 从 0 起，每页最多 24 条。查询不刷新来源、不开页、不记翻阅。只有宿主的角色通道可以提交翻阅请求。",
    ],
    [
      "Penguin 宿主 · 认知、记忆与备忘",
      ["cognitive", "memory-memo"].map(
        (n) => "packages/ema/src/world/hub-" + n + "-routes.ts",
      ),
      "宿主用 `/world/pending` 查询待处理的来信。`GET /world/memory/scenes` 列出记忆索引，`epoch` 展开一个时期包含的场景，`scene` 按场景编号从原文档案读取回合，不依赖索引可读。",
    ],
    [
      "QQ Bot",
      ["plugins/ema-world-qqbot/src/world-routes.ts"],
      "适配器按频道查询、发送或撤回消息。被动回复受平台窗口约束；主动发言受限时查连接状态。发送结果核对原频道和平台返回的消息编号。",
    ],
    [
      "Web",
      ["plugins/ema-world-web/src/web-routes.ts"],
      "Web 聊天室默认使用 `/world/web` 前缀。客户端用 `/input` 提交事件，按会话从 `history` 读取近期发布记录，或通过 `stream` 订阅后续事件。",
    ],
    [
      "Bilibili",
      [
        "plugins/ema-world-bilibili/src/world.ts",
        "plugins/ema-world-bilibili/src/world-routes.ts",
      ],
      "弹幕、私信、评论回复和点赞分别指定 `roomId`、`mid`、`targetId` 和 `postId`，点赞另需 `commentId`。`accepted` 仅表示发送端接受了请求，不代表送达。发布动态取得 `dynamicId` 才记为 `published`。",
    ],
  ];
  const hub = groups.flatMap(([title, files, purpose]) => {
    const rows = [];
    for (const file of files) {
      const prev = rows.length;
      walk(ast(file), (n) => {
        const record = (route) => rows.push([code(route), location(file, n)]);
        if (ts.isIfStatement(n) && title === "Bilibili") {
          const cond = n.expression.getText();
          for (const m of cond.matchAll(
            /subpath\s*===\s*"([^"]+)"|subpath\.startsWith\("([^"]+)"\)/g,
          )) {
            record("/world/bilibili/" + (m[1] || m[2] + "*"));
          }
        }
        if (!ts.isCallExpression(n)) return;
        const callee = n.expression.getText().split(".").at(-1);
        const arg = n.arguments[0];
        if (callee === "serveMemory") record("/world/memory/" + arg.text);
        if (callee !== "serve" || !arg) return;
        if (ts.isStringLiteralLike(arg)) record(arg.text);
        else if (
          ts.isTemplateExpression(arg) &&
          arg.templateSpans[0].expression.getText() === "base"
        )
          record("/world/web" + arg.templateSpans[0].literal.text);
      });
      if (prev === rows.length) throw Error("Review router in " + file);
    }
    return ["## " + title, purpose, table(["注册路径或分派前缀", "源码"], rows)];
  });
  const room = "plugins/ema-world-room/src/device.ts",
    real = "plugins/ema-world-real/src/admin.ts";
  const extra = [];
  walk(declaration(room, "homeRoutes"), (n) => {
    if (
      ts.isCallExpression(n) &&
      n.expression.name?.text === "includes" &&
      n.arguments[0]?.getText() === "action"
    )
      for (const x of n.expression.expression.elements)
        extra.push(["Room", code("/" + x.text), "POST", location(room, n)]);
  });
  walk(declaration(real, "ownerRoutes"), (n) => {
    if (!ts.isCallExpression(n) || n.expression.expression?.getText() !== "app") return;
    const [route] = n.arguments;
    if (!ts.isStringLiteral(route)) throw Error("Review Real World route");
    extra.push(["Real World", code(route.text), n.expression.name.text.toUpperCase(), location(real, n)]);
  });
  if (!extra.some(([plugin]) => plugin === "Real World")) throw Error("Missing Real World routes");
  add(
    "http",
    "索引",
    "HTTP 路由",
    page(
      "HTTP 路由",
      "Penguin 按插件前缀选择处理器，再用相对路径和请求方法找到具体操作。下表列出源码中可以注册的路径；是否已启用取决于本机安装和配置。",
      "## 插件前缀",
      slot("HttpModule.routes") + " · " + link("World：观察、行动与回执", "world"),
      table(
        ["模块", "挂载前缀", "宿主认证", "顺序", "贡献标识", "绑定"],
        http.map(({ name, c, bind }) => [mod(name), code(c.prefix), c.auth, c.order, code(c.id), bind]),
      ),
      fileLink(code("ActorMcp.routes"), actorMcp) + " 只把 " + code("POST " + mcp) +
        " 交给 MCP SDK。请求的 `Host` 必须是回环地址，且不能带 `Origin`。表中的 `none` 表示不走工坊的用户认证。",
      link("角色工具", "interfaces/ActorTool") + "固定为发言、行动和回忆。增删 World 不改变工具名和参数结构，本轮可访问的世界和对象按实际授权提供。",
      fileLink(code("ActorMcp.call"), actorMcp) + " 先定位本轮引用，再核对同一会话" +
        link("主任务正在执行的工具调用", "interfaces/PenguinRunningTools") +
        "。工具名和完整参数必须一致。同一任务按调用编号分别受理，每个编号只用一次。排到执行时还要确认任务和调用仍然有效。",
      "## 角色的对外发言",
      tool("post", "PostInput", "角色的对外发言"),
      "工坊私聊、Room 和 QQ 都要显式调用 `post` 才能发言。任务结束时的普通文字是角色的私语，不会自动发给对方。",
      "`to` 指向本轮可达的对象。回复原频道、向来访者说话、" + link("主动联系 QQ 群", "world:qq-来信与主动联系") +
        "各用对应的引用。World 负责使用设备，客户端负责台词的声音表现。",
      "`messages` 至少包含一段非空正文。工坊和 Room 私聊每轮接受一次发言，多段用换行合成一句台词。QQ 回复逐条发送。观察中向来访者说话或主动联系 QQ 群，每个对象只收一条。`queued` 只表示排队，发言以" +
        link("实际回执", "actor:提交与回执") + "为准。",
      "## 现场行动与回忆",
      tool("act", "ActInput", "现场行动与回忆"),
      "`here` 指向" + link("本轮可访问的世界", "interfaces/Worlds") + "。只传 `here` 返回 `worlds`；加上 `world` 可查这个世界的操作和参数。",
      "已知操作可以直接调用。`action` 必须指明 `world`，`args` 只能跟随 `action`。下表是" + link("现有 World 的例子", "world:世界与适配器") + "，当下能用哪些，以本轮授权和执行时的现场为准。",
      table(["world", "action 与 args", "实际含义"], [
        [code("room"), "`inspect({object?})` · `move({object})` · `listen({object: 'visitor'})`", "自述含 `description` 和无需指定物件的 `verbs`。用 `inspect` 查现场，指定 `object` 则查该对象的动词。侧耳听时，`action` 填 `listen`，`args` 填 `{object: 'visitor'}`，仍须核对" + link("当时的许可", "perception:交谈与原位动作") + "。"],
        [code("shelf"), "`list({q?, offset?})` · `open({item})`", "`q` 在来源、标题、作者和分类中查" + link("在架条目", "world:公共书架") + "。有 `nextOffset` 时用它作下次的 `offset`；已有 `item` 可直接翻开。"],
        [code("bilibili"), "`inspect` · `watch` · `listen`，传 `{url}`", "只查本批来信中可用的视频，分别取文字、抽样画面或音频片段。"],
        [code("sight"), "`observe` · `lookAround` · `lookAt` · `inspect` · `keepPhoto`", "环视的 `target` 填 left 或 right；看向和细看用目标 ID。取景时可用 `focus` 指定细节。"],
        [code("invitation"), "`offer({activity, when})` · `withdraw({ref})` · `answer({ref, state})`", "记录发出的邀请、撤回或对方的回应，不代替发言。"],
      ]),
      "例如 `act({here, world: 'room', action: 'move', args: {object: 'desk'}})` 请求走到书桌旁。是否生效看" + link("执行回执", "world:行动与回执") + "；`started` 只表示已经开始。",
      tool("recall", "ActionInputs", "现场行动与回忆"),
      "本轮给出 `from` 才能回想，与是否有收件对象 `to` 无关。`query` 填记得的一段原话。默认记忆忽略大小写和空白后按连续文字匹配，不分词，也不做语义搜索。例如「约定 第三章」匹配不到「约定明天读第三章」。 " +
        link("近期对话与主动回想", "memory:近期对话的选取"),
      "## Studio 与工坊",
      link("Studio", "packages/ema-studio") + " 和独立 Room 访问伙伴原机的 " + code(admin) + "。" + fileLink("操作表", registry) + "登记 " + operations.length + " 项。`:id` 标识伙伴，不证明调用者身份。路径参数逐段编码，不在查询或正文重复传。",
      fileLink(code("createUseEmaRoutes"), host + "routes.ts") + " 要求 Penguin 用户认证。`admin` 限桌面或密码登录的管理员；`scope`、`project` 和 " + link("编辑回执", "boot:管理操作与回执") + "（`X-Ema-Edit`）还要核对账号和默认项目。`world` 另查请求来源和工坊审批标头。",
      "进程内 SDK " + fileLink(code("handleWorkbenchRequest"), host + "module.ts") + " 共用其中 " + operations.filter(r => !r.studioOnly).length + " 项，方法和路径相同，`query`、`body` 分开传。SDK 只供可信调用方使用，不做 Penguin 用户认证；`project` 仍限默认项目。仅限 HTTP 的操作返回 404。",
      table(["方法与相对路径", "HTTP 身份", "SDK", "编辑回执", "声明"], studio),
      link("工坊消息与 Room 回合", "storage:私聊回执与重试") + "按伙伴、来源和项目核对编号。工坊对消息集合用 POST 发信，DELETE 重置。独立 Room 用 PUT 提交指定回合，GET 只查结果。",
      "## Room 与 Real World",
      "Room 的 `/status` 查询本机配对，`/open` 在房间就绪后返回访问地址。现实世界插件只查询城市，不保存来源。" + fileLink("跨世界审批", "docs/WORLD-ACCESS.md") + "由工坊提交给 EMA 服务，不经 Room 或 `/world/` 路由转交。",
      table(["插件", "相对路径", "方法", "分派"], extra),
      "## World 路由约定",
      "下列 `/world/` 路径也接在 EMA 服务前缀后。宿主路由器先处理请求，没有匹配时才通过进程间通信（IPC）转给 World 子进程。`:id` 表示路径参数，`*` 表示处理器继续解析余下的路径。路由入口：" +
        " " + fileLink(code("createUseEmaRoutes"), host + "routes.ts"),
      ...hub,
    ),
  );

  const cli = terminal + "index.ts",
    teacher = host + "teacher.ts";
  const purpose = {
    sandbox: "查看沙箱状态、核对可执行文件或生成平台配置。",
    world: "列出路由、读取资源、提交动作或安排延后处理。`ema world post` 供人手动提交请求，不能代替角色的发言工具。",
    schedule: "查看或取消旧排期。旧排期不会唤醒角色。",
    memory: "列出场景和时期，按场景编号读原文，或按时期编号查所属场景。",
    memo: "记录、查询和更新待办、备忘或书签。",
    "places.list": "列出指定角色的书架来源，不启动推荐接收器。",
    sticker: "保存、查找或移除角色的表情素材。",
    wash: "将角色脚本整理成按场景和回合排列的训练数据。",
    persona: "查看、初始化或同步角色配置与 AGENTS.md。",
    train: "用场景数据训练角色，保存训练检查点。",
    eval: "对比基线和候选版本，输出多轮对话评估结果。",
    compact: "按指定会话压缩记忆并更新索引。",
    dream: "用训练引擎复盘、评分并评估人格调整。可持续监测会话，不触发前台联想。",
  };
  const rows = [], options = [], keys = new Set();
  let actions;
  function names(key, aliases = []) {
    return [key, ...aliases].map((k) => {
      if (!k || keys.has(k)) throw Error("Review EMA command: " + k);
      keys.add(k);
      return code("ema " + k.replaceAll(".", " "));
    }).join(" / ");
  }
  const builtins = terminal + "commands.ts";
  for (const entry of declaration(builtins, "builtins").initializer.elements) {
    const field = (key) => entry.properties.find((p) => p.name?.text === key)?.initializer;
    const key = field("key").text;
    const aliases = field("aliases")?.elements.map((n) => n.text);
    const run = field("run");
    const handler = run?.body.expression?.name?.text;
    if (!purpose[key] || !handler) throw Error("Document EMA command: " + key);
    rows.push([names(key, aliases), purpose[key], at("内建", builtins, field("key")), at(handler, builtins, run)]);
  }
  for (const { dir, base, meta, entries } of packages) {
    const spec = meta.emaCli;
    if (!spec) continue;
    const file = base + "package.json";
    const line = read(file).split("\n").findIndex((s) => /"emaCli"\s*:/.test(s)) + 1;
    const cliEntry = entries.find((e) => e.key === "./cli");
    const start = cliEntry && ast(cliEntry.file).statements.find((n) =>
      ts.isExportAssignment(n) || n.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword));
    if (!line || !spec.summary?.zh || !start) throw Error("Review CLI contribution: " + dir);
    rows.push([names(spec.key, spec.aliases), spec.summary.zh, fileLink(dir, file + "#L" + line), at("./cli", cliEntry.file, start)]);
  }
  walk(declaration(teacher, "teacherCommand"), (n) => {
    if (!ts.isCallExpression(n)) return;
    const [name, description] = n.arguments;
    if (n.expression.name?.text === "argument" && name.text === "<action>")
      actions = description.text.split(" | ").map(code);
    if (n.expression.name?.text === "option")
      options.unshift([code(name.text), description.text, location(teacher, n.expression.name)]);
  });
  if (!rows.length || !actions?.length || !options.length) throw Error("Review CLI dispatch");
  add(
    "cli",
    "索引",
    "CLI 命令",
    page(
      "CLI 命令",
      "管理员用 `penguin ema setup` 查询状态或管理接入。独立的 `ema` 命令供人操作世界、查询记忆和训练。角色使用 MCP 工具" +
        link("发言", "http:角色的对外发言") + "、" + link("行动和回忆", "http:现场行动与回忆") + "。",
      "## Penguin 与 Teacher",
      slot("PluginCliCommandsProvider.commands") +
        " · " +
        fileLink(code("teacherCommand"), teacher),
      table(
        ["命令", "作用", "绑定"],
        commands.map(({ c, bind }) => [
          code("penguin " + c.key.replaceAll(".", " ")),
          c.summary.zh,
          bind,
        ]),
      ),
      "工坊老师 Ema 只用管理命令查询和排障。用户要修改设置时，Ema 在回复里" + link("预填编辑卡", "boot:入口对照") + "，由用户核对并保存。",
      "`penguin ema setup memory <id>` 只查宿主本次运行中已有的整理状态，不会启动整理或返回对话原文。" +
        " " + link("回忆的验证", "memory:回忆的验证"),
      "可用操作：" + actions.join(" · ") + "。",
      "## Teacher 选项",
      "`inspect` 和 `memory` 只查询状态。管理员通过命令提交变更需要 `--confirm`。命令行新建角色默认开启自主活动，添加 `--pause` 可让它保持暂停。开启或恢复自主活动后，即使无人交谈也可能产生模型费用。",
      table(["选项", "命令帮助原文", "源码"], options),
      "## 核心 ema",
      "[终端入口](../../packages/ema/src/cli/bin.ts)调用下表中的内建命令和可选命令。[构建时](../../packages/ema/build.mjs)读取 `emaCli` 声明；`ema --help` 只列出本机能找到入口的命令。执行时按命令名或别名加载实现。" +
        " " + fileLink(code("runEmaCli"), cli) + " · " + link("宿主与启动", "boot"),
      table(["命令或别名", "用途", "声明", "处理入口"], rows),
      "`ema world` 访问运行中的宿主或 `--url` 指定的服务。B 站结果可由[插件格式化](../../plugins/ema-world-bilibili/src/cli.ts)。`--raw` 不加载展示逻辑。",
    ),
  );
  if (tools.length !== registrations.size || tools.length !== actionInputs.length)
    throw Error("Review EMA tool registrations");
  return tools;
}
