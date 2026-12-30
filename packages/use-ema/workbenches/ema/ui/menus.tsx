import { useState } from "react";
import {
  AgentAvatar, Button, ChevronDown, Dropdown, GlyphIcon, ICONS, Menu, MenuItem, MenuLabel, MenuSeparator,
} from "@prismshadow/penguin-ui";
import type { StudioAction, StudioActions } from "./view.js";

export function StudioMenu({ mode, actions }: { mode: "modify" | "view"; actions: StudioActions }) {
  const view = mode === "view";
  const [context, setContext] = useState<ReturnType<StudioActions["context"]>>();
  const [pick, setPick] = useState<{ action: StudioAction; label: string }>();
  const open = !!context;
  const people = context?.people ?? [];
  const current = context?.current;
  const single = !current && people.length === 1 ? people[0] : undefined;
  const target = current ?? single?.id;

  // Bind the choice to the person shown when the menu opened, not whoever is active later.
  function toggle(next: boolean) {
    setPick(undefined);
    setContext(next ? actions.context() : undefined);
  }
  function run(action: StudioAction, id?: string) {
    toggle(false);
    actions.open(action, id);
  }
  function item(action: StudioAction, label: string, glyph: string, scope: "person" | "studio" = "person") {
    const next = scope === "person" && !target;
    return <MenuItem label={label} glyph={<GlyphIcon d={glyph} size={18} decor="menu" />}
      danger={action === "reset"} checked={action === "showOs" ? context?.showOs : undefined}
      trailing={next && <GlyphIcon d={ICONS.chevronRight} size={14} />}
      onSelect={() => next ? setPick({ action, label }) : run(action, scope === "person" ? target : undefined)} />;
  }

  // A new panel lets Dropdown put keyboard focus on its first row, including after Back.
  return <Dropdown key={pick?.action} open={open} setOpen={toggle} menuClass="studio-action-menu"
    className={view ? "studio-view-menu" : "studio-modify-menu"}
    portal={view ? { direction: "down", align: "right" } : { direction: "up", align: "left" }}
    button={<Button id={view ? "view-trigger" : "modify-trigger"} size="sm" variant="ghost"
      aria-haspopup="menu" aria-expanded={open} onClick={() => toggle(!open)}
      data-prompt={view ? undefined : "我想认识一个喜欢观星、会主动找我聊天的朋友。"}
      leading={<GlyphIcon d={view ? ICONS.eye : ICONS.penLine} size={18} />}>
      {view ? "查看" : <><span id="teacher-modify">修改</span><span id="companion-modify">伙伴设置</span></>}
      <ChevronDown size={12} />
    </Button>}>
    <Menu label={pick ? "选择伙伴" : view ? "查看" : current ? "伙伴设置" : "修改"} density="sm">
      {pick ? <>
        <MenuItem label="返回" glyph={ICONS.arrowLeft} trailing={pick.label} onSelect={() => setPick(undefined)} />
        <MenuLabel>选择伙伴</MenuLabel>
        {people.map(p => <MenuItem key={p.id} label={p.label}
          description={people.some(other => other.id !== p.id && other.label === p.label) ? p.id : undefined}
          glyph={<AgentAvatar id={p.id} size={22}
            src={p.avatar?.startsWith("data:image/") ? p.avatar : undefined} />}
          onSelect={() => run(pick.action, p.id)} />)}
      </> : view ? <>
        {item("activity", "自主活动", ICONS.sunrise)}
        {item("spending", "今日开销", ICONS.coin)}
        {item("archive", "记忆档案", ICONS.bookOpen)}
        {item("trajectory", "活动足迹", ICONS.history)}
        {item("routine", "日常作息", ICONS.clock)}
        {item("worldStatus", "世界状态", ICONS.globe)}
        {item("training", "塑造记录", ICONS.clipboard)}
        <MenuSeparator />
        {item("showOs", "显示已留感想", ICONS.eye)}
      </> : <>
        <MenuLabel>工坊 · 直接改，不用问 Ema</MenuLabel>
        {item("create", "创建伙伴", ICONS.userPlus, "studio")}
        {item("import", "从备份导入", ICONS.archiveRestore, "studio")}
        {item("voice", "设置语音", ICONS.speaker, "studio")}
        {context?.example && item("example", "试试这句话", ICONS.pencil, "studio")}
        {people.length > 0 && <>
          <MenuLabel><span className="block truncate">{single ? "伙伴 · " + single.label : "伙伴"}</span></MenuLabel>
          {item("persona", "资料与称呼", ICONS.user)}
          {item("tone", "调整音色", ICONS.microphone)}
          {item("activity", "自主活动", ICONS.sunrise)}
          {item("origin", "出场设定", ICONS.bookOpen)}
          {item("memory", "记忆与待办", ICONS.brain)}
          <MenuLabel>连接与使用</MenuLabel>
          {item("world", "世界连接", ICONS.plug)}
          {item("budget", "预算与模型", ICONS.gauge)}
          {item("workspace", "工作区", ICONS.folderOpen)}
          {!current && item("model", "对话模型", ICONS.chip)}
          {current && <>
            <MenuLabel>当前对话</MenuLabel>
            {item("reset", "重置会话", ICONS.rotateCcw)}
          </>}
        </>}
      </>}
    </Menu>
  </Dropdown>;
}
