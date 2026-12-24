import { describe, expect, it } from "vitest";
import { minutesLeft, PageClock } from "./pace";

describe("PageClock", () => {
  it("times a page from when it came up to when it was turned", () => {
    const c = new PageClock();
    c.open("1:0", [0, 0.1], 0);
    expect(c.turned("1:0", [0, 0.1], 2000, 60_000)).toEqual({ words: 200, seconds: 60 });
    c.open("1:0", [0.1, 0.2], 60_000);
    expect(c.turned("1:0", [0.1, 0.2], 2000, 90_000)).toEqual({ words: 200, seconds: 30 });
  });

  it("the same page being reported again keeps its start", () => {
    const c = new PageClock();
    c.open("1:0", [0, 0.1], 0);
    c.open("1:0", [0, 0.1], 5000);
    expect(c.turned("1:0", [0, 0.1], 2000, 60_000)?.seconds).toBe(60);
  });

  it("a page laid out anew, or left for another window, doesn't count", () => {
    const c = new PageClock();
    c.open("1:0", [0, 0.1], 0);
    expect(c.turned("1:0", [0, 0.2], 2000, 60_000)).toBeNull();
    c.open("1:0", [0.1, 0.2], 60_000);
    c.away();
    expect(c.turned("1:0", [0.1, 0.2], 2000, 90_000)).toBeNull();
    expect(c.turned("2:0", [0, 1], 10, 90_000)).toBeNull();
  });

  it("pages gone back to are not read a second time", () => {
    const c = new PageClock();
    c.open("1:0", [0, 0.1], 0);
    c.turned("1:0", [0, 0.1], 2000, 60_000);
    c.open("1:0", [0.1, 0.2], 60_000);
    c.open("1:0", [0, 0.1], 61_000); // 往回翻
    expect(c.turned("1:0", [0, 0.1], 2000, 90_000)).toBeNull();
    c.open("1:0", [0.1, 0.2], 90_000);
    expect(c.turned("1:0", [0.1, 0.2], 2000, 120_000)).toEqual({ words: 200, seconds: 30 });
  });
});

describe("minutesLeft", () => {
  it("needs a measured speed and something left", () => {
    expect(minutesLeft(2000, 0.5, 200)).toBe(5);
    expect(minutesLeft(2000, 0.99, 200)).toBe(1);
    expect(minutesLeft(2000, 0.5, null)).toBeNull();
    expect(minutesLeft(2000, 1, 200)).toBeNull();
  });
});
