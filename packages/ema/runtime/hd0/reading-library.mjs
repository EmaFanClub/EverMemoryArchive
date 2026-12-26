// Only explicitly opened, public HTML links. No cookies, redirects, or chapter cache on disk.
import { decodeHTML } from "entities";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { digest, read } from "../io.mjs";

export const BASE = "https://www.yamibo.com";
export const LIST = BASE + "/novel/list?q=1";
export const CLASSIC = "https://www.kepub.net/book/40823/10001";
const novel = /^https:\/\/www\.yamibo\.com\/novel\/[0-9]{1,10}$/;
const chapterURL = /^https:\/\/www\.yamibo\.com\/novel\/view-chapter\?id=[0-9]{1,12}$/;
const limit = 1_000_000;
const cut = (s,n) => [...s].slice(0,n).join("");

export class Book {
  constructor(title, author, section, source, url, text) {
    Object.assign(this, {title, author, section, source, url, text, edition:digest(url + "\n" + text)});
    Object.freeze(this);
  }
  get empty() { return !this.url; }
  get details() {
    const {text, ...details} = this;
    return details;
  }
}

export function fixtureBook(text = "line one. ".repeat(750)) {
  return new Book("Sample", "Example", "A", "offline", "fixture", text);
}

export function classic(shelf = process.env.EMA_HD0_SHELF || join(import.meta.dirname, "../shelf")) {
  const meta = read(join(shelf, "edition.json"));
  const text = new TextDecoder("utf-8",{fatal:true,ignoreBOM:true})
    .decode(readFileSync(join(shelf, "40823.txt"))).replace(/\r\n?/g,"\n");
  if (meta.url !== CLASSIC || digest(text) !== meta.digest) throw Error("书本与版本不符");
  return new Book("丽石的日记", "庐隐", "短篇", "可阅文学", CLASSIC, text);
}

export const item = (label,by,op,url="",extra={}) => ({label,by,op,url,...extra});
export const node = (title,address,links) => ({title,address,links,offset:0});
export const isChapter = url => typeof url === "string" && chapterURL.test(url);

async function page(url,get,seconds) {
  const r = await get(url, {
    method:"GET", credentials:"omit", redirect:"manual", referrerPolicy:"no-referrer",
    headers:{"User-Agent":"EMA-Shelf/0.1 personal reader",Accept:"text/html"},
    signal:AbortSignal.timeout(seconds*1000)
  });
  if (r.status !== 200 || r.redirected || !r.body ||
      r.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "text/html") {
    // A cleanup failure cannot reclassify an HTTP denial as a transport timeout.
    try { await r.body?.cancel(); } catch {}
    throw Error("页面不可用");
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of r.body) {
    bytes += chunk.byteLength;
    if (bytes > limit) throw Error("页面不可用");
    chunks.push(chunk);
  }
  return new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks,bytes));
}

async function fetchPage(url, get = globalThis.fetch) {
  // Only a transport timeout or reset merits a second attempt; never retry a denial.
  try {
    return await page(url,get,7);
  } catch(error) {
    const code = error.cause?.code ?? error.code;
    if (error.name !== "TimeoutError" && !["ECONNRESET","ETIMEDOUT","UND_ERR_CONNECT_TIMEOUT",
          "UND_ERR_HEADERS_TIMEOUT","UND_ERR_BODY_TIMEOUT"].includes(code)) throw error;
    return page(url,get,13);
  }
}

function clean(s) {
  // Chapter editions hash the rendered text, not the spelling of HTML references.
  return decodeHTML(s.replace(/<[^>]*>/g,""))
    .replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,"").trim();
}
function prose(markup) {
  const blocked = /登录后|仅限会员|付费阅读|解锁章节|需先登录/;
  if (/<(?:script|iframe|style|img|svg|form)\b/i.test(markup) || blocked.test(markup))
    throw Error("请到原站阅读");
  const text = markup.split(/<(?:br\b[^>]*|\/?p(?:\s[^>]*)?)>/i).map(clean).filter(Boolean).join("\n");
  if (blocked.test(text)) throw Error("请到原站阅读");
  const n = [...text].length;
  if (n < 240 || n > 60000) throw Error("无法确认正文，保留原书");
  return text;
}
function matchedTitle(html, label) {
  const title = html.match(/<title>(.*?)<\/title>/s);
  if (!title || typeof label !== "string") return null;
  const name = clean(title[1]).replace(/ - 百合会$/,"");
  return name === label || label.endsWith("…") && [...label].length > 4 && name.startsWith(label.slice(0,-1))
    ? name : null;
}

export async function recent(get) {
  const body = await fetchPage(LIST,get);
  const rows = [];
  for (const [,id,title,by] of body.matchAll(/<a href="\/novel\/(\d{1,10})">([^<>]+)<\/a><\/td><td><a [^>]+>([^<]+)<\/a>/g)) {
    rows.push(item(cut(clean(title),80), cut(clean(by),44), "contents", BASE+"/novel/"+id));
    if (rows.length === 50) break;
  }
  if (!rows.length) throw Error("没有可确认的书目");
  return rows;
}
export async function contents(link,get) {
  if (typeof link?.url !== "string" || !novel.test(link.url)) throw Error("不在这台电脑的书库里");
  const body = await fetchPage(link.url,get);
  if (!matchedTitle(body,link.label)) throw Error("书名不匹配");
  const rows = [];
  for (const [,id,title] of body.matchAll(/href="\/novel\/view-chapter\?id=(\d{1,12})">([^<>]*)<\/a>/g))
    rows.push(item(cut(clean(title),72), link.by,"chapter", BASE+"/novel/view-chapter?id="+id, {work:link.label}));
  if (!rows.length) throw Error("本站没有开放章节");
  return rows;
}
export async function chapter(link,get) {
  if (!isChapter(link?.url)) throw Error("不在这台电脑的书库里");
  const body = await fetchPage(link.url,get);
  const match = body.match(/<div id="txt"\s[^>]*>.*?<div class="panel-body">(.*?)<\/div>/s);
  const section = matchedTitle(body,link.label);
  if (!match?.[1].includes("<p>") || !section) throw Error("本章请到原站阅读");
  return new Book(link.work,link.by,section,"百合会",link.url,prose(match[1]));
}
