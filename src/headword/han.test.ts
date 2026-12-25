import { describe, expect, it } from "vitest";
import { isHan, partShift, strokeTimes, tonePlan } from "./han";

const line = (...tones: number[]) => tones.map((tone) => ({ text: "x", tone }));

describe("chinese headword", () => {
  it("moves_only_plain_chinese_words_of_a_sensible_length", () => {
    expect(["镜", "山明水秀", "一二三四五六七八"].every(isHan)).toBe(true);
    expect(["", "lens", "词a", "你好，世界", "一二三四五六七八九"].some(isHan)).toBe(false);
  });

  it("plays_the_tones_one_after_another", () => {
    const plan = tonePlan(line(1, 2, 3, 4), null);
    expect(plan.map((t) => t.delay)).toEqual([0, 380, 760, 1140]);
    const ends = plan.map((t) => [t.frames[0].y, t.frames[t.frames.length - 1].y]);
    expect(ends[0][0]).toBe(ends[0][1]);
    expect(ends[1][1]).toBeLessThan(ends[1][0]);
    expect(ends[3][1]).toBeGreaterThan(ends[3][0]);
    expect(Math.max(...plan[2].frames.map((f) => f.y))).toBe(plan[2].frames[1].y);
  });

  it("follows_the_length_of_the_recording_and_ignores_sentences", () => {
    expect(tonePlan(line(1, 4), 1)[1].delay).toBe(500);
    expect(tonePlan(line(1, 4), 6)).toEqual([]);
    expect(tonePlan([], null)).toEqual([]);
  });

  it("opens_a_character_along_the_way_it_is_built", () => {
    expect(partShift("h", 0, 2)).toBe("translate(-55px, 0)");
    expect(partShift("h", 1, 3)).toBe("translate(0px, 0)");
    // 字形的 y 朝上：上面那块往上让
    expect(partShift("v", 0, 2)).toBe("translate(0, 35px)");
    expect(partShift("o", 1, 2)).toMatch(/scale\(0/);
  });

  it("writes_strokes_in_order_and_keeps_long_characters_short", () => {
    const m: Array<[number, number]> = [[0, 0], [300, 0]];
    const few = strokeTimes([m, [[0, 0], [30, 40]]]);
    expect(few[1].length).toBe(50);
    expect(few[1].delay).toBeGreaterThan(few[0].ms);
    expect(few[0].ms).toBeGreaterThan(few[1].ms);
    const many = strokeTimes(Array.from({ length: 30 }, () => m));
    expect(many[29].delay + many[29].ms).toBeLessThan(4100);
  });
});
