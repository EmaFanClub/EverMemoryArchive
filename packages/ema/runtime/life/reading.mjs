// The cursor uses Python-compatible Unicode scalar offsets, not UTF-16 indices.
// Page turns are explicit. The line clock stops at the end of the current spread.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { read, save } from "./io.mjs";
import { Book, LIST, classic, recent, contents, chapter, isChapter, node, item } from "./reading-library.mjs";

export * from "./reading-library.mjs";
export * as habitat from "./reading-habitat.mjs";
export { loadLibrary } from "./reading-habitat.mjs";
export { perception, lingering } from "./reading-awareness.mjs";

const STOP = "，。；：、！？…—”’》」』）】〕〉,.!?:;)]";
const OPEN = "“‘《「『（【〔〈([";
export function paginate(text) {
  const chars = typeof text === "string" ? [...text] : text;
  if (!chars.length) throw Error("empty book");
  const pages = [];
  let lines = [];
  for (let a = 0; a < chars.length;) {
    const inset = !a || chars[a-1] === "\n" ? 2 : 0;
    let b = a;
    while (b < chars.length && chars[b] !== "\n" && b-a < 21-inset) b++;
    // Paragraph breaks belong to the preceding source span. Never split before
    // stop punctuation or after an opening quote unless a single glyph remains.
    if (chars[b] === "\n") b++;
    else if (b < chars.length)
      while (b > a+1 && (STOP.includes(chars[b]) || OPEN.includes(chars[b-1]))) b--;
    lines.push({a,b,s:chars.slice(a,b).join("").replace(/\n$/,""),inset});
    if (lines.length === (pages.length ? 17 : 14) || b === chars.length) {
      pages.push({number:pages.length+1,a:lines[0].a,b,lines});
      lines = [];
    }
    a = b;
  }
  return pages;
}

