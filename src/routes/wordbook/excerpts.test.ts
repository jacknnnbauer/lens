import { describe, expect, it } from "vitest";
import type { Excerpt } from "../../ipc/annotations";
import { dailyPicks, excerptsMarkdown, filterExcerpts, groupExcerpts } from "./excerpts";

let n = 0;
const ex = (articleId: number, chapter: number, quote: string, o: Partial<Excerpt> = {}): Excerpt => ({
  id: ++n,
  articleId,
  chapter,
  quote,
  prefix: "",
  suffix: "",
  page: null,
  color: "yellow",
  note: null,
  createdAt: Date.UTC(2026, 11, 1, 2, 30) + n,
  updatedAt: 0,
  title: articleId === 1 ? "The Great Gatsby" : "A Blog Post",
  author: articleId === 1 ? "F. Scott Fitzgerald" : null,
  chapterTitle: articleId === 1 ? `Chapter ${chapter}` : null,
  ...o,
});

const items = [
  ex(1, 1, "In my younger and more vulnerable years", { note: "开篇名句" }),
  ex(1, 1, "reserving judgements", { color: "green" }),
  ex(1, 3, "There was music from my neighbour's house", { color: "blue" }),
  ex(2, 0, "a plain article line", { color: "pink", note: "line one\nline two" }),
];

describe("excerpts", () => {
  it("groups_by_book_then_chapter_keeping_order", () => {
    const g = groupExcerpts(items);
    expect(g.map((b) => [b.title, b.chapters.map((c) => [c.title, c.items.length])])).toEqual([
      ["The Great Gatsby", [["Chapter 1", 2], ["Chapter 3", 1]]],
      ["A Blog Post", [["", 1]]],
    ]);
  });

  it("drops_a_chapter_title_that_only_repeats_the_book_title", () => {
    const g = groupExcerpts([ex(1, 1, "x", { chapterTitle: "The Great Gatsby by F. Scott Fitzgerald" })]);
    expect(g[0].chapters[0].title).toBe("");
  });

  it("filters_by_color_notes_and_search_over_quote_note_and_title", () => {
    expect(filterExcerpts(items, { color: "green" }).map((e) => e.quote)).toEqual(["reserving judgements"]);
    expect(filterExcerpts(items, { notesOnly: true }).length).toBe(2);
    expect(filterExcerpts(items, { search: "名句" }).map((e) => e.quote)).toEqual(["In my younger and more vulnerable years"]);
    expect(filterExcerpts(items, { search: "gatsby" }).length).toBe(3);
    expect(filterExcerpts(items, { search: "MUSIC" }).length).toBe(1);
  });

  it("daily_picks_are_stable_for_a_day_and_change_between_days", () => {
    const many = Array.from({ length: 40 }, (_, i) => ex(1, 1, `q${i}`));
    const a = dailyPicks(many, "2026-12-19");
    expect(a).toHaveLength(5);
    expect(new Set(a.map((e) => e.id)).size).toBe(5);
    expect(dailyPicks(many, "2026-12-19").map((e) => e.id)).toEqual(a.map((e) => e.id));
    expect(dailyPicks(many, "2026-12-20").map((e) => e.id)).not.toEqual(a.map((e) => e.id));
    expect(dailyPicks(items.slice(0, 2), "2026-12-19")).toHaveLength(2);
  });

  it("markdown_has_book_and_chapter_headings_quotes_and_notes", () => {
    const md = excerptsMarkdown(items, new Date(Date.UTC(2026, 11, 19)));
    expect(md).toContain("## The Great Gatsby\n\n*F. Scott Fitzgerald*");
    expect(md).toContain("### Chapter 1");
    expect(md).toContain("> In my younger and more vulnerable years\n\n开篇名句");
    // 多行批注原样分行，多行原文每行都加 >
    expect(md).toContain("line one\nline two");
    expect(excerptsMarkdown([ex(2, 0, "a\nb")], new Date())).toContain("> a\n> b");
    // 普通文章没有章节标题
    expect(md).not.toContain("### \n");
    expect(md.startsWith("# ")).toBe(true);
  });
});
