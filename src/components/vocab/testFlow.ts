// 词汇量测试界面的纯逻辑：键盘操作、作答记录、结果显示。

import type { VocabAnswer } from "../../ipc/vocabTest";

export type Action = { known: boolean } | { option: number | null };

/** `optionCount`：释义题有几个选项（宽松 3、严格 4）；数字键 1..n 选释义，n + 1 是「不确定」 */
export function keyToAction(key: string, kind: "word" | "check", optionCount = 3): Action | null {
  if (kind === "word") {
    if (key === "ArrowLeft") return { known: false };
    if (key === "ArrowRight") return { known: true };
    return null;
  }
  if (!/^[1-9]$/.test(key)) return null;
  const n = Number(key);
  if (n <= optionCount) return { option: n - 1 };
  if (n === optionCount + 1) return { option: null };
  return null;
}

/** 严格测试的限时：判断「认识 / 不认识」、选释义 */
export const LIMIT_MS = { word: 3000, check: 6000 } as const;

export interface Timer {
  start(): void;
  pause(): void;
  stop(): void;
}

/** 一道题的计时器：`start` 总是从头计时（切走窗口回来重新计），到时间只回调一次，`stop` 之后再也不回调 */
export function createTimer(limitMs: number, onTimeout: () => void): Timer {
  let handle: ReturnType<typeof setTimeout> | null = null;
  let done = false;
  const clear = () => {
    if (handle !== null) clearTimeout(handle);
    handle = null;
  };
  return {
    start() {
      if (done) return;
      clear();
      handle = setTimeout(() => {
        handle = null;
        if (done) return;
        done = true;
        onTimeout();
      }, limitMs);
    },
    pause: clear,
    stop() {
      done = true;
      clear();
    },
  };
}

export function withAnswer(answers: VocabAnswer[], q: { word: string; band: number | null }, known: boolean): VocabAnswer[] {
  return [...answers, { word: q.word, band: q.band, saidKnown: known, check: null }];
}

/** 抽查结果写回最后一道词题；`option` = null 表示选了「不确定」 */
export function withCheck(answers: VocabAnswer[], option: number | null, correct: number): VocabAnswer[] {
  const out = answers.slice();
  const last = out.length - 1;
  out[last] = { ...out[last], check: option === correct };
  return out;
}
