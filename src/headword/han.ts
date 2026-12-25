// 中文词头花样里要算的东西：声调的走势、部件往哪边让、一笔写多久。

import type { HanGlyph, HanSyllable } from "../ipc/lookup";

/** 全是汉字、不太长：能逐个字动 */
export function isHan(word: string): boolean {
  return /^[\u3400-\u9fff]{1,8}$/.test(word);
}

/** 每个声调的走势：[时间, 高度]，高度往上为负，以字号的百分之一计 */
const TONES: Record<number, Array<[number, number]>> = {
  1: [[0.2, -15], [0.8, -15]],
  2: [[0.2, 8], [0.8, -18]],
  3: [[0.2, -2], [0.5, 14], [0.8, -8]],
  4: [[0.2, -18], [0.8, 10]],
  5: [[0.5, -5]],
};

export interface Tone {
  delay: number;
  ms: number;
  frames: Array<{ offset: number; y: number }>;
}

/** 一字一个走势，接着来；seconds 是录音长度，不出声时传 null。录音太长的是例句，不动 */
export function tonePlan(line: HanSyllable[], seconds: number | null): Tone[] {
  const known = seconds != null && Number.isFinite(seconds) && seconds > 0;
  if (line.length === 0 || (known && seconds > 1.2 + line.length * 0.7)) return [];
  const step = known ? Math.min(520, Math.max(240, (seconds * 1000) / line.length)) : 380;
  return line.map((s, i) => ({
    delay: i * step,
    ms: step * 1.45,
    frames: (TONES[s.tone] ?? TONES[5]).map(([offset, y]) => ({ offset, y })),
  }));
}

/** 字形坐标的边长（见 hanzi.rs） */
export const BOX = 512;

/** 拆开时第 i 块怎么挪：左右、上下的各让一步，包在里面的缩小一点 */
export function partShift(layout: HanGlyph["layout"], i: number, n: number): string {
  const k = i - (n - 1) / 2;
  if (layout === "h") return `translate(${k * 110}px, 0)`;
  if (layout === "v") return `translate(0, ${-k * 70}px)`;
  return i === 0 ? "scale(1.12)" : "scale(0.78)";
}

/** 每一笔什么时候开始写、写多久：长的久一点，笔画多的字整体快一点 */
export function strokeTimes(medians: Array<Array<[number, number]>>): Array<{ delay: number; ms: number; length: number }> {
  const lengths = medians.map((m) => m.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - m[i][0], p[1] - m[i][1]), 0));
  const raw = lengths.map((l) => 150 + l * 0.65);
  const gap = 90;
  const total = raw.reduce((a, b) => a + b + gap, 0);
  const k = Math.min(1, 4000 / total);
  let at = 0;
  return lengths.map((length, i) => {
    const t = { delay: at, ms: raw[i] * k, length };
    at += (raw[i] + gap) * k;
    return t;
  });
}
