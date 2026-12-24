// 小封面上的书名：从大往小试，直到放得下，而且不从词中间断开。

import { wrapText } from "./layout";

export const TITLE_LINE = 1.12;

export function fitTitle(title: string, w: number, h: number, start: number, min: number, measure: (s: string, size: number) => number): { size: number; lines: string[] } {
  // 中文可以在任何字后面换行，不算一个长词
  const words = title.split(/[\s㐀-鿿]+/);
  for (let size = start; size > min; size = Math.max(min, size * 0.94)) {
    if (words.some((x) => measure(x, size) > w)) continue;
    const lines = wrapText(title, w, (s) => measure(s, size), 99);
    if (lines.length * size * TITLE_LINE <= h) return { size, lines };
  }
  return { size: min, lines: wrapText(title, w, (s) => measure(s, min), Math.max(1, Math.floor(h / (min * TITLE_LINE)))) };
}
