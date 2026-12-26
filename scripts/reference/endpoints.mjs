// Index explicit dispatch branches. A router registration isn't a promise about HTTP verbs.
import ts from "typescript";

const host = "packages/use-ema/src/";
const core = "packages/ema/src/";
function walk(node, visit) {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

export function endpoints(
  { ast, declaration, add },
  slots,
  { code, link, fileLink, at, table, page, mod, slot },
) {
  const http = slots.get("HttpModule.routes");
  const commands = slots.get("PluginCliCommandsProvider.commands");
  const location = (file, node) => at(file.split("/").at(-1), file, node);
  const studio = [];
  const files = [
    "module.ts",
    "routes/archive-backup.ts",
    "routes/backup-snapshot.ts",
    "routes/world-budget.ts",
  ];
  for (const file of files.map((f) => host + f)) {
    walk(ast(file), (n) => {
      if (!ts.isIfStatement(n)) return;
      const when = n.expression.getText();
      const verbs = [...when.matchAll(/req\.method\s*===\s*"(\w+)"/g)].map((m) => m[1]);
      if (!verbs.length) return;
      const paths = [...when.matchAll(/routePath\s*===\s*"(\/[^"]*)"/g)].map((m) => m[1]);
      if (when.includes("budgetApprovalMatch")) paths.push("/budget/approvals/:id");
      for (const route of paths) studio.push([code(route), verbs.join(" / "), location(file, n)]);
    });
  }
  // Delegated handlers: pin both the path and the implementation, not a guessed verb from an outer guard.
  for (const [route, verbs, file, name] of [
    ["/settings/voice", "GET / POST", "services/voice-setup.ts", "voiceSetup"],
    ["/desktop/vrc", "POST", "services/vrc-desktop.ts", "createVrcDesktop"],
    ["/access/worlds", "GET / POST", "routes/world-access.ts", "worldAccessRoute"],
    ["/persona/voice", "POST", "routes.ts", "createUseEmaRoutes"],
    ["/persona/origin-taste", "GET / POST", "services/origin-store.ts", "originRequest"],
  ]) {
    if (!ast(host + "routes.ts").text.includes('"' + route + '"'))
      throw Error("Review Studio route: " + route);
    studio.push([code(route), verbs, fileLink(code(name), host + file)]);
  }
  const groups = [
    [
      "World 子进程 · Hub 与内建通道",
      [core + "world-hub.ts", core + "worlds/penguin-channel-world.ts", core + "worlds/vrc.ts"],
      "WorldHub 汇总宿主和世界适配器登记的路由。内建频道可查消息；启用 VRChat 适配器后还可查它的连接状态。",
    ],
    [
      "Penguin 宿主 · 认知、记忆与素材",
      ["cognitive", "memory-memo", "sticker-surf"].map(
        (n) => host + "routes/hub-" + n + "-routes.ts",
      ),
      "这些请求由宿主处理。例如，`/world/pending` 查询待处理的来信，`/world/memory/scene` 按场景读取记忆。",
    ],
    [
      "QQ Bot",
      ["packages/ema-world-qqbot/src/world-routes.ts"],
      "适配器接收平台事件，按频道查询、发送或撤回消息。发送结果要核对回复所在的频道和平台返回的消息编号。",
    ],
    [
      "Web",
      ["packages/ema-world-web/src/web-routes.ts"],
      "Web 聊天室默认使用 `/world/web` 前缀。客户端用 `/input` 提交事件，按会话从 `history` 读取近期发布记录，或通过 `stream` 订阅后续事件。",
    ],
    [
      "Bilibili",
      [
        "packages/ema-world-bilibili/src/world.ts",
        "packages/ema-world-bilibili/src/world-routes.ts",
      ],
      "可按频道读取弹幕、评论或私信，也可查询可用动作并提交请求。账户登录状态与具体动作的结果分别返回。",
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
        if (callee === "serveStatus") record("/world/" + arg.text + "/status");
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
  const room = "packages/ema-world-room/src/device.ts",
    real = "packages/ema-real-world/src/admin.ts";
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
    if (!ts.isIfStatement(n)) return;
    const match = n.expression.getText().match(/path\s*===\s*"(\/[^"]+)"/);
    if (match)
      extra.push([
        "Real World",
        code(match[1]),
        n.expression.getText().includes('"GET"') ? "GET" : "POST",
        location(real, n),
      ]);
  });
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
        ["模块", "挂载前缀", "认证", "顺序"],
        http.map(({ name, c }) => [mod(name), code(c.prefix), c.auth, c.order]),
      ),
      "## Studio 与工坊",
      "Studio 是 EMA 工坊。以下路径接在 " +
        mod("UseEmaPlugin") +
        " 的挂载前缀后。例如，`GET /persona/chat` 读取聊天记录，`POST /persona/chat` 发送消息或重置会话。`POST /persona/chat/receipt` 按回合编号提交或查询结果。",
      table(["相对路径", "方法", "分派或处理器"], studio),
      "## Room 与 Real World",
      "这两组管理请求各用本插件的前缀。Room 的 `/status` 查询本机配对，`/open` 在房间就绪后返回访问地址。现实世界插件（Real World）供所有者查询状态、搜索城市和配置数据源。跨世界访问由工坊的 `/access/worlds` 审批。",
      table(["插件", "相对路径", "方法", "分派"], extra),
      "## World 路由约定",
      "下列 `/world/` 路径也接在工坊插件前缀后。" +
        fileLink(code("createUseEmaRoutes"), host + "routes.ts") +
        " 先把请求交给宿主路由器。没有匹配时，宿主才通过进程间通信（IPC）转给 World 子进程。`:id` 表示路径参数，`*` 表示处理器继续解析余下的路径。",
      ...hub,
    ),
  );

  const cli = core + "cli.ts",
    teacher = host + "services/teacher-setup.ts";
  const purpose = {
    sandbox: "查看沙箱状态、核对可执行文件或生成平台配置。",
    world: "列出路由、读取资源、提交动作或安排延后处理。",
    schedule: "设置、列出或取消角色为自己安排的提醒。",
    memory: "列出场景，按场景或时期标识读取记忆。",
    memo: "记录、查询和更新待办、备忘或书签。",
    places: "列出已配置的内容来源或接收 Telegram 推荐。",
    sticker: "保存、查找或移除角色的表情素材。",
    qq: "配置 QQ 连接、查看状态或发送消息。",
    bilibili: "扫码登录 B 站或发布动态。",
    dataset: "将角色脚本整理成按场景和回合排列的训练数据。",
    persona: "查看、初始化或同步角色配置与 AGENTS.md。",
    train: "用场景数据训练角色，保存训练检查点。",
    eval: "对比基线和候选版本，输出多轮对话评估结果。",
    compact: "按指定会话压缩记忆并更新索引。",
    dream: "整理新增回合和记忆索引，可持续监测变化。",
  };
  const rows = [],
    aliases = [],
    options = [];
  let actions;
  walk(declaration(cli, "runEmaCli"), (n) => {
    if (!ts.isCaseClause(n)) return;
    aliases.push(code("ema " + n.expression.text));
    if (!n.statements.length) return;
    const call = n.statements[0].expression;
    const description = purpose[n.expression.text];
    if (!description) throw Error("Document EMA command: " + n.expression.text);
    rows.push([
      aliases.splice(0).join(" / "),
      description,
      at(call.expression.getText(), cli, n),
      call.expression.getText() === "runPluginWorldCli" ? code(call.arguments[2].text) : "—",
    ]);
  });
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
      "命令行（CLI）有两个入口。`penguin ema` 调用 Penguin 宿主中的插件，处理当前任务或管理角色。独立的 `ema` 命令提供世界操作、记忆查询和训练工具。",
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
      "`penguin ema act` 不带参数时查看当前现场，带动作标识时返回处理结果。" +
        fileLink(code("ActorActions"), host + "services/actor-actions.ts") +
        " 核对调用者的项目、角色和会话，只接受当前任务的请求。见" + link("角色会话", "actor") + "。",
      "教师助手（Teacher）通过 `penguin ema setup` 管理接入，返回 JSON 格式的状态或操作结果。可用操作：" +
        actions.join(" · ") +
        "。",
      "## Teacher 选项",
      "`inspect` 只查询状态。提交变更需要 `--confirm`。新建角色默认开启自主活动，添加 `--pause` 可让它保持暂停。开启或恢复自主活动后，即使无人交谈也可能产生模型费用。",
      table(["选项", "命令帮助原文", "源码"], options),
      "## 核心 ema",
      fileLink(code("runEmaCli"), cli) +
        " 按首个参数选择处理函数。`ema world` 访问正在运行的宿主或 `--url` 指定的服务。QQ 和 B 站专用命令调用相应插件导出的函数。见" +
        link("宿主与启动", "boot") + "。",
      table(["命令或别名", "用途", "分派函数", "插件导出"], rows),
    ),
  );
}
