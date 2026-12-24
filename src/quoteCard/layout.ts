// 句子卡片排版（纯计算，绘制在 draw.ts）：一句话、批注、句中收过的词和简释、出处。高度跟着内容走。

import { FONT, wrapText, type Measure } from "../weekly/layout";

export const W = 1080;
export const PAD = 112;
const CONTENT = W - PAD * 2;
const TOP = 128;
const MIN_H = 1080;
const FOOT = 84;
/** 词条最多这么多行，再多就喧宾夺主了 */
export const MAX_WORDS = 6;

/** 句子长就用小一号的字：[字号, 最多几行]，取第一个放得下的 */
const SIZES: [number, number][] = [
  [72, 5],
  [62, 7],
  [50, 11],
  [42, 18],
  [36, 30],
];
export const NOTE_FONT = `34px ${FONT.serif}`;
const NOTE_LINE = 54;
export const LEMMA_FONT = `600 36px ${FONT.serif}`;
export const BRIEF_FONT = `32px ${FONT.sans}`;
const WORD_LINE = 64;
export const FOOT_FONT = `26px ${FONT.sans}`;

export interface CardWord {
  /** 在句子里的起止 */
  start: number;
  end: number;
  lemma: string;
  brief: string | null;
}

export interface QuoteInput {
  /** 空白已经并成一个空格 */
  quote: string;
  note: string | null;
  source: string;
  words: CardWord[];
}

export interface Run {
  text: string;
  word: boolean;
}

export interface QuoteLayout {
  height: number;
  size: number;
  font: string;
  lines: { y: number; runs: Run[] }[];
  note: { y: number; text: string }[];
  /** 词条那几行上面的细线 */
  rule: number | null;
  words: { key: string; lemma: string; brief: string; briefX: number; top: number; bottom: number; y: number }[];
  source: string;
  footY: number;
}

export function layoutQuote(q: QuoteInput, measure: Measure): QuoteLayout {
  const wrap = ([size, max]: [number, number], limit = max) => wrapText(q.quote, CONTENT, (s) => measure(s, `${size}px ${FONT.serif}`), limit);
  const fit = SIZES.find((s) => wrap(s, s[1] + 1).length <= s[1]) ?? SIZES[SIZES.length - 1];
  const size = fit[0];
  const font = `${size}px ${FONT.serif}`;
  const leading = Math.round(size * 1.52);
  const shown = q.words.slice(0, MAX_WORDS);

  let y = TOP + size;
  let from = 0;
  const lines = wrap(fit).map((line) => {
    // 这一行在原句的哪里：换行只去掉行尾的空格，被截断的最后一行多一个「…」
    const cut = line.endsWith("…") && !q.quote.startsWith(line, from) ? line.slice(0, -1).trimEnd() : line;
    const at = Math.max(from, q.quote.indexOf(cut, from));
    from = at + cut.length;
    const runs: Run[] = [];
    const push = (text: string, word: boolean) => text && runs.push({ text, word });
    let i = 0;
    for (const w of [...shown].sort((a, b) => a.start - b.start)) {
      const a = Math.max(0, w.start - at);
      const b = Math.min(cut.length, w.end - at);
      if (a >= b || a < i) continue;
      push(line.slice(i, a), false);
      push(line.slice(a, b), true);
      i = b;
    }
    push(line.slice(i), false);
    const out = { y, runs };
    y += leading;
    return out;
  });
  let bottom = y - leading + size * 0.35;

  const note: QuoteLayout["note"] = [];
  if (q.note?.trim()) {
    y = bottom + 84;
    for (const text of wrapText(q.note, CONTENT, (s) => measure(s, NOTE_FONT), 6)) {
      note.push({ y, text });
      y += NOTE_LINE;
    }
    bottom = y - NOTE_LINE + 12;
  }

  const words: QuoteLayout["words"] = [];
  let rule: number | null = null;
  if (shown.length) {
    rule = bottom + 58;
    let top = rule + 30;
    const left = Math.min(380, Math.max(...shown.map((w) => measure(w.lemma, LEMMA_FONT))) + 44);
    for (const w of shown) {
      // 词条太长（整句当词收的）时占满自己那一行，简释就不放了
      const wide = measure(w.lemma, LEMMA_FONT) > left - 24;
      const lemma = wide ? (wrapText(w.lemma, CONTENT, (s) => measure(s, LEMMA_FONT), 1)[0] ?? w.lemma) : w.lemma;
      const brief = wide || !w.brief ? "" : (wrapText(w.brief, CONTENT - left, (s) => measure(s, BRIEF_FONT), 1)[0] ?? "");
      words.push({ key: w.lemma, lemma, brief, briefX: PAD + left, top, bottom: top + WORD_LINE, y: top + 44 });
      top += WORD_LINE;
    }
    bottom = top;
  }

  const height = Math.round(Math.max(MIN_H, bottom + 96 + FOOT));
  const brand = 200;
  const source = q.source ? (wrapText(q.source, CONTENT - brand, (s) => measure(s, FOOT_FONT), 1)[0] ?? "") : "";
  return { height, size, font, lines, note, rule, words, source, footY: height - FOOT };
}

/** 点在哪个词条上，没点到返回 null */
export function wordAt(l: QuoteLayout, x: number, y: number): string | null {
  if (x < PAD / 2 || x > W - PAD / 2) return null;
  return l.words.find((w) => y >= w.top && y < w.bottom)?.key ?? null;
}
