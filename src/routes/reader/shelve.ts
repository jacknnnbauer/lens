// 书架怎么排、进度怎么写。只算，不碰页面。

import type { ArticleMeta } from "../../ipc/articles";

export interface ShelfList {
  /** 最近打开的一篇；正在搜索、从没打开过时为 null */
  current: ArticleMeta | null;
  books: ArticleMeta[];
  articles: ArticleMeta[];
}

/** list 已按最近打开排好；query 按书名、作者找，不分大小写 */
export function shelve(list: ArticleMeta[], query: string): ShelfList {
  const q = query.trim().toLowerCase();
  const shown = q ? list.filter((a) => a.title.toLowerCase().includes(q) || (a.author ?? "").toLowerCase().includes(q)) : list;
  let current: ArticleMeta | null = null;
  if (!q) for (const a of list) if (a.openedAt !== null && a.openedAt > (current?.openedAt ?? -1)) current = a;
  return { current, books: shown.filter((a) => a.chapters > 0), articles: shown.filter((a) => a.chapters === 0) };
}

export type ProgressLabel = { kind: "new" } | { kind: "reading"; percent: number } | { kind: "done" };

/** 2% 以内算还没开始（刚翻开看了一眼），98% 起算读完（后面多半是附录、许可证） */
export function progressLabel(a: Pick<ArticleMeta, "progress">): ProgressLabel {
  if (a.progress <= 0.02) return { kind: "new" };
  if (a.progress >= 0.98) return { kind: "done" };
  return { kind: "reading", percent: Math.min(97, Math.round(a.progress * 100)) };
}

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
