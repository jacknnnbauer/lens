import { describe, expect, it } from "vitest";
import { bookAt, bookFraction, columnAt, pageBox, pagesLeft, spreadAt, spreadCount } from "./pageMath";

describe("页数和页宽", () => {
  it("指定单页、双页；双页放不下时变单页", () => {
    expect(pageBox(1400, 17, { pages: "one" }).per).toBe(1);
    expect(pageBox(1400, 17, { pages: "auto" }).per).toBe(2);
    expect(pageBox(820, 17).per).toBe(1);
    expect(pageBox(820, 17, { pages: "two" }).per).toBe(2);
    expect(pageBox(600, 17, { pages: "two" }).per).toBe(1);
  });

  it("页宽按倍数变，但不超出窗口", () => {
    expect(pageBox(1400, 17, { pages: "one", measure: 0.8 }).column).toBe(Math.floor(38 * 17 * 0.8));
    expect(pageBox(1400, 17, { pages: "one", measure: 1.3 }).column).toBe(Math.floor(38 * 17 * 1.3));
    expect(pageBox(500, 17, { measure: 1.3 }).column).toBe(pageBox(500, 17).column);
    expect(pageBox(2200, 17, { measure: 1.3 }).column).toBeGreaterThan(pageBox(2200, 17).column);
  });
});

describe("page layout", () => {
  it("two_pages_when_wide_one_when_narrow", () => {
    const wide = pageBox(1170, 18);
    const narrow = pageBox(820, 18);
    expect(wide.per).toBe(2);
    expect(wide.step).toBe(2 * (wide.column + wide.gap));
    expect(wide.width).toBe(2 * wide.column + wide.gap);
    expect(narrow.per).toBe(1);
    expect(narrow.width).toBeLessThanOrEqual(38 * 18);
    expect(narrow.step).toBe(narrow.column + narrow.gap);
  });

  it("stays_usable_in_a_very_narrow_window", () => {
    const b = pageBox(60, 26);
    expect(b.column).toBeGreaterThan(0);
    expect(b.step).toBeGreaterThan(0);
  });

  it("word_position_to_spread", () => {
    const b = pageBox(1170, 18);
    expect(spreadAt(0, b)).toBe(0);
    expect(columnAt(b.column + b.gap, b)).toBe(1);
    expect(spreadAt(b.column + b.gap, b)).toBe(0); // 右页还是同一屏
    expect(spreadAt(b.step - 0.4, b)).toBe(1); // 亚像素误差算下一屏
  });

  it("counts_spreads_from_the_last_content", () => {
    const b = pageBox(1170, 18);
    expect(spreadCount(0, b)).toBe(1); // 空章节也有一页
    expect(spreadCount(b.column, b)).toBe(1);
    expect(spreadCount(b.step + b.column, b)).toBe(2);
    expect(spreadCount(b.step + 2 * b.column + b.gap, b)).toBe(2);
  });

  it("pages_left_counts_columns_after_this_spread", () => {
    expect(pagesLeft(0, 9, 2)).toBe(7);
    expect(pagesLeft(4, 9, 2)).toBe(0);
    expect(pagesLeft(2, 4, 1)).toBe(1);
  });
});

describe("place in the whole book", () => {
  it("book_fraction_round_trip", () => {
    const w = [100, 0, 300];
    expect(bookFraction(w, 2, 0.5)).toBeCloseTo(0.625);
    expect(bookAt(w, 0.625)).toEqual({ chapter: 2, pos: 0.5 });
    expect(bookAt(w, 1)).toEqual({ chapter: 2, pos: 1 });
    expect(bookAt(w, 0)).toEqual({ chapter: 0, pos: 0 });
  });

  it("book_without_words", () => {
    expect(bookFraction([0], 0, 0)).toBe(0);
    expect(bookAt([0, 0], 0.5)).toEqual({ chapter: 0, pos: 0 });
  });
});
