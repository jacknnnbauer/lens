import { describe, expect, it } from "vitest";
import { burstCounter, fanAngles, pickShow } from "./cardShow";

describe("burstCounter", () => {
  it("fires on the 5th hit within 3 seconds", () => {
    const c = burstCounter(5, 3000);
    expect([0, 400, 800, 1200].map((t) => c.hit(t))).toEqual([false, false, false, false]);
    expect(c.hit(1600)).toBe(true);
  });

  it("starts over after firing", () => {
    const c = burstCounter(5, 3000);
    for (const t of [0, 100, 200, 300]) c.hit(t);
    expect(c.hit(400)).toBe(true);
    expect(c.hit(500)).toBe(false);
  });

  it("drops hits older than the window", () => {
    const c = burstCounter(5, 3000);
    for (const t of [0, 1000, 2000, 3500]) c.hit(t);
    // 0 已过期：窗口里只有 1000、2000、3500、3600 四次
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
      expect(pickShow("wave", () => r)).not.toBe("wave");
      expect(pickShow("fan", () => r)).not.toBe("fan");
    }
  });

  it("can pick every kind", () => {
    const seen = new Set([0, 0.4, 0.8].map((r) => pickShow(null, () => r)));
    expect([...seen].sort()).toEqual(["fan", "flip", "wave"]);
  });
});

describe("fanAngles", () => {
  it("spreads cards symmetrically around zero", () => {
    expect(fanAngles(1)).toEqual([0]);
    const a = fanAngles(5);
    expect(a).toHaveLength(5);
    expect(a[2]).toBe(0);
    expect(a[0]).toBe(-a[4]);
  });

  it("keeps the whole fan within 70 degrees", () => {
    const a = fanAngles(12);
    expect(a[a.length - 1] - a[0]).toBeLessThanOrEqual(70);
  });
});
