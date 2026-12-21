import { describe, expect, it } from "vitest";
import { burstCounter, fanAngles, flipAxis, pickShow, stagger, interrupts, scrollNeeded, turnFrames } from "./cardShow";
import { cropArt, glassArt, logoArt, logoLayout } from "./logoArt";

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
  it("the_glass_sits_in_the_middle_with_its_handle_inside_the_picture", () => {
    for (const [w, h] of [[720, 554], [1923, 1000], [1126, 800], [300, 30]]) {
      const l = logoLayout(w, h, "truck");
      expect([l.cx, l.cy]).toEqual([w / 2, h / 2]);
      expect(l.r).toBeGreaterThan(0);
      if (h < 100) continue;
      expect(l.cx + l.r * 1.46).toBeLessThanOrEqual(w);
      expect(l.cy + l.r * 1.46).toBeLessThanOrEqual(h);
    }
  });

  it("long_phrases_and_chinese_fit_the_glass", () => {
    const latin = logoLayout(1126, 800, "keep one's nose to the grindstone");
    expect(latin.font * 33 * 0.5).toBeLessThan(latin.r * 1.88);
    const han = logoLayout(1126, 800, "机缘巧合之下");
    expect(han.font * 6).toBeLessThan(han.r * 1.88);
  });
});

describe("glassArt", () => {
  it("marks_the_parts_that_move", () => {
    const svg = glassArt(200, 80, "word");
    const count = (part: string) => svg.split(`data-part="${part}"`).length - 1;
    expect([count("line"), count("word"), count("glint")]).toEqual([4, 1, 1]);
  });

  it("escapes_the_word", () => {
    const svg = glassArt(200, 80, `<b>&"`);
    expect(svg).toContain("&lt;b&gt;&amp;&quot;");
    expect(svg).not.toContain("<b>");
  });
});

describe("cropArt", () => {
  it("draws_only_the_card_s_own_part", () => {
    expect(cropArt(logoArt(1580, 800), { x: 320, y: 0, w: 300, h: 800 })).toContain('width="300" height="800" viewBox="320 0 300 800"');
  });
});

describe("scrollNeeded", () => {
  it("brings_cards_that_start_low_up_to_the_top", () => {
    expect(scrollNeeded(640, 40)).toBe(586);
  });
  it("stays_put_when_the_cards_already_fill_the_view", () => {
    expect(scrollNeeded(70, 40)).toBe(0);
    expect(scrollNeeded(-900, 40)).toBe(0);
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
