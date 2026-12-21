import { describe, expect, it } from "vitest";
import { burstCounter, fanAngles, flipAxis, pickShow, stagger, interrupts, turnFrames } from "./cardShow";
import { cropArt, logoArt, logoLayout, type Box } from "./logoArt";

describe("burstCounter", () => {
  it("fires on the 5th hit within 3 seconds and starts over", () => {
    const c = burstCounter(5, 3000);
    expect([0, 400, 800, 1200, 1600, 1700].map((t) => c.hit(t))).toEqual([false, false, false, false, true, false]);
  });

  it("drops hits older than the window", () => {
    const c = burstCounter(5, 3000);
    for (const t of [0, 1000, 2000, 3500]) c.hit(t);
    expect(c.hit(3600)).toBe(false);
    expect(c.hit(3700)).toBe(true);
  });

  it("reset clears the count", () => {
    const c = burstCounter(5, 3000);
    for (const t of [0, 100, 200, 300]) c.hit(t);
    c.reset();
    expect(c.hit(400)).toBe(false);
  });
});

describe("pickShow", () => {
  it("never repeats the previous show", () => {
    for (const r of [0, 0.3, 0.6, 0.99]) {
      expect(pickShow("lens", () => r)).not.toBe("lens");
      expect(pickShow("fan", () => r)).not.toBe("fan");
    }
  });

  it("can pick every kind", () => {
    expect([0, 0.4, 0.8].map((r) => pickShow(null, () => r)).sort()).toEqual(["fan", "flip", "lens"]);
  });
});

describe("fanAngles", () => {
  it("is symmetric and never wider than 64 degrees", () => {
    expect(fanAngles(1)).toEqual([0]);
    const a = fanAngles(5);
    expect(a[2]).toBe(0);
    expect(a[0]).toBe(-a[4]);
    const many = fanAngles(20);
    expect(many[19] - many[0]).toBeLessThanOrEqual(64.5);
  });
});

describe("card wall", () => {
  it("tall_cards_turn_sideways_and_wide_cards_turn_over", () => {
    expect(flipAxis(360, 900)).toBe("Y");
    expect(flipAxis(720, 180)).toBe("X");
  });

  it("many_cards_do_not_stretch_the_show", () => {
    expect(stagger(4, 95, 700)).toBe(95);
    expect(stagger(20, 95, 700) * 19).toBeLessThanOrEqual(700);
  });
});

describe("logoLayout", () => {
  const inside = (l: ReturnType<typeof logoLayout>, w: number, h: number) => {
    // 镜圈（连外沿）整个落在画面里
    expect(l.cy - l.r * 1.1).toBeGreaterThanOrEqual(0);
    expect(l.cy + l.r * 1.1).toBeLessThanOrEqual(h);
    expect(l.cx - l.r * 1.1).toBeGreaterThanOrEqual(0);
    expect(l.cx + l.r * 1.1).toBeLessThanOrEqual(w);
  };

  it("single_column_puts_the_word_inside_one_card", () => {
    const cards: Box[] = [
      { x: 0, y: 0, w: 720, h: 138 },
      { x: 0, y: 150, w: 720, h: 138 },
      { x: 0, y: 300, w: 720, h: 104 },
      { x: 0, y: 416, w: 720, h: 138 },
    ];
    const l = logoLayout(cards, 720, 554, "serendipity");
    inside(l, 720, 554);
    const c = cards.find((b) => l.cy - l.font / 2 >= b.y && l.cy + l.font / 2 <= b.y + b.h);
    expect(c).toBeDefined();
  });

  it("wall_puts_the_word_inside_the_middle_column", () => {
    const cards: Box[] = [0, 1, 2, 3, 4].map((i) => ({ x: i * 388, y: 0, w: 371, h: 1000 }));
    const l = logoLayout(cards, 1923, 1000, "truck");
    inside(l, 1923, 1000);
    expect(l.cx).toBeCloseTo(776 + 185.5);
    // 五个拉丁字母大约半个字宽一个，不能超出这一列
    expect(l.font * 5 * 0.5).toBeLessThan(371);
  });

  it("long_phrases_and_chinese_still_fit", () => {
    const cards: Box[] = [0, 1, 2].map((i) => ({ x: i * 380, y: 0, w: 366, h: 800 }));
    const latin = logoLayout(cards, 1126, 800, "keep one's nose to the grindstone");
    expect(latin.font * 33 * 0.5).toBeLessThan(366);
    const han = logoLayout(cards, 1126, 800, "机缘巧合之下");
    expect(han.font * 6).toBeLessThan(366);
  });

  it("works_when_only_a_sliver_is_visible", () => {
    const l = logoLayout([{ x: 0, y: 0, w: 300, h: 30 }], 300, 30, "a");
    expect(l.r).toBeGreaterThan(0);
    expect(l.font).toBeGreaterThan(0);
  });
});

