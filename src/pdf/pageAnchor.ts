// 在 PDF 原版页面上划的线存成什么：重排正文里有这段话就按正文存（两种视图都看得见），没有才记页码和页面上的原字。

import { makeAnchor } from "../annotations/anchor";
import { findQuote, fold, joinLines } from "./textMap";

/** 选中的一段连同前后的字 */
export interface PageSelection {
  page: number;
  text: string;
  start: number;
  end: number;
}

export interface PageAnchor {
  chapter: number;
  page: number | null;
  quote: string;
  prefix: string;
  suffix: string;
}

const CONTEXT = 32;

/** 一页（或接连几页）上选中的部分拼成一段通顺的文字 */
export function selectionText(parts: PageSelection[]): PageSelection {
  const first = parts[0];
  const last = parts[parts.length - 1];
  const before = joinLines(first.text.slice(0, first.start));
  const body = joinLines(parts.map((p) => p.text.slice(p.start, p.end)).join("\n"));
  const after = joinLines(last.text.slice(last.end));
  // 选的时候词的前后有没有空格
  const head = before && /\s$/.test(first.text.slice(0, first.start)) ? `${before} ` : before;
  const tail = after && /^\s/.test(last.text.slice(last.end)) ? ` ${after}` : after;
  return { page: first.page, text: head + body + tail, start: head.length, end: head.length + body.length };
}

/** 这一页上可能有哪几章（正在读的那一章排在前面）：章从页中间开始时，这一页前半还是上一章 */
export function chaptersOn(pdfPages: number[], page: number, total: number): number[] {
  const out: number[] = [];
  for (let i = pdfPages.length - 1; i >= 0; i--) {
    const [from, to] = pagesOf(pdfPages, i, total);
    if (page >= from && page <= to) out.push(i);
  }
  return out;
}

/** 这一章从第几页到第几页（两头都含） */
export function pagesOf(pdfPages: number[], chapter: number, total: number): [number, number] {
  const from = pdfPages[chapter] ?? 1;
  return [from, Math.max(from, pdfPages[chapter + 1] ?? total)];
}

export async function anchorFor(sel: PageSelection, chapters: number[], chapterText: (chapter: number) => Promise<string>): Promise<PageAnchor> {
  const here = {
    quote: sel.text.slice(sel.start, sel.end),
    prefix: sel.text.slice(Math.max(0, sel.start - CONTEXT), sel.start),
    suffix: sel.text.slice(sel.end, sel.end + CONTEXT),
  };
  for (const chapter of chapters) {
    const text = await chapterText(chapter).catch(() => "");
    const at = findQuote(text, fold(text), here);
    if (at) return { chapter, page: null, ...makeAnchor(text, ...at) };
  }
  return { chapter: chapters[0] ?? 0, page: sel.page, ...here };
}
