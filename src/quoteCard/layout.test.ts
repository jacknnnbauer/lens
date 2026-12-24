import { describe, expect, it } from "vitest";
import { layoutQuote, PAD, W, wordAt, type CardWord } from "./layout";

// 假的量字：每个字符宽度 = 字号的一半
const measure = (s: string, font: string) => s.length * (Number(/(\d+)px/.exec(font)?.[1]) / 2);
const quote = "In my younger and more vulnerable years my father gave me some advice that I’ve been turning over in my mind ever since.";
const word = (text: string, lemma: string, brief: string | null): CardWord => ({ start: quote.indexOf(text), end: quote.indexOf(text) + text.length, lemma, brief });
const words = [word("vulnerable", "vulnerable", "易受伤的"), word("turning over", "turn over", "反复思考")];

describe("layoutQuote", () => {
  it("wraps the sentence without losing anything and marks the saved words", () => {
    const l = layoutQuote({ quote, note: null, source: "The Great Gatsby · I", words }, measure);
    expect(l.lines.map((x) => x.runs.map((r) => r.text).join("")).join(" ")).toBe(quote);
    const lit = l.lines.flatMap((x) => x.runs.filter((r) => r.word)).map((r) => r.text);
    expect(lit.join(" ").replace(/\s+/g, " ")).toBe("vulnerable turning over");
    expect(l.words.map((w) => [w.lemma, w.brief])).toEqual([["vulnerable", "易受伤的"], ["turn over", "反复思考"]]);
    for (const line of l.lines) expect(line.runs.reduce((w, r) => w + measure(r.text, l.font), 0)).toBeLessThanOrEqual(W - PAD * 2);
  });

  it("a saved word broken over two lines is coloured on both", () => {
    let broken = 0;
    for (let k = 1; k < 1.8; k += 0.05) {
      const l = layoutQuote({ quote, note: null, source: "", words }, (s, font) => measure(s, font) * k);
      const lit = l.lines.flatMap((x) => x.runs.filter((r) => r.word));
      expect(lit.map((r) => r.text.trim()).join(" ")).toBe("vulnerable turning over");
      if (lit.length === 3) broken++;
    }
    expect(broken).toBeGreaterThan(0);
  });

  it("a long passage gets smaller type, a very long one is cut", () => {
    const short = layoutQuote({ quote, note: null, source: "", words: [] }, measure);
    const long = layoutQuote({ quote: quote.repeat(5), note: null, source: "", words: [] }, measure);
    const huge = layoutQuote({ quote: `${quote} `.repeat(40), note: null, source: "", words: [] }, measure);
    expect(long.size).toBeLessThan(short.size);
    expect(huge.height).toBeLessThanOrEqual(2400);
    expect(huge.lines[huge.lines.length - 1].runs.slice(-1)[0].text.endsWith("…")).toBe(true);
  });

  it("nothing overlaps: note, words and source follow each other", () => {
    const l = layoutQuote({ quote, note: "想起爸爸说过的话", source: "The Great Gatsby · I", words }, measure);
    const last = l.lines[l.lines.length - 1].y;
    expect(l.note[0].y).toBeGreaterThan(last);
    expect(l.words[0].top).toBeGreaterThan(l.note[l.note.length - 1].y);
    expect(l.footY).toBeGreaterThan(l.words[1].bottom);
    expect(l.height).toBeGreaterThan(l.footY);
  });
});

it("wordAt finds the word line that was clicked", () => {
  const l = layoutQuote({ quote, note: null, source: "", words }, measure);
  const row = l.words[1];
  expect(wordAt(l, W / 2, (row.top + row.bottom) / 2)).toBe("turn over");
  expect(wordAt(l, W / 2, l.lines[0].y)).toBeNull();
});
