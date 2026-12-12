import { describe, expect, it } from "vitest";
import { ReadWords } from "./readWords";

describe("words read forward", () => {
  it("counts_forward_only", () => {
    const r = new ReadWords();
    expect(r.at("1:0", 0.2, 1000, "read")).toBe(0);
    expect(r.at("1:0", 0.3, 1000, "read")).toBeCloseTo(100);
    expect(r.at("1:0", 0.1, 1000, "read")).toBe(0);
    expect(r.at("1:0", 0.35, 1000, "read")).toBeCloseTo(50);
  });

  it("jump_moves_the_start_without_counting", () => {
    const r = new ReadWords();
    r.at("1:0", 0, 1000, "read");
    expect(r.at("1:0", 0.8, 1000, "jump")).toBe(0);
    expect(r.at("1:0", 0.9, 1000, "read")).toBeCloseTo(100);
  });

  it("finish_counts_nothing_for_a_chapter_it_never_saw", () => {
    const r = new ReadWords();
    r.at("1:0", 0.2, 1000, "read");
    expect(r.finish("2:0", 1000)).toBe(0);
    expect(r.at("2:0", 0.9, 1000, "read")).toBe(0);
  });

  it("finish_counts_the_rest_once", () => {
    const r = new ReadWords();
    r.at("1:0", 0.75, 1000, "read");
    expect(r.finish("1:0", 1000)).toBeCloseTo(250);
    expect(r.finish("1:0", 1000)).toBe(0);
  });
});
