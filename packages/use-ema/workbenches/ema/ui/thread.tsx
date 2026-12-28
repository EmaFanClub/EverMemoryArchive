import {
  AgentAvatar, Button, GlyphIcon, ICONS, IconButton, Md,
  MessageBubble, MessageRow, StreamText, Text, TranscriptNote,
} from "@prismshadow/penguin-ui";
import { memo, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import type { CompanionRow, StudioLink, StudioView, TeacherRow } from "./view.js";

let root: Root | undefined, companionRoot: Root | undefined;

function User({ text }: { text: string }) {
  return <div className="msg-user"><MessageRow><MessageBubble variant="user">{text}</MessageBubble></MessageRow></div>;
}

function Body({ text }: { text: string }) {
  return <StreamText format="plain" text={text} streaming={false}
    className="msg-bubble font-sans text-base leading-relaxed text-fg whitespace-pre-wrap wrap-anywhere" />;
}

// Keep Markdown's own link parsing, but no anchors, images, diagrams or interactive code blocks.
function Reply({ text, link }: { text: string; link: StudioLink }) {
  return <div className="msg-bubble md-body"><Md text={text} components={{
    a: ({ href, children }: { href?: string; children?: ReactNode }) => {
      const action = href && link(href);
      return action ? <Button size="sm" onClick={action.open}>{action.label}</Button> : <>{children}</>;
    },
    img: () => null,
    pre: ({ children }: { children?: ReactNode }) => <pre>{children}</pre>,
  }} /></div>;
}

const Row = memo(function Row({ kind, text, link }: TeacherRow & { link?: StudioLink }) {
  if (kind === "user") return <User text={text} />;
  if (kind === "assistant") return <div className="flex flex-col gap-1">
    <Text as="div" variant="label">Ema</Text>
    {link ? <Reply text={text} link={link} /> : <Body text={text} />}
  </div>;
  return <TranscriptNote label={text} className={kind === "tool" ? "teacher-tool" : "teacher-event"} />;
});

export function followsTeacher(pane: HTMLElement, first = false): boolean {
  return !document.querySelector("#studio-editor:not([hidden]), #studio-inspector[open]") &&
    (first || pane.scrollHeight - pane.clientHeight - pane.scrollTop < 48);
}

export function renderThread(rows: readonly TeacherRow[], link?: StudioLink): void {
  const pane = document.getElementById("step-teacher")!, thread = document.getElementById("teacher-thread")!;
  const follow = followsTeacher(pane, !thread.firstChild);
  const target = root ??= createRoot(thread);
  // Rows mutate in place; pass their scalar values so only changed rows render.
  flushSync(() => target.render(rows.map(({ kind, text, final }, i) =>
    <Row key={i} kind={kind} text={text} link={final && text.includes("#studio/") ? link : undefined} />)));
  const history = rows.length > 0;
  if (pane.classList.contains("has-history") !== history) {
    pane.classList.toggle("has-history", history);
    const input = document.getElementById("use-chat-input") as HTMLTextAreaElement | null;
    if (input) input.placeholder = (!history && document.getElementById("modify-trigger")?.dataset?.prompt) || "给 Ema 发消息…";
  }
  if (follow && rows.length) pane.scrollTop = pane.scrollHeight;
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
  flushSync(() => target.render(rows.map((row, i) =>
    <Companion key={actor.id + ":" + i + ":" + row.id} {...row}
      actorId={actor.id} name={actor.name} avatar={avatar} toggleOs={toggleOs} />)));
};
