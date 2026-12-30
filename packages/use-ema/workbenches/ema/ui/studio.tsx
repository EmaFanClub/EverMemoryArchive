import { createPortal, flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import {
  AgentAvatar, Button, ChevronDown, CloseIcon, ComposerCard, GlyphIcon, ICONS, IconButton, Input,
} from "@prismshadow/penguin-ui";
import { renderThread, renderCompanionThread, renderReceipt } from "./thread.js";
import { renderApprovals } from "./approvals.js";
import { StudioMenu } from "./menus.js";
import type { Companion, RosterEntry, StudioActions, StudioView } from "./view.js";

function Header({ actions }: { actions: StudioActions }) {
  return <>
    <div id="companion-menu-wrap">
      <IconButton id="companion-trigger" variant="ghost" label="切换对话"
        aria-expanded={false} aria-controls="companion-dropdown" aria-describedby="nav-companion-name">
        <GlyphIcon d={ICONS.panelLeft} size={18} />
        <img id="nav-avatar" src="./icon.svg" width={26} height={26} alt="" />
        <span id="nav-companion-name">Ema</span>
      </IconButton>
      <span id="rail-backdrop" aria-hidden="true" />
      <nav id="companion-dropdown" aria-label="会话列表" style={{ display: "none" }}>
        <div className="desk-brand">
          EMA Studio
          <IconButton id="close-rail" variant="ghost" label="收起会话列表">
            <GlyphIcon d={ICONS.panelLeft} size={18} />
          </IconButton>
        </div>
        <Button id="pick-teacher" className="rail-item" variant="ghost" aria-current="true"
          leading={<AgentAvatar id="ema-teacher" size={24} />}>
          <span>Ema</span>
          <small>老师</small>
        </Button>
        <div className="rail-label">
          <span>我的伙伴</span>
          <IconButton id="btn-new-companion" label="添加伙伴" variant="ghost" size="sm">
            <GlyphIcon d={ICONS.plus} size={16} />
          </IconButton>
        </div>
        <div id="companion-dropdown-list" />
      </nav>
    </div>
    <Button id="room-open" variant="ghost" size="sm">进入房间</Button>
    <Button id="teacher-open" variant="ghost" size="sm" title="切换到 Ema 对话">问 Ema</Button>
    <Button id="topbar-budget-pill" variant="ghost" size="sm" title="当前伙伴 · 今日已计费用（估算人民币）">
      <span id="topbar-budget-text">今日 —</span>
    </Button>
    <StudioMenu mode="view" actions={actions} />
  </>;
}

function PanelHeader({ kind }: { kind: "editor" | "inspector" }) {
  return <header className="studio-panel-header">
    <h2 id={kind + "-title"} tabIndex={-1} />
    <IconButton id={kind + "-close"} variant="ghost" label={kind === "editor" ? "取消修改" : "关闭查看"}>
      <CloseIcon size={18} />
    </IconButton>
  </header>;
}

function Editors() {
  return <>
    <section id="studio-editor" aria-labelledby="editor-title" hidden>
      <PanelHeader kind="editor" />
      <div id="studio-edit-body" />
    </section>
    <form id="voice-service" className="studio-form">
      <p>这台 Penguin 上的伙伴共用 MiniMax 语音密钥。请在这里填写，不要发到聊天里。语音合成按服务商标准计费。</p>
      <p role="status" />
      <Input type="password" aria-label="MiniMax API Key" autoComplete="off" required maxLength={2048} hidden />
      <footer>
        <Button id="voice-link" type="submit" variant="primary" hidden>保存密钥</Button>
        <Button id="voice-unlink" hidden>移除密钥</Button>
        <Button id="voice-confirm" variant="danger" hidden>确认移除</Button>
      </footer>
    </form>
    <form id="companion-tone" className="studio-form">
      <p data-current />
      <Input name="voice_id" label="公开音色 ID" type="text" autoComplete="off" maxLength={128} />
      <label><input name="inherit" type="checkbox" /> 跟随默认音色</label>
      <p>只用公开音色 ID，不填密钥。保存不会试音。</p>
      <p role="status" />
      <Button type="submit" variant="primary" disabled>确认保存音色</Button>
    </form>
    <form id="companion-activity" className="studio-form">
      <p data-current />
      <p data-start-hint hidden>启动后伙伴可自主活动，可能产生模型费用。</p>
      <p role="status" />
      <Button id="btn-toggle-activity" type="submit" variant="primary" disabled>读取中…</Button>
    </form>
    <form id="import-backup" className="studio-form">
      <input type="file" id="input-import-backup" accept="application/json,.json" hidden />
      <Button id="choose-import-backup" type="button">选择备份文件</Button>
      <div id="import-confirm" className="studio-form" hidden>
        <p id="backup-source" />
        <label id="backup-name">新伙伴 ID<Input id="backup-id" autoComplete="off" /></label>
        <label id="backup-open"><input id="backup-switch" type="checkbox" /> 导入后打开</label>
        <Button id="backup-import-submit" type="submit" variant="primary" disabled>导入备份</Button>
      </div>
    </form>
    <section id="reset-editor" className="studio-form">
      <p>重置会清空这位伙伴的当前对话并重新开始。</p>
      <Button id="confirm-reset" type="button" variant="danger">确认重置</Button>
    </section>
  </>;
}

function Dialogs() {
  return <>
    <dialog id="studio-inspector" aria-labelledby="inspector-title">
      <PanelHeader kind="inspector" />
      <div id="studio-inspect-body" />
    </dialog>
    <dialog id="backup-dialog" aria-labelledby="backup-heading" aria-describedby="backup-hint">
      <form method="dialog" className="studio-form">
        <h2 id="backup-heading">导出备份</h2>
        <p id="backup-hint">完整备份含原始对话。两种备份均不含全局密钥，可能含私密内容，请妥善保管。</p>
        <footer>
          <Button type="submit" value="cancel" formNoValidate>取消</Button>
          <Button id="backup-full" type="submit" value="full">完整备份</Button>
          <Button id="backup-accept" type="submit" value="accept" variant="primary">轻量快照</Button>
        </footer>
      </form>
    </dialog>
  </>;
}

function mountRoster(actions: StudioActions): StudioView["renderRoster"] {
  const rail = createRoot(document.getElementById("companion-dropdown-list")!);
  const resume = createRoot(document.getElementById("resume-list")!);
  return (people, choose, openAll, status) => {
    const first = people[0];
    const portrait = ({ id, avatar }: Companion, size: number) =>
      <AgentAvatar id={id} src={avatar?.startsWith("data:image/") ? avatar : undefined} size={size} />;
    const item = (person: RosterEntry, quick: boolean) => {
      const namesakes = people.filter(p => p !== person && p.label === person.label);
      const hint = [
        namesakes.some(p => p.source?.machineId !== person.source?.machineId) && (person.source?.label ?? "本机"),
        namesakes.some(p => p.source?.machineId === person.source?.machineId) && person.id,
      ].filter(Boolean).join(" · ");
      return <Button key={JSON.stringify([person.source?.machineId, person.id])}
        className="rail-item" variant="ghost" size={quick ? "sm" : "md"}
        data-persona-id={quick ? undefined : person.id} aria-current={quick ? undefined : person.current}
        aria-label={quick && !hint ? "与" + person.label + "对话" : undefined}
        onClick={() => choose(person)} leading={portrait(person, quick ? 20 : 24)}>
        <span className="truncate" title={person.source && "来源：" + person.source.label}>{person.label}</span>
        {hint && <small className="roster-source truncate">{hint}</small>}
      </Button>;
    };
    const feedback = status && <div>
      <small className="rail-label" role="status" style={{ overflowWrap: "anywhere" }}>{status.text}</small>
      {status.machines && <Button size="sm" variant="ghost" onClick={status.machines}>机器管理</Button>}
      {status.retry && <Button size="sm" variant="ghost" onClick={status.retry}>重试</Button>}
    </div>;
    flushSync(() => {
      rail.render(<>{people.map(p => item(p, false))}{feedback || (!first && <small className="rail-label">还没有伙伴</small>)}</>);
      resume.render(<>{people.length < 2 ?
        <Button variant="primary" onClick={() => first ? choose(first) : actions.open("create")}
          leading={first ? portrait(first, 20) : <GlyphIcon d={ICONS.userPlus} size={18} />}>
          <span className="truncate">{first ? "和" + first.label + "聊聊" : "手动创建伙伴"}</span>
        </Button> : <>
        {people.slice(0, 3).map(p => item(p, true))}
        {people.length > 3 && <Button variant="ghost" size="sm" onClick={e => { e.stopPropagation(); openAll(); }}>全部伙伴</Button>}
        </>}
        {!first && feedback && <div className="rail-item">{feedback}</div>}
      </>);
    });
  };
}

function Composer({ actions }: { actions: StudioActions }) {
  return <ComposerCard
    textarea={{ id: "use-chat-input", placeholder: "写消息…", "aria-label": "写消息" }}
    chips={<span id="teacher-status" role="status" />}
    strip={<StudioMenu mode="modify" actions={actions} />}
    actions={
      <div className="composer-footer">
        <Button id="teacher-stop" size="sm" hidden>停止</Button>
        <Button id="teacher-reconnect" size="sm" hidden>重新连接</Button>
        <div className="model-picker-wrap" id="model-picker-wrap">
          <Button id="model-trigger" className="model-trigger" variant="ghost" size="sm" aria-controls="model-dropdown">
            <span id="model-trigger-label" className="model-trigger-label">加载模型…</span>
            <ChevronDown className="model-trigger-caret" size={12} />
          </Button>
        </div>
        <Button id="btn-use-send" className="composer-send-btn" variant="primary" size="sm"
          aria-label="发送" leading={<GlyphIcon d={ICONS.arrowUp} size={16} />}>发送</Button>
      </div>
    }
  />;
}

// The existing controllers bind immediately and own drafts and all subsequent updates.
export function mountStudio(actions: StudioActions): StudioView {
  const header = createRoot(document.getElementById("studio-header")!);
  const composer = createRoot(document.getElementById("studio-composer")!);
  flushSync(() => {
    header.render(<>
      <Header actions={actions} />
      {createPortal(<Editors />, document.getElementById("studio-panels")!)}
      {createPortal(<Dialogs />, document.querySelector(".ema-shell")!)}
    </>);
    composer.render(<Composer actions={actions} />);
  });
  // Input sets aria-required only; voice-setup uses native reportValidity().
  document.querySelector<HTMLInputElement>("#voice-service input")!.required = true;
  return { renderThread, renderCompanionThread, renderReceipt, renderApprovals, renderRoster: mountRoster(actions) };
}
