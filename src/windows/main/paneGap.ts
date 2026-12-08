import { useEffect, useState } from "react";

// 「分栏」主题：三栏分成三块卡片，栏与栏之间、窗口四边都留一道缝。
// 做法：栏与栏之间真的留出空隙（网格列间距 + 四周留边），再在内容上面盖一层和窗口底色一样、略压暗的「桌面」，
// 按卡片形状挖空：滚到缝里的内容被桌面挡住，卡片四角是圆的。桌面不接收点击。
// 形状按实际量到的栏位置算，窄窗口自动收起侧栏时跟着变。

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 卡片圆角：细缝 8、宽缝 12 */
export function cardRadius(gap: number): number {
  return gap >= 12 ? 12 : 8;
}

const n = (v: number) => Math.round(v * 100) / 100;

export function roundedRectPath({ x, y, w, h }: Rect, radius: number): string {
  const r = n(Math.max(0, Math.min(radius, w / 2, h / 2)));
  const [x0, y0, x1, y1] = [n(x), n(y), n(x + w), n(y + h)];
  return (
    `M${n(x0 + r)} ${y0}H${n(x1 - r)}A${r} ${r} 0 0 1 ${x1} ${n(y0 + r)}` +
    `V${n(y1 - r)}A${r} ${r} 0 0 1 ${n(x1 - r)} ${y1}` +
    `H${n(x0 + r)}A${r} ${r} 0 0 1 ${x0} ${n(y1 - r)}` +
    `V${n(y0 + r)}A${r} ${r} 0 0 1 ${n(x0 + r)} ${y0}Z`
  );
}

const plain = ({ x, y, w, h }: Rect) => `M${n(x)} ${n(y)}H${n(x + w)}V${n(y + h)}H${n(x)}Z`;

/** 压暗底色要画的形状：整窗挖掉卡片（圆角）和 keep（经典标题栏那条、滚动条那条，直角），按 evenodd 填 */
export function deskPath(width: number, height: number, cards: Rect[], keep: Rect[], radius: number): string {
  return plain({ x: 0, y: 0, w: width, h: height }) + cards.map((c) => roundedRectPath(c, radius)).join("") + keep.map(plain).join("");
}

export function svgMaskUrl(width: number, height: number, d: string): string {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${n(width)}' height='${n(height)}'><path fill='#000' fill-rule='evenodd' d='${d}'/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

/** 当前实际生效的内置主题 id（<html data-theme>；跟随系统、自定义主题都已换算好） */
export function useAppliedTheme(): string {
  const root = document.documentElement;
  const [theme, setTheme] = useState(root.dataset.theme ?? "");
  useEffect(() => {
    const mo = new MutationObserver(() => setTheme(root.dataset.theme ?? ""));
    mo.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    setTheme(root.dataset.theme ?? "");
    return () => mo.disconnect();
  }, [root]);
  return theme;
}
