// One physical page per 11 rows of 13 Unicode code points. Keep opening and
// closing punctuation attached where space permits. Blank lines are skipped.
export function paginate(text) {
  const lines = [];
  const closing = "。，、！：；？…」”》’）—";
  for (const paragraph of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (!paragraph.trim()) continue;
    const chars = Array.from(paragraph);
    if (chars.length >= 10) chars.unshift("　", "　");
    for (let i = 0; i < chars.length;) {
      let count = Math.min(13, chars.length - i);
      while (
        count > 7 &&
        i + count < chars.length &&
        ("「“《‘（".includes(chars[i + count - 1]) || closing.includes(chars[i + count]))
      )
        count--;
      lines.push(chars.slice(i, i + count).join(""));
      i += count;
    }
  }
  const pages = [];
  for (let i = 0; i < lines.length; i += 11) pages.push(lines.slice(i, i + 11));
  return pages;
}
