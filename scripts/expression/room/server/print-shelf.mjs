// Install reviewed public works, not catalogue hits, scraped snippets, or private uploads.
// The readable text lives in an actor-local sidecar; no network access at build time.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { paginate } from "./pages.mjs";

const sha = value => createHash("sha256").update(value).digest("hex");
const works = [{
  id: 0, title: "丽石的日记", author: "庐隐",
  url: "https://www.kepub.net/book/40823/10001", source: "可阅文学",
  blurb: "庐隐 · 短篇小说 · 可阅文学", color: "#92b8b6",
  digest: "dcf9ce98c01af2a9fb607d1c39bf45fb6d4952f6ab98de73c275a30357157a31",
  version: 4110935817,
}];
const layout = ["8b6319f41cd8d724996e3aa8739d39af0bb1731ec86204ca47ee973f86378ac3"];

export function printShelf(directory, actor) {
  const meta = JSON.parse(readFileSync(join(directory,"edition.json"),"utf8"));
  const text = readFileSync(join(directory, "40823.txt"), "utf8");
  const book = works[0];
  if (meta.url !== book.url || meta.digest !== book.digest || sha(text) !== book.digest)
    throw Error("Unverified reading source");
  const paper = paginate(text);
  if (paper.flat().join("").replace(/\s/g,"") !== text.replace(/\s/g,""))
    throw Error("Incomplete print edition");
  const manifest = {schema: 1, actor, entries: [{...book, paper}]};
  validateShelf(manifest,actor);
  return manifest;
}

export function validateShelf(doc, actor) {
  if (!actor || doc?.actor !== actor || doc.schema !== 1 ||
      !Array.isArray(doc.entries) || doc.entries.length !== works.length)
    throw Error("Missing or incompatible physical shelf");
  return works.map((work,i) => {
    const row = doc.entries[i], paper = row?.paper;
    if (!Array.isArray(paper) || Object.keys(work).some(k=>work[k] !== row[k]) ||
        sha(JSON.stringify(paper)) !== layout[i]) throw Error("Invalid print edition");
    return {...work, paper};
  });
}
