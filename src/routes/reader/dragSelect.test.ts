import { describe, expect, it } from "vitest";
import { wordNear, type Box } from "./dragSelect";

/** 两栏，每栏三行，每行三个词；词宽 30、隔 10，行高 20、隔 10 */
const words: Box[] = [100, 300].flatMap((x) => [50, 80, 110].flatMap((y) => [0, 1, 2].map((i) => ({ left: x + i * 40, right: x + i * 40 + 30, top: y, bottom: y + 20 }))));
const columns: [number, number][] = [
  [100, 210],
  [300, 410],
];
const near = (x: number, y: number) => wordNear(words, columns, x, y);

describe("wordNear", () => {
  it("past the end of a line, the line's last word", () => {
    expect(near(230, 90)).toEqual({ at: 5, after: true });
    expect(near(500, 60)).toEqual({ at: 11, after: true });
  });

  it("before a line begins, everything up to that line", () => {
    expect(near(80, 90)).toEqual({ at: 2, after: true });
    expect(near(290, 120)).toEqual({ at: 14, after: true });
  });

  it("above a column its first word, below it its last", () => {
    expect(near(80, 60)).toEqual({ at: 0, after: false });
    expect(near(320, 10)).toEqual({ at: 9, after: false });
    expect(near(150, 400)).toEqual({ at: 8, after: true });
    expect(near(350, 400)).toEqual({ at: 17, after: true });
  });

  it("an empty column counts as the end of the page", () => {
    expect(wordNear(words.slice(0, 9), columns, 350, 60)).toEqual({ at: 8, after: true });
    expect(wordNear([], columns, 350, 60)).toBeNull();
  });
});
