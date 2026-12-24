// 书架怎么排、进度怎么写。只算，不碰页面。

import { tr } from "../../i18n";
import type { ArticleMeta } from "../../ipc/articles";

export interface ShelfList {
  /** 最近打开、没标过读完的一篇；正在搜索、从没打开过时为 null */
  current: ArticleMeta | null;
  books: ArticleMeta[];
  articles: ArticleMeta[];
}

/** list 已按最近打开排好；query 按书名、作者找，不分大小写 */
export function shelve(list: ArticleMeta[], query: string): ShelfList {
  const q = query.trim().toLowerCase();
  const shown = q ? list.filter((a) => a.title.toLowerCase().includes(q) || (a.author ?? "").toLowerCase().includes(q)) : list;
  let current: ArticleMeta | null = null;
  if (!q) for (const a of list) if (a.finished !== true && a.openedAt !== null && a.openedAt > (current?.openedAt ?? -1)) current = a;
  return { current, books: shown.filter((a) => a.chapters > 0), articles: shown.filter((a) => a.chapters === 0) };
}

export type ProgressLabel = { kind: "new" } | { kind: "reading"; percent: number } | { kind: "done" };

/** 自己标过的以标的为准；没标过的，2% 以内算还没开始（刚翻开看了一眼），98% 起算读完（后面多半是附录、许可证） */
export function progressLabel(a: Pick<ArticleMeta, "progress" | "finished">): ProgressLabel {
  if (a.finished === true) return { kind: "done" };
  if (a.finished === false && a.progress >= 0.98) return { kind: "reading", percent: 99 };
  if (a.progress <= 0.02) return { kind: "new" };
  if (a.progress >= 0.98) return { kind: "done" };
  return { kind: "reading", percent: Math.min(97, Math.round(a.progress * 100)) };
}

export function progressText(a: ArticleMeta): string {
  const p = progressLabel(a);
  return p.kind === "new" ? tr("未开始") : p.kind === "done" ? tr("读完") : tr("读到 {p}%", { p: p.percent });
}

export type ShelfFilter = "all" | ProgressLabel["kind"];
export type ShelfSort = "recent" | "title" | "author" | "added";
export const FILTERS: ShelfFilter[] = ["all", "reading", "new", "done"];
export const SORTS: ShelfSort[] = ["recent", "title", "author", "added"];
/** 书到这么多本才出现筛选和排序，少的时候一眼就看得全 */
export const ARRANGE_FROM = 8;

export function countBooks(books: ArticleMeta[]): Record<ShelfFilter, number> {
  const n = { all: books.length, reading: 0, new: 0, done: 0 };
  for (const b of books) n[progressLabel(b).kind]++;
  return n;
}

const byText = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
const plainTitle = (a: ArticleMeta) => a.title.replace(/^(the|an?)\s+/i, "");
const byTitle = (a: ArticleMeta, b: ArticleMeta) => byText(plainTitle(a), plainTitle(b));

/** 第一位作者的姓：Jane Austen → Austen Jane，「Austen, Jane」不动，中文不动 */
function familyName(a: ArticleMeta): string {
  const first = (a.author ?? "").split(/;|&|、| and /)[0].trim();
  const m = /^([^,]+)\s+(\S+)$/.exec(first);
  return m ? `${m[2]} ${m[1]}` : first;
}

/** books 已按最近打开排好 */
export function arrange(books: ArticleMeta[], filter: ShelfFilter, sort: ShelfSort): ArticleMeta[] {
  const shown = filter === "all" ? [...books] : books.filter((b) => progressLabel(b).kind === filter);
  if (sort === "title") return shown.sort(byTitle);
  if (sort === "added") return shown.sort((a, b) => b.createdAt - a.createdAt);
  if (sort === "author") return shown.sort((a, b) => Number(!a.author) - Number(!b.author) || byText(familyName(a), familyName(b)) || byTitle(a, b));
  return shown;
}

export type ShelfCell = { kind: "book"; book: ArticleMeta } | { kind: "group"; id: number; name: string; books: ArticleMeta[] };

/** 同一个书单的书收成一格，放在它第一本书的位置 */
export function cells(books: ArticleMeta[]): ShelfCell[] {
  const out: ShelfCell[] = [];
  for (const book of books) {
    const at = book.groupId === null ? undefined : out.find((c) => c.kind === "group" && c.id === book.groupId);
    if (at?.kind === "group") at.books.push(book);
    else if (book.groupId !== null) out.push({ kind: "group", id: book.groupId, name: book.groupName ?? "", books: [book] });
    else out.push({ kind: "book", book });
  }
  return out;
}

/** 两本书放到一起时先给的名字：同一位作者就用作者 */
export const groupName = (a: ArticleMeta, b: ArticleMeta) => (a.author && a.author === b.author ? a.author : tr("新书单"));

/** 存下来的原文最多这么长（后端按这个截断） */
export const QUOTE_CHARS = 200;

/** 「上次读到」显示的那句：翻到的那一页常从半句话开始，这时从下一句起；末尾截断的半个词去掉 */
export function quoteOf(text: string): string {
  let t = text.trim();
  if (/^[^\p{Lu}\p{Lo}\p{N}“"‘'(]/u.test(t)) {
    const m = /[.!?…]["”’']?\s+(?=["“‘'(]?\p{Lu})/u.exec(t);
    if (m && m.index < QUOTE_CHARS / 2) t = t.slice(m.index + m[0].length);
  }
  return text.trim().length >= QUOTE_CHARS - 1 ? `${t.replace(/\s+\S*$/, "")}…` : t;
}
