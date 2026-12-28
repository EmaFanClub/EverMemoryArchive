import {
  A2uiBlock, AgentAvatar, Button, FormBlock, GlyphIcon, ICONS, IconButton, Input, Md,
  a2uiRendererFor, registerA2uiRenderer,
  MessageBubble, MessageRow, StreamText, Text, TranscriptNote,
} from "@prismshadow/penguin-ui";
import { createContext, isValidElement, memo, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import type { CompanionRow, OwnerProposal, OwnerResult, StudioLink, StudioPropose, StudioView, TeacherRow } from "./view.js";

let root: Root | undefined, companionRoot: Root | undefined;

function User({ text }: { text: string }) {
  return <div className="msg-user"><MessageRow><MessageBubble variant="user">{text}</MessageBubble></MessageRow></div>;
}

function Body({ text }: { text: string }) {
  return <StreamText format="plain" text={text} streaming={false}
    className="msg-bubble font-sans text-base leading-relaxed text-fg whitespace-pre-wrap wrap-anywhere" />;
}

function OwnerEdit({ proposal }: { proposal: OwnerProposal }) {
  const [value, setValue] = useState(proposal.value);
  const [before, setBefore] = useState<string>();
  const [failure, setFailure] = useState("");
  const [attempt, retry] = useState(0);
  const [saved, finish] = useState<OwnerResult>();
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const result = proposal.result ?? saved;
  const label = proposal.name + "对你的称呼";

  useEffect(() => {
    if (result) return;
    let live = true;
    proposal.load().then(current => { if (live) setBefore(current); }, error => {
      if (live) setFailure(error instanceof Error ? error.message : "未能读取原称呼。");
    });
    return () => { live = false; };
  }, [proposal.key, result, attempt]);

  if (result) return <span className="owner-result" role="status" data-state={result.state}>
    {result.state === "saved" && <GlyphIcon d={ICONS.check} size={16} className="owner-check" />}
    <span>
      {result.state === "saved"
        ? <><strong>已修改</strong> · {label}：<span className="owner-old">{result.before}</span> → <strong>{result.after}</strong></>
        : "已取消 · " + label}
      {result.localOnly && "（本次记录仅当前页可见）"}
    </span>
  </span>;

  const next = value.trim();
  const hint = !next ? "称呼不能为空" : next === before ? "称呼没有变化" : "";
  async function decide(confirm: boolean) {
    if (busy.current || (confirm && (before === undefined || hint))) return;
    busy.current = true;
    setSaving(confirm);
    try {
      finish(confirm ? await proposal.confirm(before!, next) : proposal.cancel());
    } catch (error) {
      busy.current = false;
      setSaving(false);
      setBefore(undefined);
      setFailure(error instanceof Error ? error.message : "未能完成修改。");
    }
  }
  return <div className="owner-proposal" role="group" aria-label={label}>
    <span className="owner-who">
      <AgentAvatar id={proposal.id} size={22} fallbackName={proposal.name}
        src={proposal.avatar?.startsWith("data:image/") ? proposal.avatar : undefined} />
      <span><strong title={proposal.id}>{proposal.name}</strong> 对你的称呼</span>
    </span>
    <span className="owner-change">
      <span className="owner-before">{before ?? (failure ? "—" : "读取中…")}</span>
      <GlyphIcon d={ICONS.arrowRightCentered} size={16} />
      <Input className="owner-input" aria-label={label} value={value} disabled={saving}
        onChange={e => setValue(e.currentTarget.value)}
        onKeyDown={e => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (!e.repeat) void decide(true);
        }} />
    </span>
    <span className="owner-notice" role={failure ? "alert" : "status"}>{failure || hint}</span>
    <span className="owner-actions">
      <Button size="sm" variant="ghost" disabled={saving} onClick={() => void decide(false)}>取消</Button>
      {failure
        ? <Button size="sm" onClick={() => { setFailure(""); retry(n => n + 1); }}>重试</Button>
        : <Button size="sm" variant="primary" disabled={before === undefined || !!hint}
            loading={saving} onClick={() => void decide(true)}>确认</Button>}
    </span>
  </div>;
}

type ReplyActions = { turn?: string; link?: StudioLink; propose?: StudioPropose };
const Completed = createContext<(ReplyActions & { shown: Map<string, string> }) | null>(null);
const OriginalForm = a2uiRendererFor("form") ?? FormBlock;
registerA2uiRenderer("form", function StudioForm({ spec }) {
  const row = useContext(Completed), slot = useId();
  if (!row) return <OriginalForm spec={spec} />;
  if (spec.id !== "ema_profile" || spec.fields.length !== 2) return null;
  const field = (id: string) => spec.fields.find(f => f.id === id && f.kind === "text")?.default;
  const id = field("persona"), value = field("owner");
  if (!row.turn || !row.propose || typeof id !== "string" || !id.trim() || typeof value !== "string" || !value.trim()) return null;
  const proposal = row.propose(row.turn, id, value);
  if (!proposal) return <span className="owner-result">还不能确定你说的是哪位伙伴，请告诉我完整名字。</span>;
  const first = row.shown.get(proposal.key);
  if (first && first !== slot) return null;
  row.shown.set(proposal.key, slot);
  return <OwnerEdit key={proposal.key} proposal={proposal} />;
});

