import { library, saveLibrary, place } from "./library.mjs";
import { actors } from "./activity-model.mjs";
import { editions, volume } from "./editions.mjs";

// A resident reading on a private screen still has a book-shaped pose prop.
// It has no shelf ID. Never let volume(undefined) alias it to edition zero.
export const isRoomBook = (book) => Number.isInteger(book?.id) && !!editions[book.id];

export function topBook(l) {
  return l.bins.table.filter((i) => !l.loans?.includes(i)).at(-1);
}
export const lines = (i, page) => [volume(i).paper[page * 2], volume(i).paper[page * 2 + 1] || []];
export function borrow(s, j, i = topBook(library(s)), page) {
  const l = library(s),
    a = actors(s)[j];
  if (!isRoomBook({id:i}) || a.book || l.loans?.includes(i)) return false;
  if (!l.bins.table.includes(i)) place(l, i, "table");
  const m = l.marks[i];
  l.loans ??= [null, null];
  l.loans[j] = i;
  l.change++;
  if (page != null) {
    m.page = page;
    saveLibrary(l);
  }
  a.book = {
    id: i,
    title: volume(i).title,
    color: volume(i).color,
    page: m.page,
    lines: lines(i, m.page),
    open: 0,
    phase: "read",
    fold: 0,
  };
  a.task = "read";
  return true;
}
export function putDown(s, j, to = "table") {
  const l = library(s),
    a = actors(s)[j],
    i = a.book.id;
  if (!isRoomBook(a.book)) {
    if (l.loans?.[j] != null) return false;
    a.book = null; // Fold the display prop, without moving a book or saving a bookmark.
    return true;
  }
  if (l.loans?.[j] !== i) return false;
  l.loans[j] = null;
  place(l, i, to);
  a.book = null;
  saveLibrary(l);
  return true;
}
