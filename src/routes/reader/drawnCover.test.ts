import { describe, expect, it } from "vitest";
import { drawnCover } from "./drawnCover";

describe("drawnCover", () => {
  it("always gives the same book the same cover", () => {
    expect(drawnCover("Moby-Dick")).toEqual(drawnCover("Moby-Dick"));
  });

  it("spreads books over colours and shapes", () => {
    const all = ["Moby-Dick", "Walden", "Jane Eyre", "Emma", "Dracula", "Ulysses", "Middlemarch", "Persuasion"].map(drawnCover);
    expect(new Set(all.map((c) => c.palette)).size).toBeGreaterThanOrEqual(3);
    expect(new Set(all.map((c) => c.motif)).size).toBeGreaterThanOrEqual(3);
  });

  it("stays in range for any title", () => {
    for (const t of ["", "红楼梦", "🐋", "x".repeat(500)]) {
      const c = drawnCover(t);
      for (const n of [c.palette, c.motif]) expect(Number.isInteger(n) && n >= 0 && n <= 5).toBe(true);
    }
  });
});
