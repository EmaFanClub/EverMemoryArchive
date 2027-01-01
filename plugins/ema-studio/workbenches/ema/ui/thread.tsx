import {
  A2uiBlock, type A2uiSpecOf, AgentAvatar, Button, FormBlock, GlyphIcon, ICONS, IconButton, Md,
  a2uiRendererFor, registerA2uiRenderer,
  DisclosureRow, MessageBubble, MessageRow, Skeleton, StatusIcon, StreamText, Text, TranscriptNote, UserAvatar, Waiting,
} from "@prismshadow/penguin-ui";
import { createContext, isValidElement, memo, useContext, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import type { StudioResult } from "@prism-shadow/ema-transcript/studio.js";
import type {
  CompanionRow, StudioEdit, StudioLink, StudioProposal, StudioPropose, StudioSettled, StudioView, TeacherRow,
} from "./view.js";

let root: Root | undefined, companionRoot: Root | undefined;

function User({ text }: { text: string }) {
  return <div className="msg-user"><MessageRow><MessageBubble variant="user">{text}</MessageBubble></MessageRow></div>;
}

function Body({ text }: { text: string }) {
  return <StreamText format="plain" text={text} streaming={false}
    className="msg-bubble font-sans text-base leading-relaxed text-fg whitespace-pre-wrap wrap-anywhere" />;
}

function Receipt({ result, previous }: { result: StudioResult; previous?: string }) {
  const saved = result.state === "saved";
  return <span className="studio-result" role="status" data-state={result.state}>
    {saved && <GlyphIcon d={ICONS.check} size={16} className="studio-check" />}
    <span>
      {previous && previous + " · "}
      {result.oldName
        ? <>已修改名字：<span className="studio-old">{result.oldName}</span> → <strong>{result.name}</strong>{result.after && " · 称呼"}</>
        : <>{result.name && result.name + " · "}<strong>{result.text}</strong></>}
      {saved && result.before !== undefined && result.after !== undefined &&
        <>：<span className="studio-old">{result.before}</span> → <strong>{result.after}</strong></>}
    </span>
  </span>;
}

const occupied = "请先完成当前操作，再打开这项修改。";

// The controller lends the real editor to this slot. Release it before React removes the host.
function EditorSlot({ attach, settled }: { attach: NonNullable<StudioProposal["attach"]>; settled: StudioSettled }) {
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    let live = true;
    const finish: StudioSettled = (result, error) => {
      if (!live) return;
      live = false;
      settled(result, error);
    };
    const release = attach(slot.current!, finish);
    if (!release) finish(undefined, occupied);
    return () => { live = false; release?.(); };
  }, []); // Keyed by the proposal, not by the roster/link callbacks refreshed with each reply.
  return <>
    <div className="studio-edit-slot" ref={slot} />
    <span className="studio-opening" role="status">正在打开…</span>
  </>;
}

function Suggestion({ proposal }: { proposal: StudioProposal }) {
  const [open, setOpen] = useState(!!proposal.auto);
  const [error, setError] = useState<string>();
  const [saved, finish] = useState<StudioResult>();
  const result = proposal.result ?? saved;
  if (result) return <Receipt result={result} />;
  if (proposal.disabled || !proposal.attach) return <span className="studio-result">{proposal.label}</span>;
  if (open) return <EditorSlot attach={proposal.attach} settled={(outcome, message) => {
    finish(outcome);
    setError(message);
    setOpen(false);
  }} />;
  return <>
    <Button size="sm" onClick={() => setOpen(true)}>{proposal.label}</Button>
    {error && <span className="studio-result" role={error === occupied ? "status" : "alert"}>{error}</span>}
  </>;
}

