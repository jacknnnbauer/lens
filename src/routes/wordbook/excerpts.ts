// 生词本 › 摘录：所有书的划线和批注。按书、章分组，按颜色 / 有没有批注 / 关键词筛，每天随机抽几条回顾，导出 Markdown、PDF。

import type { NotesInput } from "../../export-templates/notes";
import { isoDate, isoMinute } from "../../export-templates/template";
import { colorName, type ColorNames } from "../../annotations/colorNames";
import { tr } from "../../i18n";
import type { AnnotationColor, Excerpt } from "../../ipc/annotations";

export interface ExcerptChapter {
  chapter: number;
  /** 普通文章为空 */
  title: string;
  items: Excerpt[];
}

export interface ExcerptBook {
  articleId: number;
  title: string;
  author: string | null;
  chapters: ExcerptChapter[];
}

/** 章节名；一个文件装了好几章时，文件名常常就是书名（Gutenberg 的「The Great Gatsby by …」），那样不如不写 */
export function shownChapterTitle(bookTitle: string, chapter: string | null): string {
  const t = (chapter ?? "").trim();
  const book = bookTitle.trim().toLowerCase();
  return book && t.toLowerCase().startsWith(book) ? "" : t;
}

export const chapterTitle = (e: Excerpt) => shownChapterTitle(e.title, e.chapterTitle);

/** 按书、章分组；书和章的先后保持传进来的顺序（后端已经排好：最近打开的书在前，书里按章节、时间） */
export function groupExcerpts(items: Excerpt[]): ExcerptBook[] {
  const books: ExcerptBook[] = [];
  for (const e of items) {
    let b = books.find((x) => x.articleId === e.articleId);
    if (!b) books.push((b = { articleId: e.articleId, title: e.title, author: e.author, chapters: [] }));
    let c = b.chapters.find((x) => x.chapter === e.chapter);
    if (!c) b.chapters.push((c = { chapter: e.chapter, title: chapterTitle(e), items: [] }));
    c.items.push(e);
  }
  return books;
}

export interface ExcerptFilter {
  color?: AnnotationColor | null;
  notesOnly?: boolean;
  /** 在原文、批注、书名、章节名里找，不分大小写 */
  search?: string;
}

export function filterExcerpts(items: Excerpt[], f: ExcerptFilter): Excerpt[] {
  const q = (f.search ?? "").trim().toLowerCase();
  return items.filter(
    (e) =>
      (!f.color || e.color === f.color) &&
      (!f.notesOnly || !!e.note?.trim()) &&
      (!q || [e.quote, e.note ?? "", e.title, e.chapterTitle ?? ""].some((s) => s.toLowerCase().includes(q))),
  );
}

/** 今天的回顾：按日期定的伪随机，同一天打开几次都是这几条，第二天换一批 */
export function dailyPicks(items: Excerpt[], day: string, count = 5): Excerpt[] {
  let seed = 2166136261;
  for (const ch of day) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619) >>> 0;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const pool = [...items];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}

/** Markdown：一级标题「摘录」，二级书名、三级章节；原文用引用块，批注是普通段落，最后一行是时间和颜色 */
export function excerptsMarkdown(items: Excerpt[], exportedAt: Date, names?: ColorNames): string {
  const out = [`# ${tr("摘录")}`, "", `${tr("导出于 {d}", { d: isoDate(exportedAt) })} · ${tr("{n} 条", { n: items.length })}`];
  for (const b of groupExcerpts(items)) {
    out.push("", `## ${b.title}`);
    if (b.author) out.push("", `*${b.author}*`);
    for (const c of b.chapters) {
      if (c.title.trim()) out.push("", `### ${c.title.trim()}`);
      for (const e of c.items) {
        out.push("", e.quote.trim().split(/\r?\n/).map((l) => `> ${l}`).join("\n"));
        if (e.note?.trim()) out.push("", e.note.trim());
        out.push("", `<small>${isoMinute(e.createdAt)} · ${colorName(e.color, names)}</small>`);
      }
    }
  }
  return out.join("\n") + "\n";
}

/** PDF 沿用读书笔记的排版：封面题目「摘录」，每一组标题写「书名 · 章节」 */
export function excerptsNotesInput(items: Excerpt[], exportedAt: Date, names?: ColorNames): NotesInput {
  return {
    title: tr("摘录"),
    author: null,
    exportedAt,
    chapters: groupExcerpts(items).flatMap((b) =>
      b.chapters.map((c) => ({
        title: c.title.trim() ? `${b.title} · ${c.title.trim()}` : b.title,
        items: c.items.map((e) => ({ quote: e.quote, note: e.note, color: e.color, label: names?.[e.color], createdAt: e.createdAt })),
      })),
    ),
  };
}
