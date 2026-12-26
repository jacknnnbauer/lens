import { describe, expect, it } from "vitest";
import { MAX_CHARS, translatable, translatableMiss } from "./detect";

describe("translatable", () => {
  it("accepts a foreign sentence", () => {
    expect(translatable("The committee postponed the vote until next week.")).toBe(true);
    expect(translatable("Il pleut depuis ce matin sur Paris.")).toBe(true);
  });

  it("skips single words, short phrases and Chinese", () => {
    expect(translatable("ubiquitous")).toBe(false);
    expect(translatable("take off")).toBe(false);
    expect(translatable("这句话本来就是中文，不需要翻译。")).toBe(false);
    expect(translatable("  ")).toBe(false);
  });

  it("skips text too long to send in one go", () => {
    const long = "word ".repeat(MAX_CHARS / 4);
    expect(translatable(long)).toBe(false);
  });
});

describe("translatableMiss", () => {
  it("accepts short sentences, phrases and words the dictionaries don't have", () => {
    for (const q of ["the cat is happy", "take it", "Is it?", "doomscrolling", "l’été", "well-knownness."]) expect(translatableMiss(q)).toBe(true);
    expect(translatable("the cat is happy")).toBe(false);
  });

  it("skips Chinese, text without letters and text too long", () => {
    for (const q of ["精品店", "the cat 很开心", "  ", "123 456", "?!"]) expect(translatableMiss(q)).toBe(false);
    expect(translatableMiss("word ".repeat(MAX_CHARS / 4))).toBe(false);
  });

  it("never sends out a lone URL, address, number or key", () => {
    for (const q of ["https://example.com/a", "me@example.com", "sk-a1b2c3d4", "v0.66.0", "C:\\Users"]) expect(translatableMiss(q)).toBe(false);
  });
});