describe("logoArt", () => {
  it("marks_the_parts_that_move", () => {
    const svg = logoArt([{ x: 0, y: 0, w: 700, h: 400 }], 700, 400, "word");
    const count = (part: string) => svg.split(`data-part="${part}"`).length - 1;
    expect([count("glass"), count("line"), count("word"), count("glint")]).toEqual([1, 4, 1, 1]);
  });

  it("escapes_the_word", () => {
    const svg = logoArt([{ x: 0, y: 0, w: 700, h: 400 }], 700, 400, `<b>&"`);
    expect(svg).toContain("&lt;b&gt;&amp;&quot;");
    expect(svg).not.toContain("<b>");
  });
});

describe("interrupts", () => {
  const key = (k: string) => ({ type: "keydown", key: k });
  it("the_rest_of_the_burst_does_not_end_the_show_it_started", () => {
    expect(interrupts(key("Enter"), 130, false)).toBe(false);
    expect(interrupts({ type: "pointerdown" }, 130, false)).toBe(false);
  });
  it("later_presses_and_other_input_end_it", () => {
    expect(interrupts(key("Enter"), 900, false)).toBe(true);
    expect(interrupts({ type: "pointerdown" }, 900, false)).toBe(true);
    expect(interrupts(key("Escape"), 130, false)).toBe(true);
    expect(interrupts(key("a"), 130, false)).toBe(true);
    expect(interrupts({ type: "wheel" }, 130, false)).toBe(true);
  });
  it("a_resize_event_only_counts_when_the_size_changed", () => {
    expect(interrupts({ type: "resize" }, 900, false)).toBe(false);
    expect(interrupts({ type: "resize" }, 130, true)).toBe(true);
  });
});

describe("turnFrames", () => {
  it("each_half_turn_is_one_stretch_so_it_never_pauses_on_edge", () => {
    const { rotate } = turnFrames("Y", 0.2);
    expect(rotate.map((k) => [k.rotate, k.offset])).toEqual([
      ["y 0deg", 0],
      ["y 180deg", 0.2],
      ["y 180deg", 0.8],
      ["y 360deg", 1],
    ]);
    expect(turnFrames("X", 0.2).rotate[1].rotate).toBe("x -180deg");
  });
});

describe("cropArt", () => {
  const boxes: Box[] = [
    { x: 0, y: 0, w: 300, h: 800 },
    { x: 320, y: 0, w: 300, h: 800 },
    { x: 640, y: 0, w: 300, h: 800 },
    { x: 960, y: 0, w: 300, h: 800 },
    { x: 1280, y: 0, w: 300, h: 800 },
  ];
  const { cx, cy, r } = logoLayout(boxes, 1580, 800, "word");
  const art = logoArt(boxes, 1580, 800, "word");
  it("draws_only_the_card_s_own_part", () => {
    expect(cropArt(art, boxes[1], cx, cy, r)).toContain('width="300" height="800" viewBox="320 0 300 800"');
  });
  it("cards_the_glass_never_reaches_carry_no_moving_parts", () => {
    const moving = boxes.map((b) => cropArt(art, b, cx, cy, r).includes("data-part"));
    expect(moving[boxes.findIndex((b) => cx >= b.x && cx <= b.x + b.w)]).toBe(true);
    expect(moving[0]).toBe(false);
  });
});
