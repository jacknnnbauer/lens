// 翻页的换算：版面多宽、一个词在第几页、全书读到百分之几。只算数，不碰页面。

export interface PageBox {
  /** 一屏几页 */
  per: 1 | 2;
  /** 书页（一屏）的宽 */
  width: number;
  /** 一页的宽 */
  column: number;
  gap: number;
  /** 翻一次移动多少 */
  step: number;
}

/** 测量有亚像素误差，差这么多以内算同一处 */
const SLACK = 1;

const clamp = (min: number, v: number, max: number) => Math.min(max, Math.max(min, v));

export interface PagePrefs {
  /** 一屏几页：auto = 放得下就两页 */
  pages?: "auto" | "one" | "two";
  /** 页宽，相对平常的倍数 */
  measure?: number;
}

/** 一页至少这么多个字宽，两页都放得下才分两页 */
const MIN_COLUMN = 18;

export function pageBox(stageWidth: number, fontPx: number, { pages = "auto", measure = 1 }: PagePrefs = {}): PageBox {
  const side = clamp(36, stageWidth * 0.06, 84);
  const room = Math.max(stageWidth - 2 * side, fontPx * 4);
  const gap2 = Math.round(3.6 * fontPx);
  const two = pages === "two" ? room >= 2 * MIN_COLUMN * fontPx + gap2 : pages === "auto" && room >= 50 * fontPx;
  if (two) {
    const gap = gap2;
    const column = Math.floor((Math.min(room, 72 * fontPx * measure + gap) - gap) / 2);
    return { per: 2, width: 2 * column + gap, column, gap, step: 2 * (column + gap) };
  }
  const column = Math.floor(Math.min(room, 38 * fontPx * measure));
  const gap = 40;
  return { per: 1, width: column, column, gap, step: column + gap };
}

/** 正文里的横坐标落在第几栏 */
export const columnAt = (x: number, box: PageBox) => Math.max(0, Math.floor((x + SLACK) / (box.column + box.gap)));

export const spreadAt = (x: number, box: PageBox) => Math.max(0, Math.floor((x + SLACK) / box.step));

/** 最后一段内容的右边在 lastRight 时，一共几屏（至少一屏） */
export const spreadCount = (lastRight: number, box: PageBox) => Math.max(1, Math.ceil((lastRight - SLACK) / box.step));

/** 这一屏之后本章还剩几页 */
export const pagesLeft = (spread: number, columns: number, per: number) => Math.max(0, columns - (spread + 1) * per);

/** 第 chapter 章读到 pos 时，全书读到多少（按词数，0–1） */
export function bookFraction(words: number[], chapter: number, pos: number): number {
  const total = words.reduce((a, n) => a + n, 0);
  if (!total) return 0;
  const before = words.slice(0, chapter).reduce((a, n) => a + n, 0);
  return Math.min(1, (before + (words[chapter] ?? 0) * pos) / total);
}

/** 全书的 fraction 处是哪一章的哪里 */
export function bookAt(words: number[], fraction: number): { chapter: number; pos: number } {
  let rest = fraction * words.reduce((a, n) => a + n, 0);
  let last = 0;
  for (let i = 0; i < words.length; i++) {
    if (!words[i]) continue;
    last = i;
    if (rest < words[i]) return { chapter: i, pos: rest / words[i] };
    rest -= words[i];
  }
  return words[last] ? { chapter: last, pos: 1 } : { chapter: 0, pos: 0 };
}
