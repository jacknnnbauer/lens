import { describe, expect, it } from "vitest";
import { fitTitle } from "./coverTitle";

/** 每个字符宽半个字号 */
const measure = (s: string, size: number) => s.length * size * 0.5;

describe("fitTitle", () => {
  it("shrinks until every word and line fits, without breaking a word", () => {
    const r = fitTitle("Middlemarch", 60, 60, 20, 6, measure);
    expect(r.lines).toEqual(["Middlemarch"]);
    expect(measure("Middlemarch", r.size)).toBeLessThanOrEqual(60);
    expect(fitTitle("Emma", 60, 60, 20, 6, measure)).toEqual({ size: 20, lines: ["Emma"] });
  });

  it("cuts what can't fit at the smallest size", () => {
    const r = fitTitle("An Inquiry into the Nature and Causes of the Wealth of Nations", 40, 16, 20, 6, measure);
    expect(r.size).toBe(6);
    expect(r.lines).toHaveLength(2);
    expect(r.lines[1]).toMatch(/…$/);
  });
});