// Penguin has already validated the form. Only forward scalar defaults, never its labels or markup.
function editFrom(spec: A2uiSpecOf<"form">): StudioEdit | undefined {
  if (spec.id !== "ema_edit" && spec.id !== "ema_profile") return;
  const values: Record<string, string | number | boolean> = {};
  for (const { id, kind, default: value } of spec.fields) {
    if (kind === "text" && typeof value === "string" || kind === "number" && typeof value === "number" ||
        kind === "switch" && typeof value === "boolean") values[id] = value;
    else return;
  }
  const { action, persona, ...fields } = values;
  if (persona !== undefined && (typeof persona !== "string" || !persona.trim())) return;
  if (spec.id === "ema_profile") {
    if (!persona || spec.fields.length !== 2 || typeof fields.owner !== "string" || !fields.owner.trim()) return;
    return { action: "persona", persona, fields };
  }
  return typeof action === "string" ? { action, persona, fields } : undefined;
}

type ReplyActions = { turn?: string; link?: StudioLink; propose?: StudioPropose };
const Completed = createContext<(ReplyActions & { shown?: string }) | null>(null);
const OriginalForm = a2uiRendererFor("form") ?? FormBlock;
registerA2uiRenderer("form", function StudioForm({ spec }) {
  const row = useContext(Completed), slot = useId();
  if (!row) return <OriginalForm spec={spec} />;
  if (!row.turn || !row.propose || (row.shown && row.shown !== slot)) return null;
  const edit = editFrom(spec);
  const proposal = edit && row.propose(row.turn, edit);
  if (!proposal) return null;
  row.shown = slot;
  return <Suggestion key={proposal.key} proposal={proposal} />;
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

function ToolLog({ rows }: { rows: readonly TeacherRow[] }) {
  const current = rows.find(r => r.tool === "执行中") ?? rows.find(r => r.tool === "等待执行");
  const problem = rows.find(r => r.tool !== "已完成");
  const name = current?.text === "read_file" ? "读取文件" : current?.text;
  return <div className="teacher-tool">
    <DisclosureRow icon={current ? <StatusIcon state={current.tool === "执行中" ? "running" : "waiting"} /> : null}
      label={current?.tool ?? "工具记录"} trailing={name ?? problem?.tool}>
      {rows.map(({ text, tool }, i) => <Text key={i} as="div" variant="small">{text} · {tool}</Text>)}
    </DisclosureRow>
  </div>;
}

const Row = memo(function Row({ kind, text, final, turn, link, propose }: TeacherRow & ReplyActions) {
  if (kind === "user") return <User text={text} />;
  if (kind === "assistant") {
    const reply = <Md text={text} streaming={!final} components={components} />;
    return <div className="flex flex-col gap-1">
      <Text as="div" variant="label">Ema</Text>
      <div className="msg-bubble md-body">{final
        ? <Completed.Provider value={{ turn, link, propose }}>{reply}</Completed.Provider>
        : reply}</div>
    </div>;
  }
  return <TranscriptNote label={text} className="teacher-event" />;
});

export function followsThread(pane: HTMLElement, first = false): boolean {
  return !document.querySelector("#studio-editor:not([hidden]), #studio-inspector[open]") &&
    (first || pane.scrollHeight - pane.clientHeight - pane.scrollTop < 48);
}

export function renderThread(rows: readonly TeacherRow[], link?: StudioLink, propose?: StudioPropose, waiting = false): void {
  const pane = document.getElementById("step-teacher")!, thread = document.getElementById("teacher-thread")!;
  const follow = followsThread(pane, !thread.firstChild);
  const target = root ??= createRoot(thread);
  // Rows mutate in place; pass their scalar values so only changed rows render.
  const content: ReactNode[] = [];
  for (let i = 0; i < rows.length;) {
    const start = i, { kind, text, final, turn } = rows[i++];
    if (kind === "tool") {
      while (rows[i]?.kind === "tool") ++i;
      content.push(<ToolLog key={start} rows={rows.slice(start, i)} />);
    } else {
      content.push(<Row key={final && turn ? "turn:" + turn : start} kind={kind} text={text} final={final} turn={turn}
        link={final ? link : undefined} propose={final ? propose : undefined} />);
    }
  }
  const history = draw(target, content, () => renderThread(rows, link, propose, waiting), waiting ? "Ema" : "");
  if (pane.classList.contains("has-history") !== history) {
    pane.classList.toggle("has-history", history);
    const input = document.getElementById("use-chat-input") as HTMLTextAreaElement | null;
    if (input) input.placeholder = (!history && document.getElementById("modify-trigger")?.dataset?.prompt) || "给 Ema 发消息…";
  }
  if (follow && history) pane.scrollTop = pane.scrollHeight;
}

type CompanionProps = CompanionRow & { actorId: string; name: string; avatar?: string; toggleOs(id: string): void };

const Companion = memo(function Companion(props: CompanionProps) {
  if (props.kind === "incoming") {
    // Penguin 0.2.20 requires userId; newer avatars use only the layout props.
    const sender: Parameters<typeof UserAvatar>[0] & { userId: string } = {
      userId: props.author, size: 30, className: "msg-avatar",
    };
    return <div className="msg-row incoming">
      <UserAvatar {...sender} />
      <div className="msg-content">
        <Text variant="label" className="msg-speaker">{props.source} · <bdi>{props.author}</bdi></Text>
        <Body text={props.text} />
      </div>
    </div>;
  }
  const { kind, id, text, receipt, hasOs, os, voice, actorId, name, avatar, toggleOs } = props;
  if (kind === "user") return <User text={text} />;
  return <div className="msg-row companion">
    <AgentAvatar id={actorId} src={avatar} size={30} className="msg-avatar" />
    <div className="msg-content">
      <div className="msg-meta">
        <Text variant="label" className="msg-speaker">{name}{props.destination && ` · 发往 ${props.destination}`}</Text>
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

export const renderCompanionThread: StudioView["renderCompanionThread"] = (rows, actor, toggleOs, waiting) => {
  // The editor shares the scroll container, not this React root.
  const target = companionRoot ??= createRoot(document.getElementById("companion-thread")!);
  const avatar = actor.avatar?.startsWith("data:image/") ? actor.avatar : undefined;
  // An id can repeat across worlds. Pair it with the actor and its position in the thread.
  const content = rows.map((row, i) =>
    <Companion key={actor.id + ":" + i + ":" + (row.kind === "incoming" ? row.kind : row.id)} {...row}
      actorId={actor.id} name={actor.name} avatar={avatar} toggleOs={toggleOs} />);
  draw(target, content, () => {
    const pane = document.getElementById("use-messages-stream")!;
    const follow = followsThread(pane);
    renderCompanionThread(rows, actor, toggleOs, waiting);
    if (follow) pane.scrollTop = pane.scrollHeight;
  }, waiting ? actor.name : "");
};

// A manual edit belongs to this open desk, not the model transcript or the actor's archive.
const receipts: { at: number; result: StudioResult; previous: boolean }[] = [];
let active: { count: number; redraw(): void } | undefined;

function draw(target: Root, content: ReactNode[], redraw: () => void, waiting: string) {
  active = { count: content.length, redraw };
  // Insert after keying the real rows. Two edits at one boundary keep their original order.
  for (let i = receipts.length - 1; i >= 0; --i) {
    const { at, result, previous } = receipts[i];
    const label = target === companionRoot ? "上次修改" : "上次手动修改";
    content.splice(at, 0, <Receipt key={"edit:" + i} result={result} previous={previous ? label : undefined} />);
  }
  // The temporary tail has no place in the transcript or in a manual receipt's row count.
  if (waiting) content.push(<Waiting key="waiting" className="teacher-typing" label={`等待 ${waiting} 回复`}>
    <span aria-hidden="true">{waiting}</span>
    <Skeleton /><Skeleton /><Skeleton />
  </Waiting>);
  flushSync(() => target.render(content));
  return content.length > 0;
}

export function renderReceipt(result?: StudioResult, previous = false) {
  if (!result) {
    receipts.length = 0;
    active = undefined;
    return;
  }
  if (previous && (result.state !== "saved" || receipts.length)) return;
  receipts.push({ at: active?.count ?? 0, result, previous });
  if (active) active.redraw();
  else renderThread([]); // No Penguin session until the first actual message.
}
