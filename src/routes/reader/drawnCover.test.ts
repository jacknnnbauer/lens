import { describe, expect, it } from "vitest";
import { COVER_PALETTES, drawnCover } from "./drawnCover";

const TITLES = ["Moby-Dick", "Walden", "Jane Eyre", "Emma", "Dracula", "Ulysses", "Middlemarch", "Persuasion", "Frankenstein", "红楼梦", "边城", "Sapiens"];

describe("drawnCover", () => {
  it("always gives the same book the same cover", () => {
    expect(drawnCover("Moby-Dick", { words: true })).toEqual(drawnCover("Moby-Dick", { words: true }));
  });

  it("spreads books over colours and layouts", () => {
    const all = TITLES.map((t) => drawnCover(t, { words: true }));
    expect(new Set(all.map((c) => c.palette)).size).toBeGreaterThanOrEqual(6);
    expect(new Set(all.map((c) => c.layout))).toEqual(new Set(["band", "slip", "type", "words"]));
  });

  it("uses the book's own picture when there is one", () => {
    for (const t of TITLES) expect(drawnCover(t, { art: true }).layout).toBe("picture");
  });

  it("never draws the word pattern without words", () => {
    for (const t of TITLES) expect(drawnCover(t).layout).not.toBe("words");
  });

  it("swaps the vertical label for a band when the cover is tiny", () => {
    const slip = TITLES.find((t) => drawnCover(t, { words: true }).layout === "slip");
    expect(slip).toBeDefined();
    expect(drawnCover(slip!, { words: true, small: true }).layout).toBe("band");
  });

  it("stays in range for any title", () => {
    for (const t of ["", "红楼梦", "🐋", "x".repeat(500)]) {
      const c = drawnCover(t);
      expect(Number.isInteger(c.palette) && c.palette >= 0 && c.palette < COVER_PALETTES).toBe(true);
    }
  });
});
