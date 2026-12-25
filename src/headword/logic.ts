// 词头花样里要算的东西：大小、放大、拆开的缝、重音的节拍、易混词差在哪几个字母。

import type { HeadwordPart } from "../ipc/lookup";

export const SIZE = 50;
const SIZE_MIN = 28;

/** 离鼠标多少像素以内的字母会放大 */
const LENS_RADIUS = 62;

/** 有拉丁字母、没有别的文字：能逐个字母动 */
export function isLatin(word: string): boolean {
  return /\p{Script=Latin}/u.test(word) && !/(?!\p{Script=Latin})\p{L}/u.test(word);
}

/** natural：按 SIZE 排一行有多宽；avail：能用多宽 */
export function fitSize(natural: number, avail: number): number {
  if (avail <= 0 || natural <= avail) return SIZE;
  return Math.max(SIZE_MIN, Math.floor((SIZE * avail) / natural));
}

/** 0（不动）到 1（最大） */
export function lensAt(distance: number): number {
  return Math.max(0, 1 - Math.abs(distance) / LENS_RADIUS);
}

/** 每一段从第几个字母开始 */
export function partStarts(parts: HeadwordPart[]): number[] {
  let n = 0;
  return parts.map((p) => {
    const from = n;
    n += [...p.text].length;
    return from;
  });
}

const GAP = 16;

/** 拆开时每道缝多宽 */
export function splitGap(width: number, avail: number, parts: number): number {
  if (parts < 2) return 0;
  return Math.max(0, Math.min(GAP, Math.floor((avail - width) / (parts - 1))));
}

const LABEL_GAP = 12;

/** 每段的意思放在哪（左边坐标）：对着自己那一段的中间，挤了往右让，右边出界再往左挪 */
export function placeLabels(centers: number[], widths: number[], avail: number): number[] {
  const left: number[] = [];
  centers.forEach((c, i) => {
    const min = i === 0 ? 0 : left[i - 1] + widths[i - 1] + LABEL_GAP;
    left.push(Math.max(min, c - widths[i] / 2));
  });
  let limit = avail;
  for (let i = left.length - 1; i >= 0; i--) {
    left[i] = Math.max(0, Math.min(left[i], limit - widths[i]));
    limit = left[i] - LABEL_GAP;
  }
  return left;
}

export interface Beat {
  /** 第 from 到 to 个字母（不含 to） */
  from: number;
  to: number;
  main: boolean;
  /** 跳多高（像素） */
  lift: number;
  delay: number;
  ms: number;
}

/** 比这长的录音是例句 */
const WORD_SECONDS = 2;

/** 读音的节拍；seconds 是录音长度，不出声时传 null */
export function stressPlan(syllables: string[], stress: number | null, seconds: number | null): Beat[] {
  const known = seconds != null && Number.isFinite(seconds) && seconds > 0;
  if (syllables.length === 0 || (known && seconds > WORD_SECONDS)) return [];
  const base = syllables.reduce((sum, _, i) => sum + (i === stress ? 300 : 150), 0);
  const k = known ? Math.min(1.6, Math.max(0.8, (seconds * 1000) / base)) : 1;
  let from = 0;
  let delay = 0;
  return syllables.map((s, i) => {
    const main = i === stress;
    const beat = { from, to: from + [...s].length, main, lift: main ? 7 : 3, delay, ms: (main ? 300 : 150) * k };
    from = beat.to;
    delay += beat.ms;
    return beat;
  });
}

/** 生词本里词的笔画粗细：熟悉度 0 到 5，越熟越粗；新词也是粗体，和旁边的释义、例句分得开 */
export function familiarWeight(familiarity: number): number {
  return 600 + 40 * Math.min(5, Math.max(0, familiarity));
}

export type Mark = [letter: string, differs: boolean];

/** 两个词各自的字母，标出对方没有的（最长公共子序列，不分大小写） */
export function letterDiff(a: string, b: string): [Mark[], Mark[]] {
  const x = [...a];
  const y = [...b];
  const same = (i: number, j: number) => x[i].toLowerCase() === y[j].toLowerCase();
  const len = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0));
  for (let i = x.length - 1; i >= 0; i--)
    for (let j = y.length - 1; j >= 0; j--) len[i][j] = same(i, j) ? 1 + len[i + 1][j + 1] : Math.max(len[i + 1][j], len[i][j + 1]);
  const left: Mark[] = [];
  const right: Mark[] = [];
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && same(i, j)) {
      left.push([x[i++], false]);
      right.push([y[j++], false]);
    } else if (j >= y.length || (i < x.length && len[i + 1][j] >= len[i][j + 1])) left.push([x[i++], true]);
    else right.push([y[j++], true]);
  }
  return [left, right];
}
