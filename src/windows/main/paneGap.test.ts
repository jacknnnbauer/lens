import { describe, expect, it } from "vitest";
import { cardRadius, deskPath, roundedRectPath } from "./paneGap";

describe("三栏缝隙的遮罩形状", () => {
  it("圆角矩形路径从上边起笔、四个角都是圆弧", () => {
    const d = roundedRectPath({ x: 10, y: 20, w: 100, h: 50 }, 8);
    expect(d.startsWith("M18 20H102")).toBe(true);
    expect(d.match(/A8 8/g)).toHaveLength(4);
    expect(d.endsWith("Z")).toBe(true);
  });

  it("圆角不超过卡片短边的一半", () => {
    const d = roundedRectPath({ x: 0, y: 0, w: 10, h: 100 }, 12);
    expect(d).toContain("A5 5");
  });

  it("桌面是整窗挖掉卡片和保留的直角区域", () => {
    const cards = [
      { x: 6, y: 6, w: 200, h: 588 },
      { x: 212, y: 6, w: 572, h: 588 },
    ];
    const d = deskPath(800, 600, cards, [{ x: 0, y: 0, w: 800, h: 32 }, { x: 790, y: 0, w: 10, h: 600 }], 8);
    expect(d.startsWith("M0 0H800V600H0Z")).toBe(true);
    expect(d.match(/M/g)).toHaveLength(5); // 整窗 + 两张卡片 + 经典标题栏 + 滚动条
    expect(d.match(/A8 8/g)).toHaveLength(8);
  });

  it("细缝圆角 8、宽缝圆角 12", () => {
    expect(cardRadius(6)).toBe(8);
    expect(cardRadius(12)).toBe(12);
  });
});
