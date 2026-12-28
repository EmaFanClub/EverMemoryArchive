import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import {
  AgentAvatar, Button, ChevronDown, ComposerCard, GlyphIcon, ICONS, IconButton, Input,
} from "@prismshadow/penguin-ui";
import { renderThread, renderCompanionThread } from "./thread.js";
import { renderApprovals } from "./approvals.js";
import type { Companion, StudioView } from "./view.js";

function Header() {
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
          leading={<AgentAvatar id="ema-teacher" className="ema-mark" src="./icon.svg" size={24} />}>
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
    <Button id="back-to-chat" className="wf-step" data-step="use" size="sm">回到对话</Button>
    <details id="studio-more">
      <summary aria-label="更多操作" title="更多操作"><GlyphIcon d={ICONS.ellipsis} size={20} /></summary>
      <div className="studio-options">
        <nav aria-label="更多">
          <Button className="wf-step" data-step="trajectory" variant="ghost">足迹</Button>
          <Button className="wf-step" data-step="world" variant="ghost">世界连接</Button>
          <Button className="wf-step" data-step="persona" variant="ghost">角色设置</Button>
        </nav>
        <div id="topbar-use-actions">
          <Button id="btn-toggle-memory" variant="ghost">记忆档案</Button>
          <label title="仅显示伙伴在回复中已写下的感想，不是实时想法">
            <input type="checkbox" id="toggle-show-os" /> 显示已留的感想
          </label>
          <Button id="btn-reset-chat" variant="ghost">重置会话</Button>
        </div>
      </div>
    </details>
    <dialog id="voice-service" aria-labelledby="voice-heading">
      <h2 id="voice-heading">MiniMax 语音</h2>
      <p>密钥保存在这台 Penguin 的 EMA 配置中，由伙伴共用。请不要发到聊天里。合成时按服务商计费。</p>
      <p role="status" />
      <Input type="password" aria-label="MiniMax API Key" autoComplete="off" required maxLength={2048} hidden />
      <footer>
        <Button id="voice-close">关闭</Button>
        <Button id="voice-link" variant="primary" hidden>保存密钥</Button>
        <Button id="voice-unlink" hidden>移除密钥</Button>
        <Button id="voice-confirm" variant="danger" hidden>确认移除</Button>
      </footer>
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

function Composer() {
  // Keep the popup on the action side, outside the scrollable tools strip.
  return <ComposerCard
    textarea={{ id: "use-chat-input", placeholder: "写消息…", "aria-label": "写消息" }}
    chips={<span id="teacher-status" role="status" />}
    strip={
      <div className="teacher-settings">
        <Button id="manual-create" variant="ghost" size="xs" aria-label="创建伙伴"
          leading={<GlyphIcon d={ICONS.userPlus} size={16} />}>
          <span className="studio-tool-label">创建伙伴</span>
        </Button>
        <Button id="voice-settings" variant="ghost" size="xs" aria-label="设置语音"
          aria-haspopup="dialog" leading={<GlyphIcon d={ICONS.speaker} size={16} />}>
          <span className="studio-tool-label">设置语音</span>
        </Button>
        <Button id="example-prompt" variant="ghost" size="xs" aria-label="试试这句话"
          data-prompt="我想认识一个喜欢观星、会主动找我聊天的朋友。" leading={<GlyphIcon d={ICONS.pencil} size={16} />}>
          <span className="studio-tool-label">试试这句话</span>
        </Button>
      </div>
    }
    actions={
      <div className="composer-footer">
        <Button id="teacher-stop" size="sm" hidden>停止</Button>
        <Button id="teacher-reconnect" size="sm" hidden>重新连接</Button>
        <div className="model-picker-wrap" id="model-picker-wrap">
          <Button id="model-trigger" className="model-trigger" variant="ghost" size="sm"
            aria-haspopup="listbox" aria-controls="model-dropdown" aria-expanded={false}>
            <span id="model-trigger-label" className="model-trigger-label">加载模型…</span>
            <ChevronDown className="model-trigger-caret" size={12} />
          </Button>
          <div id="model-dropdown" className="model-dropdown" role="listbox"
            aria-label="选择对话模型" style={{ display: "none" }}>
            <div id="model-dropdown-list" className="model-dropdown-list" />
          </div>
        </div>
        <Button id="btn-use-send" className="composer-send-btn" variant="primary" size="sm"
          aria-label="发送" leading={<GlyphIcon d={ICONS.arrowUp} size={16} />}>发送</Button>
      </div>
    }
  />;
}

// The existing controllers bind immediately and own drafts and all subsequent updates.
export function mountStudio(): StudioView {
  const header = createRoot(document.getElementById("studio-header")!);
  const composer = createRoot(document.getElementById("studio-composer")!);
  flushSync(() => {
    header.render(<Header />);
    composer.render(<Composer />);
  });
  // Input sets aria-required only; voice-setup uses native reportValidity().
  document.querySelector<HTMLInputElement>("#voice-service input")!.required = true;
  return { renderThread, renderCompanionThread, renderApprovals, renderRoster: mountRoster() };
}
