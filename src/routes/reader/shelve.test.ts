import { describe, expect, it } from "vitest";
import type { ArticleMeta } from "../../ipc/articles";
import { progressLabel, quoteOf, shelve } from "./shelve";

const meta = (id: number, o: Partial<ArticleMeta> = {}): ArticleMeta => ({
  id,
  title: `T${id}`,
  sourcePath: null,
  words: 100,
  progress: 0,
  createdAt: id,
  updatedAt: id,
  openedAt: null,
  excerpt: "",
  author: null,
  chapters: 0,
  cover: null,
  lastText: null,
  chapterTitle: null,
  art: null,
  artWords: null,
  ...o,
});

describe("shelve", () => {
  const list = [meta(1, { chapters: 3, title: "Moby-Dick", author: "Herman Melville", openedAt: 50 }), meta(2, { title: "Paging speed", openedAt: 90 }), meta(3, { chapters: 1, title: "Walden" })];
  const ids = (a: ArticleMeta[]) => a.map((m) => m.id);

  it("splits books and articles and keeps the order", () => {
    const s = shelve(list, "");
    expect([ids(s.books), ids(s.articles)]).toEqual([[1, 3], [2]]);
  });

  it("continues with the one opened last", () => {
    expect(shelve(list, "").current?.id).toBe(2);
    expect(shelve([meta(1), meta(2)], "").current).toBeNull();
  });

  it("finds by title or author, ignoring case", () => {
    expect(ids(shelve(list, " melville ").books)).toEqual([1]);
    expect(ids(shelve(list, "PAGING").articles)).toEqual([2]);
    expect(shelve(list, "moby").current).toBeNull();
    expect(shelve(list, "  ").current?.id).toBe(2);
  });
});

describe("progressLabel", () => {
  const label = (progress: number) => progressLabel(meta(1, { progress }));
  it("has three stages", () => {
    expect(label(0)).toEqual({ kind: "new" });
    expect(label(0.02)).toEqual({ kind: "new" });
    expect(label(0.17)).toEqual({ kind: "reading", percent: 17 });
    expect(label(0.979)).toEqual({ kind: "reading", percent: 97 });
    expect(label(0.98)).toEqual({ kind: "done" });
  });
});

describe("quoteOf", () => {
  it("starts at the next sentence when the page began in the middle of one", () => {
    expect(quoteOf("word. The groups change more swiftly.")).toBe("The groups change more swiftly.");
    expect(quoteOf("he said.” “Come in,” she replied.")).toBe("“Come in,” she replied.");
  });

  it("leaves a whole sentence alone", () => {
    expect(quoteOf("Call me Ishmael. Some years ago.")).toBe("Call me Ishmael. Some years ago.");
    expect(quoteOf("no sentence end in sight")).toBe("no sentence end in sight");
    expect(quoteOf("他说。然后走了。")).toBe("他说。然后走了。");
  });

  it("drops the word cut in half at the end", () => {
    const long = `Start ${"abcd ".repeat(38)}abcdefgh`.slice(0, 200);
    expect(quoteOf(long)).toBe(`Start ${"abcd ".repeat(38).trim()}…`);
  });
});
