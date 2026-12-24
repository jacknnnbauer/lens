import { describe, expect, it } from "vitest";
import { calendar, monthOf, shiftMonth } from "./month";
import { layoutMonth } from "./monthCard";
import type { ArticleMeta } from "../ipc/articles";

const book = (id: number, extra: Partial<ArticleMeta> = {}) => ({ id, title: `Book ${id}`, author: null, progress: 0.24, finished: null, ...extra }) as ArticleMeta;
const measure = (s: string) => s.length * 10;

describe("month", () => {
  it("runs from the first to the first", () => {
    const m = monthOf(new Date(2026, 11, 24, 23, 59));
    expect([m.fromDay, m.toDay, m.year, m.month]).toEqual(["2026-12-01", "2027-01-01", 2026, 12]);
    expect(m.toMs).toBe(new Date(2027, 0, 1).getTime());
    expect(shiftMonth(m, 1).fromDay).toBe("2027-01-01");
    expect(shiftMonth(monthOf(new Date(2026, 2, 31)), -1).fromDay).toBe("2026-02-01");
  });

  it("the calendar starts on Monday and has no empty weeks", () => {
    const nov = calendar(monthOf(new Date(2026, 10, 5))); // 2026-11-01 周日
    expect(nov).toHaveLength(6);
    expect(nov[0]).toEqual([null, null, null, null, null, null, 1]);
    expect(nov[5]).toEqual([30, null, null, null, null, null, null]);
    expect(calendar(monthOf(new Date(2027, 1, 1)))).toHaveLength(4); // 2027-02 正好四周
  });
});

describe("layoutMonth", () => {
  const m = monthOf(new Date(2026, 10, 5));
  it("puts the day's book in the calendar and leaves out what is zero", () => {
    const l = layoutMonth(
      m,
      {
        days: [
          { day: "2026-11-02", seconds: 5160, articleId: 1 },
          { day: "2026-11-03", seconds: 20, articleId: 1 },
          { day: "2026-11-04", seconds: 600, articleId: null },
        ],
        books: [
          { articleId: 1, seconds: 5180, words: 8, marks: 0 },
          { articleId: 9, seconds: 600, words: 1, marks: 1 },
        ],
      },
      [book(1)],
      measure,
    )!;
    const cell = (d: number) => l.cells.find((c) => c.date === d)!;
    expect(l.cells).toHaveLength(30);
    expect([cell(2).book?.id, cell(2).time]).toEqual([1, "1 时 26 分"]);
    expect([cell(3).book, cell(3).time]).toEqual([null, null]);
    expect([cell(4).book, cell(4).time]).toEqual([null, "10 分"]);
    expect(l.total).toBe("1 小时 36 分");
    expect(l.days).toBe(2);
    expect(l.rows.map((r) => r.meta)).toEqual(["1 小时 26 分 · 读到 24% · 收了 8 个词"]);
  });

  it("lists eight books at most and says how many more", () => {
    const books = Array.from({ length: 11 }, (_, i) => ({ articleId: i + 1, seconds: 600, words: 0, marks: 0 }));
    const l = layoutMonth(m, { days: [{ day: "2026-11-02", seconds: 6600, articleId: 1 }], books }, books.map((b) => book(b.articleId)), measure)!;
    expect(l.rows).toHaveLength(8);
    expect(l.more).toBe(3);
    expect(l.height).toBeGreaterThan(l.rows[7].top);
  });

  it("a month without reading has no card", () => {
    expect(layoutMonth(m, { days: [], books: [] }, [], measure)).toBeNull();
  });
});
