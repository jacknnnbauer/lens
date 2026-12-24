import { describe, expect, it } from "vitest";
import type { ArticleMeta } from "../../ipc/articles";
import { arrange, cells, countBooks, groupName, progressLabel, quoteOf, shelve } from "./shelve";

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
  finished: null,
  groupId: null,
  groupName: null,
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

describe("progress set by hand", () => {
  it("wins over the measured one", () => {
    expect(progressLabel(meta(1, { progress: 0.3, finished: true }))).toEqual({ kind: "done" });
    expect(progressLabel(meta(1, { progress: 0, finished: true }))).toEqual({ kind: "done" });
    expect(progressLabel(meta(1, { progress: 1, finished: false }))).toEqual({ kind: "reading", percent: 99 });
  });

  it("a book marked as read is not offered to continue", () => {
    expect(shelve([meta(1, { openedAt: 9, finished: true }), meta(2, { openedAt: 5 })], "").current?.id).toBe(2);
    expect(shelve([meta(1, { openedAt: 9, finished: true })], "").current).toBeNull();
  });
});

describe("arranging the shelf", () => {
  const b = (id: number, o: Partial<ArticleMeta>) => meta(id, { chapters: 3, ...o });
  const books = [
    b(1, { title: "The Waves", author: "Virginia Woolf", progress: 0.5, openedAt: 90 }),
    b(2, { title: "Emma", author: "Jane Austen", progress: 1, openedAt: 80 }),
    b(3, { title: "An Ideal Husband", author: null, openedAt: 70 }),
    b(4, { title: "Persuasion", author: "Jane Austen", finished: true }),
  ];
  const ids = (l: ArticleMeta[]) => l.map((x) => x.id);

  it("counts by stage", () => {
    expect(countBooks(books)).toEqual({ all: 4, reading: 1, new: 1, done: 2 });
  });

  it("filters and sorts", () => {
    expect(ids(arrange(books, "all", "recent"))).toEqual([1, 2, 3, 4]);
    expect(ids(arrange(books, "done", "recent"))).toEqual([2, 4]);
    // 书名不看开头的 The / A / An；作者空着的排最后，同一作者按书名
    expect(ids(arrange(books, "all", "title"))).toEqual([2, 3, 4, 1]);
    expect(ids(arrange(books, "all", "author"))).toEqual([2, 4, 1, 3]);
    expect(ids(arrange(books, "all", "added"))).toEqual([4, 3, 2, 1]);
  });

  it("authors go by family name", () => {
    const names = ["Jane Austen", "Woolf, Virginia", "Jim Collins; Jerry I. Porras", "鲁迅", "George Eliot"].map((author, i) => b(i + 1, { author, title: `T${i}` }));
    expect(arrange(names, "all", "author").map((x) => x.author)).toEqual(["Jane Austen", "Jim Collins; Jerry I. Porras", "George Eliot", "Woolf, Virginia", "鲁迅"]);
  });

  it("a group sits where its first book would be", () => {
    const g = { groupId: 7, groupName: "Austen" };
    const list = cells([books[0], { ...books[1], ...g }, books[2], { ...books[3], ...g }]);
    expect(list.map((c) => (c.kind === "book" ? c.book.id : [c.id, c.name, ids(c.books)]))).toEqual([1, [7, "Austen", [2, 4]], 3]);
  });

  it("suggests a name when two books meet", () => {
    expect(groupName(books[1], books[3])).toBe("Jane Austen");
    expect(groupName(books[0], books[1])).toBe("新书单");
    expect(groupName(books[2], books[2])).toBe("新书单");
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
