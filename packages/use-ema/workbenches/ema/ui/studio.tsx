import { createPortal, flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import {
  AgentAvatar, Button, ChevronDown, CloseIcon, ComposerCard, GlyphIcon, ICONS, IconButton, Input,
} from "@prismshadow/penguin-ui";
import { renderThread, renderCompanionThread, renderReceipt } from "./thread.js";
import { renderApprovals } from "./approvals.js";
import { StudioMenu } from "./menus.js";
import type { Companion, StudioActions, StudioView } from "./view.js";

function Header({ actions }: { actions: StudioActions }) {
  return <>
    <div id="companion-menu-wrap">
      <IconButton id="companion-trigger" variant="ghost" label="切换对话"
        aria-expanded={false} aria-controls="companion-dropdown" aria-describedby="nav-companion-name">
        <GlyphIcon d={ICONS.panelLeft} size={18} />
        <img id="nav-avatar" src="./icon.svg" width={26} height={26} alt="" />
        <span id="nav-companion-name">Ema</span>
      </IconButton>
      <select id="companion-select" hidden aria-label="选择角色" />
      <span id="rail-backdrop" aria-hidden="true" />
      <nav id="companion-dropdown" aria-label="会话列表" style={{ display: "none" }}>
        <div className="desk-brand">
          EMA Studio
          <IconButton id="close-rail" variant="ghost" label="收起会话列表">
            <GlyphIcon d={ICONS.panelLeft} size={18} />
          </IconButton>
        </div>
        <Button id="pick-teacher" className="rail-item" variant="ghost" aria-current="true"
          leading={<AgentAvatar id="ema-teacher" fallbackName="Ema" size={24} />}>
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
      <label className="field-group">
        <span className="field-label">自主活动</span>
        <select name="enabled" className="field-select-sm" required>
          <option value="">选择要执行的操作</option>
          <option value="false">暂停自主活动</option>
          <option value="true">恢复自主活动</option>
        </select>
      </label>
      <p>恢复后伙伴可再次自主运行，后续可能产生模型费用。</p>
      <p role="status" />
      <Button type="submit" variant="primary" disabled>确认更改自主活动</Button>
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

function mountRoster(): StudioView["renderRoster"] {
  const rail = createRoot(document.getElementById("companion-dropdown-list")!);
  const resume = createRoot(document.getElementById("resume-list")!);
  return (people, choose, openAll) => {
    const item = ({ id, name, label, current, avatar }: Companion, quick: boolean) =>
      <Button key={id} className="rail-item" variant="ghost" size={quick ? "sm" : "md"}
        data-persona-id={quick ? undefined : id} aria-current={quick ? undefined : current}
        aria-label={quick ? "与" + name + "对话" : undefined} onClick={() => choose(id)}
        leading={<AgentAvatar id={id} src={avatar?.startsWith("data:image/") ? avatar : undefined}
          fallbackName={label} size={quick ? 20 : 24} />}>
        <span className="truncate">{label}</span>
      </Button>;
    flushSync(() => {
      rail.render(people.map(p => item(p, false)));
      resume.render(<>
        {people.slice(0, 3).map(p => item(p, true))}
        {people.length > 3 && <Button variant="ghost" size="sm" onClick={e => { e.stopPropagation(); openAll(); }}>全部伙伴</Button>}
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
  return { renderThread, renderCompanionThread, renderReceipt, renderApprovals, renderRoster: mountRoster() };
}
