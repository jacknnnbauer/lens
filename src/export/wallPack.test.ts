import { describe, expect, it } from "vitest";
import { holes, place, settle, type Placed } from "./wallPack";

const GAP = 18;

function overlaps(cards: Placed[]): boolean {
  return cards.some((a, i) => cards.some((b, j) => j > i && a.x < b.x + b.span && b.x < a.x + a.span && a.y < b.y + b.h && b.y < a.y + a.h));
}

describe("place", () => {
  it("fills the lowest spot first, left to right", () => {
    const r = place([1, 1, 1, 1], [100, 200, 150, 80], 3, GAP);
    expect(r?.cards.map((p) => [p.x, p.y])).toEqual([[0, 0], [1, 0], [2, 0], [0, 118]]);
    expect(r?.top).toBe(200);
  });

  it("puts a wide card on top of the taller neighbour", () => {
    const r = place([1, 1, 2], [100, 160, 50], 2, GAP);
    expect(r?.cards[2]).toEqual({ x: 0, y: 178, span: 2, h: 50 });
  });

  it("refuses a card wider than the wall", () => {
    expect(place([3], [100], 2, GAP)).toBeNull();
  });
});

describe("settle", () => {
  it("stretches cards down to the next one and to the floor", () => {
    const r = place([1, 1, 2], [100, 160, 50], 2, GAP);
    const s = settle(r!.cards, 2, GAP, 300);
    expect(s[0].h).toBe(160);
    expect(s[2].h).toBe(300 - 178);
    expect(holes(s, 2, GAP, 300)).toBe(0);
  });

  it("widens a card into the empty column beside it", () => {
    // 第二张右边空着一栏：两栏宽的第三张落在它们下面
    const r = place([2, 1, 2, 2], [170, 90, 230, 400], 4, GAP);
    const s = settle(r!.cards, 4, GAP, r!.top);
    expect(s[1].span).toBe(2);
    expect(holes(s, 4, GAP, r!.top)).toBe(0);
    expect(overlaps(s)).toBe(false);
  });

  it("never overlaps, whatever the mix", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let t = 0; t < 200; t++) {
      const cols = 3 + Math.floor(rnd() * 4);
      const n = 1 + Math.floor(rnd() * 10);
      const spans = Array.from({ length: n }, () => 1 + Math.floor(rnd() * 3));
      const r = place(spans, spans.map(() => 40 + Math.floor(rnd() * 500)), cols, GAP);
      if (!r) continue;
      const s = settle(r.cards, cols, GAP, r.top + 30);
      expect(overlaps(s)).toBe(false);
      expect(s.every((p) => p.x + p.span <= cols && p.y + p.h <= r.top + 30)).toBe(true);
    }
  });
});

describe("holes", () => {
  it("counts the gap nothing can fill", () => {
    // 第三栏上面是矮卡片，下面那张要等旁边更高的一起让开，中间空出一块
    const cards: Placed[] = [
      { x: 0, y: 0, span: 2, h: 100 },
      { x: 2, y: 0, span: 1, h: 160 },
      { x: 0, y: 118, span: 1, h: 300 },
      { x: 1, y: 178, span: 2, h: 240 },
    ];
    expect(holes(cards, 3, GAP, 418)).toBe(60);
    cards[2] = { x: 0, y: 118, span: 1, h: 300 };
    cards[3] = { x: 1, y: 118, span: 1, h: 300 };
    cards.push({ x: 2, y: 178, span: 1, h: 240 });
    expect(holes(cards, 3, GAP, 418)).toBe(0);
  });
});
