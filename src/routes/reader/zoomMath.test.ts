import { describe, expect, it } from "vitest";
import { clampPan, fitScale, zoomAt } from "./zoomMath";

const view = { w: 1000, h: 800 };

describe("图片放大的换算", () => {
  it("整图放得下；小图最多放到两倍", () => {
    expect(fitScale({ w: 2000, h: 800 }, view)).toBeCloseTo(0.5);
    expect(fitScale({ w: 400, h: 1600 }, view)).toBeCloseTo(0.5);
    expect(fitScale({ w: 100, h: 100 }, view)).toBe(2);
  });

  it("以指针为中心：指着的那一点不动", () => {
    const img = { w: 1000, h: 800 };
    const from = { k: 1, x: 0, y: 0 };
    const to = zoomAt(from, 2, { x: 300, y: -100 }, img, view, 1);
    // 指针下的图上坐标：放大前后一样
    expect((300 - to.x) / to.k).toBeCloseTo(300);
    expect((-100 - to.y) / to.k).toBeCloseTo(-100);
  });

  it("不会小于整图、不会大于整图的 8 倍；缩回整图时居中", () => {
    const img = { w: 1000, h: 800 };
    expect(zoomAt({ k: 4, x: 900, y: 0 }, 0.01, { x: 0, y: 0 }, img, view, 1)).toEqual({ k: 1, x: 0, y: 0 });
    expect(zoomAt({ k: 4, x: 0, y: 0 }, 100, { x: 0, y: 0 }, img, view, 1).k).toBe(8);
  });

  it("拖动不会把图拖出窗口", () => {
    expect(clampPan({ k: 2, x: 9999, y: -9999 }, { w: 1000, h: 300 }, view)).toEqual({ k: 2, x: 500, y: 0 });
  });
});
