import { hd0Remark } from "../../src/worlds/hd0-view.ts";
import { copies } from "../../src/cognition/private-quote.ts";
// Public-line validation is shared with the publishing boundary.

export function copiesPrivate(text,q,note) {
  return copies(text,[q.onMind,q.lines,q.items,q.book,q.previous,q.memories,q.review,q.events,q.call,note]);
}

// A line of speech is optional, independent of any gesture.
export function publicLine(q,raw,note) {
  if (!hd0Remark(raw) || /\p{Z}/u.test(raw.replaceAll(" ","")) || /[\x60]|\p{Nd}{6}/u.test(raw)) return null;
  const text = raw.trim();
  if (/^[（(]/u.test(text)) return null;
  if ([...text].length >= 4 && copiesPrivate(text,q,note)) return null;
  return text;
}
