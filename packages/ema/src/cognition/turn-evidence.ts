import type { LiveConversationTurn, MemoryItem } from "./types.js";

import { XMLParser, XMLValidator } from "fast-xml-parser";

// A chunk boundary is not a newline. Starting a new request or using a tool
// ends the preamble. Live delivery and trace replay follow the same rule.
export function collectReply(text: string, p: Record<string, unknown>): string {
  if (p.type === "request_begin" || p.type === "tool_call") return "";
  return p.type === "text" && p.role === "assistant" && typeof p.text === "string" ? text + p.text : text;
}

export function readArchiveXml(parser: XMLParser, xml: string) {
  if (xml.includes("<!") || xml.includes("<?") || XMLValidator.validate(xml) !== true) return;
  try { return parser.parse(xml); }
  catch { return; }
}

// Only archives and offline students use the old paired format. Private
// annotations can still occur in replies from an older installed persona.
const archive = new XMLParser({
  preserveOrder: true, ignoreAttributes: true, transformTagName: name => name.toLowerCase(),
  parseTagValue: false, trimValues: false,
});
type Node = { "#text"?: string; os?: Node[]; action?: Node[]; x?: Node[] };
const words = (nodes: Node[]) => nodes.map(n => n["#text"] ?? "").join("");
const nodesOf = (text: string): Node[] | undefined => readArchiveXml(archive, "<turn>" + text + "</turn>")?.[0]?.turn;
const privateNames = ["os", "thought", "thinking"];

// A marker only selects the privacy filter. XML syntax and contents belong
// to the XML library, not a tag or attribute scanner.
function hasPrivateMarker(text: string) {
  return text.includes("<") && text.toLowerCase().split("<").slice(1).some(fragment => {
    const start = fragment.trimStart();
    const tag = start.startsWith("/") ? start.slice(1).trimStart() : start;
    return tag.startsWith("shared:") || privateNames.some(name => tag.startsWith(name) &&
      (tag.length === name.length || "/> \r\n\t".includes(tag[name.length])));
  });
}

/** Public text is not an instruction. Preserve even a literal example of an
 * old command. Only old private annotations need redaction before display. */
export function publicSpeech(raw: string, target: "display" | "voice" = "display"): string {
  const text = raw.trim();
  const masked = hasPrivateMarker(text);
  if (!masked && (target !== "voice" || !text.includes("<"))) return text;
  const nodes = nodesOf(text);
  if (!nodes) {
    if (!masked) return text;
    if (target !== "voice") return "";
    const open = text.includes(">") && !text.includes("</");
    throw Error(open ? "private_block_unclosed" : "private_block_malformed");
  }
  function visible(rows: Node[]): string {
    return rows.map(node => {
      if ("#text" in node) return node["#text"];
      const [name, children] = Object.entries(node)[0];
      if (privateNames.includes(name) || name.startsWith("shared:")) return " ";
      return Array.isArray(children) && children.length ? visible(children) : " ";
    }).join("");
  }
  return visible(nodes).trim();
}

export function splitActorText(raw: string) {
  const text = raw.trim();
  const plain = { speech: text, latentOS: "", paired: false };
  if (!text.toLowerCase().includes("<action") && !hasPrivateMarker(text)) return plain;
  const nodes = nodesOf(text);
  if (!nodes) return { ...plain, speech: "" };
  const rows = nodes.filter(n => n["#text"]?.trim() !== "");
  const os = rows[0]?.os;
  const actions = rows.flatMap(n => n.action ? [n.action] : []);
  const one = os && rows.filter(n => n.os).length === 1 && os.every(n => "#text" in n);
  const speech = actions.length
    ? actions.map(group => group.map(n => n.x ? words(n.x) : n["#text"] ?? "").join("").trim()).join("\n")
    : words(nodes).trim();
  return { speech, latentOS: one ? words(os).trim() : "",
    paired: !!one && actions.length === 1 && rows.length === 2 };
}

/** Live transcripts are observations, not evaluated training examples. */
export function liveItem(
  sceneId: string, turns: LiveConversationTurn[], index: number, inputText: string,
  turnId = turns[index].turnId,
): MemoryItem {
  const t = turns[index], previous = turns[index - 1];
  // Only trace replays lack the Actor log's source comparison.
  const adjacent = previous && (t.sameSourceAsPrevious ?? (
    !t.ambiguousSource && !previous.ambiguousSource && t.turnIndex === previous.turnIndex + 1 &&
    t.channel && previous.channel === t.channel && t.sender && previous.sender === t.sender
  ));
  return {
    origin: "live", turnId, sceneId, turnIndexInScene: index + 1,
    ...(t.speech ? {speech:t.speech, inputText:t.inputText} : {inputText}),
    ...(adjacent ? { sameSourceAsPrevious: true } : {}),
    predictedOS: t.latentOS, committedOS: t.latentOS,
    predictedAction: t.actionText, gtActionText: t.actionText,
    osConsistent: null, osScore: null, actionScore: null, combinedScore: null, diagnostic: "",
  };
}

/** Legacy records mixed actor tags, provider reasoning and invented defaults. */
export function observedOS(item: MemoryItem): string | null {
  return item.origin === "live" ? item.committedOS?.trim() || null : null;
}

/** Reordering is fine. A missing or duplicate ID is never positional evidence. */
export function matchedTurn<T extends { turnId?: string }>(rows: T[], id: string): T | undefined {
  const matches = rows.filter(row => row?.turnId === id);
  return id && matches.length === 1 ? matches[0] : undefined;
}
