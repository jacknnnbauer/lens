import { describe, expect, it } from "vitest";
import { placeCard, type Box } from "./placeCard";

const area: Box = { left: 0, top: 0, right: 1170, bottom: 850 };
const want = { width: 420, maxHeight: 640, height: 400 };
const word = (left: number, top: number): Box => ({ left, top, right: left + 60, bottom: top + 24 });

function rect(w: Box, size = want) {
  const p = placeCard(w, area, size);
  const height = Math.min(size.height, p.maxHeight);
  return { ...p, right: p.left + size.width, bottom: p.top + height };
}
const apart = (a: Box, b: Box) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;

describe("card placement", () => {
  it("below_the_word_when_there_is_room", () => {
    const w = word(500, 100);
    const c = rect(w);
    expect(c.side).toBe("below");
    expect(c.top).toBe(w.bottom + 10);
    expect(c.maxHeight).toBe(640);
    expect(apart(c, w)).toBe(true);
  });

  it("above_the_word_near_the_bottom", () => {
    const w = word(500, 780);
    const c = rect(w);
    expect(c.side).toBe("above");
    expect(c.bottom).toBe(w.top - 10);
    expect(apart(c, w)).toBe(true);
  });

  it("squeezes_into_the_larger_side", () => {
    const w = word(500, 400);
    const c = rect(w, { ...want, height: 600 });
    expect(c.side).toBe("below"); // 下面 850-424，比上面的 400 大
    expect(c.maxHeight).toBe(850 - 8 - (w.bottom + 10));
    expect(c.bottom).toBeLessThanOrEqual(850 - 8);
    expect(apart(c, w)).toBe(true);
  });

  it("stays_inside_left_and_right", () => {
    const l = rect(word(2, 100));
    expect(l.left).toBe(8);
    expect(apart(l, word(2, 100))).toBe(true);
    const r = rect(word(1100, 100));
    expect(r.left).toBe(1170 - 420 - 8);
    expect(apart(r, word(1100, 100))).toBe(true);
  });
});
