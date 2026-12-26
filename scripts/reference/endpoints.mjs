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
    ],
    [
      "UseEma · 认知、记忆与素材",
      ["cognitive", "memory-memo", "sticker-surf"].map(
        (n) => host + "routes/hub-" + n + "-routes.ts",
      ),
    ],
    ["QQ Bot", ["packages/ema-world-qqbot/src/world-routes.ts"]],
    ["Web", ["packages/ema-world-web/src/web-routes.ts"]],
    [
      "Bilibili",
      [
        "packages/ema-world-bilibili/src/world.ts",
        "packages/ema-world-bilibili/src/world-routes.ts",
      ],
    ],
  ];
  const hub = groups.flatMap(([title, files]) => {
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
    return ["## " + title, table(["注册路径或分派前缀", "源码"], rows)];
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
      "先选插件前缀，再找相对路径。下表描述源码中的分派，不是当前已开启的服务；具体的身份、请求体和前置条件以处理器为准。",
      "## 插件前缀",
      slot("HttpModule.routes") + " · " + link("World 与输入", "world"),
      table(
        ["模块", "挂载前缀", "认证", "顺序"],
        http.map(({ name, c }) => [mod(name), code(c.prefix), c.auth, c.order]),
      ),
      "## Studio 与工坊",
      "以下路径相对于 " +
        mod("UseEmaPlugin") +
        "。委托处理器的方法标注由手册维护；普通分支取自方法条件。",
      table(["相对路径", "方法", "分派或处理器"], studio),
      "## Room 与 Real World",
      "各自使用本插件的前缀。房间配对和取票在宿主完成；现实世界的管理请求经 UseEma 交给 World 中的 Real 适配器。",
      table(["插件", "相对路径", "方法", "分派"], extra),
      "## World 路由约定",
      "托管端由 " +
        fileLink(code("createUseEmaRoutes"), host + "routes.ts") +
        " 分派。认知与记忆留在 UseEma，其他 World 请求经 IPC 交给子进程的 Hub。下列清单包含条件注册；Web 列出默认前缀，星号表示继续分派。",
      ...hub,
    ),
  );

  const cli = core + "cli.ts",
    teacher = host + "services/teacher-setup.ts";
  const rows = [],
    aliases = [],
    options = [];
  let actions;
  walk(declaration(cli, "runEmaCli"), (n) => {
    if (!ts.isCaseClause(n)) return;
    aliases.push(code("ema " + n.expression.text));
    if (!n.statements.length) return;
    const call = n.statements[0].expression;
    rows.push([
      aliases.splice(0).join(" / "),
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
      "Penguin 插件命令与核心命令行有不同的入口。这里仅列出声明和分派，不执行命令。",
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
      "场景工具：" + fileLink(code("ActorActions"), host + "services/actor-actions.ts") + " 只服务于当前任务。详见 " + link("Actor Session", "actor") + "。",
      "Teacher 动作：" +
        actions.join(" · ") +
        "。查看托管状态不等于恢复运行；创建和恢复可能启动付费模型。",
      "## Teacher 选项",
      table(["选项", "声明说明", "位置"], options),
      "## 核心 ema",
      fileLink(code("runEmaCli"), cli) +
        " 分派以下命令。World 操作经现有宿主或显式指定的端点执行，CLI 不启动角色或 Hub。" +
        link("入口对照", "boot"),
      table(["命令或别名", "分派函数", "插件导出"], rows),
    ),
  );
}
