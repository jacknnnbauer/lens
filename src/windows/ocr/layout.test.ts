import { describe, expect, it } from "vitest";
import { paragraphOf, wordAt, type OcrLine } from "./layout";

const w = (text: string, x: number, y = 10) => ({ text, x, y, w: 40, h: 14 });
const lines: OcrLine[] = [{ words: [w("“Alice", 0), w("was", 50), w("tired,", 100)] }, { words: [w("very", 0, 40), w("tired.", 50, 40)] }];

describe("paragraphOf", () => {
  it("joins lines with newlines and maps each word to its clean UTF-16 span", () => {
    const p = paragraphOf(lines);
    expect(p.text).toBe("“Alice was tired,\nvery tired.");
    const alice = p.spans[0][0]!;
    expect(p.text.slice(alice.start, alice.end)).toBe("Alice");
    expect(alice.word).toBe("Alice");
    const tired = p.spans[1][1]!;
    expect(p.text.slice(tired.start, tired.end)).toBe("tired");
  });

  it("skips words that are only punctuation", () => {
    const p = paragraphOf([{ words: [w("—", 0), w("Yes", 50)] }]);
    expect(p.spans[0][0]).toBeNull();
    expect(p.spans[0][1]?.word).toBe("Yes");
  });
});

describe("wordAt", () => {
  it("finds the word box under a point, with a little slack", () => {
    expect(wordAt(lines, 60, 15)).toEqual([0, 1]);
    expect(wordAt(lines, 42, 15)).toEqual([0, 0]);
    expect(wordAt(lines, 300, 15)).toBeNull();
  });
});