export class Room {
  constructor(readerDir, {book = classic(), bili = null, fetch = globalThis.fetch} = {}) {
    this.root = readerDir;
    if (readerDir) mkdirSync(readerDir,{recursive:true,mode:0o700});
    this.file = readerDir ? join(readerDir,"marks.json") : null;
    this.marks = this.file ? read(this.file) : {};
    this.recovery = new Map();
    this.bili = bili;
    this.fetch = fetch;
    this.origin = book;
    this.rev = 0;
    this.shot = 0;
    this.history = [];
    this.nodes = new Map();
    // An initial placeholder must not overwrite a still-restorable mark.
    this.mount(book,null,false);
    this.home();
  }
  mount(book,link=null,remember=true) {
    const sheets = book.sheets;
    const chars = [...book.text];
    const pages = sheets ?? paginate(chars);
    // The reader writes each line before the world checkpoint. Never roll
    // a live mark back; recover a missing one only at an exact source row.
    const saved = this.recovery.get(book.edition);
    const hint = Number.isSafeInteger(saved?.at) && pages.some(p =>
      (saved.page == null || saved.page === p.number) && p.lines.some(line => line.a === saved.at)) ? saved : null;
    const at = this.marks[book.edition]?.at ?? hint?.at ?? 0;
    const contains = row => row.a <= at && at < row.b;
    const page = pages.find(contains) ?? pages[0];
    this.book = book;
    this.chars = chars;
    this.pages = pages;
    this.spread = sheets ? page.number - (page.number+1)%2 : page.number - page.number%2;
    this.reflow();
    this.line = Math.max(0,this.lines.findIndex(contains));
    this.restoreClock(hint);
    this.recovery.delete(book.edition);
    this.nodes.set(book.edition,book);
    this.rev++;
    if (remember) this.mark(link);
  }
  restoreClock(point) {
    if (point?.at !== this.cursor.a) return;
    this.clock = Number.isFinite(point.clock) ? Math.max(0,Math.min(point.clock,this.duration)) : 0;
    this.end = point.end === true;
  }
  reflow() {
    this.leaves = [this.spread,this.spread+1].map(number => this.pages[number-1] ?? {number,a:0,b:0,lines:[]});
    this.lines = this.leaves.flatMap(({lines,number},side) =>
      lines.map((line,row) => ({...line,number,row,side})));
    this.line = 0;
    this.clock = 0;
    this.end = false;
  }
  mark(link=null) {
    const {a,number,row} = this.cursor;
    const mark = this.marks[this.book.edition] ??= {};
    if (link) mark.link = link;
    // Keep the previous reader's nanosecond time base, including when several
    // pages are visited in one JS clock tick. Timestamps order resume links only.
    this.stamp = Math.max(Date.now()*1e6,(this.stamp ?? 0)+1e3);
    Object.assign(mark,{at:a,n:number,row,ts:this.stamp});
    if (this.file) save(this.file,this.marks);
  }
  get cursor() { return this.lines[this.line]; }
  get can_next() { return this.spread+2 <= this.pages.length; }
  span() { return this.chars.slice(this.lines[0].a,this.lines.at(-1).b).join(""); }
  turn(delta) {
    if (delta !== 1 && delta !== -1) return false;
    const n = this.spread + delta*2;
    if (n < 0 || n > this.pages.length) return false;
    this.spread = n;
    this.reflow();
    this.rev++;
    this.mark();
    return true;
  }
  follow(seconds) {
    if (this.end) return;
    this.clock += Math.max(0,Math.min(seconds,.2));
    if (this.clock < this.duration) return;
    if (this.line+1 === this.lines.length) this.end = true;
    else {
      this.line++;
      this.clock = 0;
      this.mark();
    }
  }
  get duration() {
    const s = [...this.cursor.s];
    return .43 + s.length/6.3 + s.filter(c => STOP.includes(c)).length*.11;
  }
  eyes() {
    const l = this.cursor;
    const frac = Math.min(1,this.clock/this.duration);
    const col = l.inset+.55+Math.floor(frac*5)/5*Math.max(0,[...l.s].length-1);
    const x = (l.side ? .067 : -.067)+(.1334/900)*(93+34*col-450);
    const y = .1783*(.5-(137+57*(l.row+(l.number===1 ? 3 : 0)))/1200);
    return [x*.97,y];
  }
  home() {
    const links = [item("百合会","原创小说  /  最近更新","recent",LIST)];
    if (!this.origin.empty) links.push(item(this.origin.title,this.origin.author+"  /  "+this.origin.source,"classic",this.origin.url));
    if (this.bili) links.push(item("哔哩哔哩","游客浏览  /  未接账号","bili"));
    const resume = Object.values(this.marks).filter(m => m.link).sort((a,b) => b.ts-a.ts);
    for (const {link,n} of resume.slice(0,10))
      if (link.op === "chapter" && isChapter(link.url))
        links.push(item(link.work+"  ·  "+link.label,"续读  /  第 "+n+" 页","resume",link.url,{link}));
    this.history = [];
    this.tab = node("夜读书架","ema://desk",links);
    this.rev++;
  }
  window() {
    const t = this.tab;
    return {...t,links:t.links.slice(t.offset,t.offset+5),count:t.links.length,back:!!this.history.length};
  }
  observe() {
    return {rev:this.rev,book:this.book.details,spread:this.spread,total:this.pages.length,
      leaves:this.leaves,desk:this.window(),next:this.can_next,prev:this.spread>=2,bili:!!this.bili};
  }
  tick() {
    return {n:this.cursor.number,line:this.cursor.row,end:this.end,shot:this.shot,rev:this.rev};
  }
  navigate(op) {
    if (op === "home") return this.home();
    if (op === "back" && this.history.length) this.tab = this.history.pop();
    else if (op === "later" || op === "earlier") {
      const offset = this.tab.offset + (op === "later" ? 5 : -5);
      if (offset < 0 || offset >= this.tab.links.length) throw Error("没有更多");
      this.tab.offset = offset;
    } else throw Error("无此操作");
    this.rev++;
  }
  // Fetch is speculative: only commit mutates the room, after checking revision.
  async fetch_link(rev,index) {
    const {links} = this.window();
    if (rev !== this.rev || !Number.isInteger(index) || index < 0 || index >= links.length)
      throw Error("旧页面");
    const link = links[index].op === "resume" ? links[index].link : links[index];
    switch(link.op) {
      case "classic": return [this.origin,null];
      case "recent": return [node("百合会  /  原创小说",LIST,await recent(this.fetch)),null];
      case "contents": return [node(link.label,link.url,await contents(link,this.fetch)),null];
      case "chapter": {
        if (!isChapter(link.url)) throw Error("只读窗口");
        const cached = [...this.nodes.values()].find(b => b.url === link.url);
        return [cached ?? await chapter(link,this.fetch),link];
      }
      case "bili":
      case "inspect":
        if (this.bili) return [await this.bili(link),null];
    }
    throw Error("只读窗口");
  }
  commit(rev,[page,link]) {
    if (rev !== this.rev) throw Error("页面变了，忽略旧请求");
    if (page instanceof Book) {
      this.mount(page,link);
      this.shot = 1;
    } else {
      this.history = [...this.history,this.tab].slice(-12);
      this.tab = page;
      this.rev++;
      this.shot = 2;
    }
  }
  agent() {
    const d = this.window();
    return {版本:this.rev,电脑:d.title,可选:d.links.map((l,i) => [i,l.label,l.by]),
      书名:this.book.title,章节:this.book.section,书页:this.cursor.number,来源:this.book.source,
      行:this.cursor.row+1,纸面内容:this.span(),下一张:this.can_next};
  }
  fragment() {
    let i = this.cursor.a;
    while (i > this.lines[0].a && !"。！？\n".includes(this.chars[i-1])) i--;
    const first = this.chars.slice(i,this.lines.at(-1).b);
    const end = first.findIndex((c,j) => c === "\n" || j > 0 && "。！？".includes(c));
    return first.slice(0,end < 0 ? first.length : end+1).join("").trim();
  }
}