// Let Markdown identify fenced blocks. Only settled main replies receive actions.
const components = {
  a: function Link({ href, children }: { href?: string; children?: ReactNode }) {
    const row = useContext(Completed);
    const action = href && row?.link?.(href);
    return action ? <Button size="sm" onClick={action.open}>{action.label}</Button> : <>{children}</>;
  },
  img: () => null,
  pre: function Block({ children }: { children?: ReactNode }) {
    const row = useContext(Completed);
    if (!isValidElement<{ className?: string; children?: ReactNode }>(children) ||
        children.props.className !== "language-a2ui") return <pre>{children}</pre>;
    if (!row) return null;
    const body = children.props.children;
    const source = typeof body === "string" ? body : Array.isArray(body) ? body.filter(s => typeof s === "string").join("") : "";
    return <A2uiBlock source={source} />;
  },
};

const Row = memo(function Row({ kind, text, final, turn, link, propose }: TeacherRow & ReplyActions) {
  if (kind === "user") return <User text={text} />;
  if (kind === "assistant") {
    const reply = <Md text={text} streaming={!final} components={components} />;
    return <div className="flex flex-col gap-1">
      <Text as="div" variant="label">Ema</Text>
      <div className="msg-bubble md-body">{final
        ? <Completed.Provider value={{ turn, link, propose, shown: new Map() }}>{reply}</Completed.Provider>
        : reply}</div>
    </div>;
  }
  return <TranscriptNote label={text} className={kind === "tool" ? "teacher-tool" : "teacher-event"} />;
});

export function followsTeacher(pane: HTMLElement, first = false): boolean {
  return !document.querySelector("#studio-editor:not([hidden]), #studio-inspector[open]") &&
    (first || pane.scrollHeight - pane.clientHeight - pane.scrollTop < 48);
}

export function renderThread(rows: readonly TeacherRow[], link?: StudioLink, propose?: StudioPropose): void {
  const pane = document.getElementById("step-teacher")!, thread = document.getElementById("teacher-thread")!;
  const follow = followsTeacher(pane, !thread.firstChild);
  const target = root ??= createRoot(thread);
  // Rows mutate in place; pass their scalar values so only changed rows render.
  const content = rows.map(({ kind, text, final, turn }, i) =>
    <Row key={final && turn ? "turn:" + turn : i} kind={kind} text={text} final={final} turn={turn}
      link={final ? link : undefined} propose={final ? propose : undefined} />);
  const history = draw(target, content, () => renderThread(rows, link, propose));
  if (pane.classList.contains("has-history") !== history) {
    pane.classList.toggle("has-history", history);
    const input = document.getElementById("use-chat-input") as HTMLTextAreaElement | null;
    if (input) input.placeholder = (!history && document.getElementById("modify-trigger")?.dataset?.prompt) || "给 Ema 发消息…";
  }
  if (follow && history) pane.scrollTop = pane.scrollHeight;
}

type CompanionProps = CompanionRow & { actorId: string; name: string; avatar?: string; toggleOs(id: string): void };

const Companion = memo(function Companion({
  kind, id, text, receipt, hasOs, os, voice, actorId, name, avatar, toggleOs,
}: CompanionProps) {
  if (kind === "user") return <User text={text} />;
  return <div className="msg-row companion">
    <AgentAvatar id={actorId} src={avatar} fallbackName={name} size={30} className="msg-avatar" />
    <div className="msg-content">
      <div className="msg-meta">
        <Text variant="label" className="msg-speaker">{name}</Text>
        {voice && <IconButton size="sm" variant="ghost" className="ema-listen" data-play-voice={id}
          label="听这句" title="点播时仅将这句回复交给已配置的语音服务">
          <GlyphIcon d={ICONS.speaker} size={16} />
        </IconButton>}
        {hasOs && <Button size="sm" variant="ghost" data-toggle-os={id} aria-expanded={os !== undefined}
          onClick={() => toggleOs(id)}>{os === undefined ? "查看感想" : "收起感想"}</Button>}
      </div>
      {os !== undefined && <Text as="div" variant="small" className="msg-os-box">{os}</Text>}
      {text && <Body text={text} />}
      {receipt && <Text as="div" variant="caption" className="msg-meta">{receipt}</Text>}
    </div>
  </div>;
});

export const renderCompanionThread: StudioView["renderCompanionThread"] = (rows, actor, toggleOs) => {
  // The editor shares the scroll container, not this React root.
  const target = companionRoot ??= createRoot(document.getElementById("companion-thread")!);
  const avatar = actor.avatar?.startsWith("data:image/") ? actor.avatar : undefined;
  // An id can repeat across worlds. Pair it with the actor and its position in the thread.
  const content = rows.map((row, i) =>
    <Companion key={actor.id + ":" + i + ":" + row.id} {...row}
      actorId={actor.id} name={actor.name} avatar={avatar} toggleOs={toggleOs} />);
  draw(target, content, () => renderCompanionThread(rows, actor, toggleOs));
};

// A manual edit belongs to this open desk, not the model transcript or the actor's archive.
const receipts: { at: number; text: string }[] = [];
let active: { count: number; redraw(): void } | undefined;

function draw(target: Root, content: ReactNode[], redraw: () => void) {
  active = { count: content.length, redraw };
  // Insert after keying the real rows. Two edits at one boundary keep their original order.
  for (let i = receipts.length - 1; i >= 0; --i) {
    const { at, text } = receipts[i];
    content.splice(at, 0, <TranscriptNote key={"edit:" + i} label={text} className="teacher-event" />);
  }
  flushSync(() => target.render(content));
  return content.length > 0;
}

export function renderReceipt(text?: string) {
  if (!text) {
    receipts.length = 0;
    active = undefined;
    return;
  }
  receipts.push({ at: active?.count ?? 0, text });
  if (active) active.redraw();
  else renderThread([]); // No Penguin session until the first actual message.
}
