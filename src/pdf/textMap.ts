// PDF 原版页面和重排正文互相找同一段文字。两边的空格、换行、行尾连字符、标点都可能不一样，
// 所以只比字母、数字和汉字，比中了再换回原来的位置。

export interface Folded {
  key: string;
  /** key 里第 i 个字符是原文第几个字符 */
  at: number[];
  /** 不算数字的那一份，用到时才算 */
  words?: Folded;
}

function withoutDigits(f: Folded): Folded {
  if (!f.words) {
    let key = "";
    const at: number[] = [];
    for (let i = 0; i < f.key.length; i++) {
      if (f.key[i] >= "0" && f.key[i] <= "9") continue;
      key += f.key[i];
      at.push(f.at[i]);
    }
    f.words = { key, at };
  }
  return f.words;
}

export function fold(text: string): Folded {
  let key = "";
  const at: number[] = [];
  for (let i = 0; i < text.length; ) {
    const c = String.fromCodePoint(text.codePointAt(i) ?? 0);
    // ﬁ 这样的合字拆成两个字母
    for (const x of c.normalize("NFKC").toLowerCase()) {
      if (!/[\p{L}\p{N}]/u.test(x)) continue;
      key += x;
      for (let k = 0; k < x.length; k++) at.push(i);
    }
    i += c.length;
  }
  return { key, at };
}

/** 这么长就不怕撞上别处；短的要核对前后文 */
const SURE = 24;
/** 前后文核对这么多个字 */
const AROUND = 14;
/** 一句话跨页时，露在这一页的部分至少这么长才认 */
const PART = 12;
/** 跨页处后面（前面）还可以剩这么多字：页码、页眉；接上的部分够长时不管剩多少（脚注） */
const MARGIN = 60;
const LONG = 40;

export interface Quote {
  quote: string;
  prefix: string;
  suffix: string;
}

const lastOf = (f: Folded, i: number, text: string) => {
  const a = f.at[i];
  return a + ((text.codePointAt(a) ?? 0) > 0xffff ? 2 : 1);
};

/** 前后文各对得上几个字（最多各 AROUND 个） */
function around(hay: string, at: number, len: number, pre: string, suf: string): [number, number] {
  let n = 0;
  while (n < AROUND && n < pre.length && at - 1 - n >= 0 && hay[at - 1 - n] === pre[pre.length - 1 - n]) n++;
  let m = 0;
  while (m < AROUND && m < suf.length && at + len + m < hay.length && hay[at + len + m] === suf[m]) m++;
  return [n, m];
}

const only = (hay: string, part: string) => {
  const i = hay.indexOf(part);
  return i >= 0 && hay.indexOf(part, i + 1) < 0 ? i : -1;
};

/** 这段文字在 text 里的起止；有好几处时取前后文最像的。partial：text 只是一页，这段可能只露出一半 */
export function findQuote(text: string, folded: Folded, q: Quote, partial = false): [number, number] | null {
  const parts = [q.quote, q.prefix, q.suffix].map(fold);
  const same = search(text, folded, parts, partial);
  if (same) return withEdges(text, same, q.quote, parts[0].key);
  // 注号在一边有、一边没有：字够多时不算数字再比一遍（有注号的地方才会差这几个字，年份、数量都在前一遍比过了）
  const words = parts.map(withoutDigits);
  if (words[0].key.length < SURE) return null;
  const at = search(text, withoutDigits(folded), words, partial);
  return at && withEdges(text, at, q.quote, words[0].key);
}

const EDGE = 4;
const mark = (c: string | undefined) => !!c && /[\p{P}\p{S}]/u.test(c);

/** 比的时候没算标点：这段话自己首尾带着的引号、句号补回来（只露出一半的那头不补） */
function withEdges(text: string, [start, end]: [number, number], quote: string, key: string): [number, number] {
  const found = fold(text.slice(start, end)).key;
  let lead = found.slice(0, EDGE) === key.slice(0, EDGE) ? (quote.trim().match(/^[\p{P}\p{S}]+/u)?.[0].length ?? 0) : 0;
  let tail = found.slice(-EDGE) === key.slice(-EDGE) ? (quote.trim().match(/[\p{P}\p{S}]+$/u)?.[0].length ?? 0) : 0;
  for (; lead > 0 && mark(text[start - 1]); lead--) start--;
  for (; tail > 0 && mark(text[end]); tail--) end++;
  return [start, end];
}

function search(text: string, folded: Folded, [quote, prefix, suffix]: Folded[], partial: boolean): [number, number] | null {
  const want = quote.key;
  if (!want) return null;
  const pre = prefix.key;
  const suf = suffix.key;
  const hay = folded.key;
  let best = -1;
  let score: [number, number] = [-1, 0];
  for (let i = hay.indexOf(want); i >= 0; i = hay.indexOf(want, i + 1)) {
    const s = around(hay, i, want.length, pre, suf);
    if (s[0] + s[1] > score[0] + score[1]) [best, score] = [i, s];
  }
  if (best >= 0) {
    // 短的词句到处都有：至少一边的前后文整段对得上，才是它
    const known = pre.length + suf.length > 0;
    const side = (n: number, have: number) => n >= 6 && n >= Math.min(AROUND, have);
    const all = score[0] >= Math.min(AROUND, pre.length) && score[1] >= Math.min(AROUND, suf.length);
    if (want.length >= SURE || !known || all || side(score[0], pre.length) || side(score[1], suf.length)) return [folded.at[best], lastOf(folded, best + want.length - 1, text)];
    return null;
  }
  // 中间夹着注号、页眉：头尾都只有一处、长短也差不多，就是这一段
  if (want.length >= SURE * 2) {
    const a = only(hay, want.slice(0, SURE));
    const z = only(hay, want.slice(-SURE));
    if (a >= 0 && z >= 0) {
      const len = z + SURE - a;
      if (Math.abs(len - want.length) <= Math.max(MARGIN, want.length * 0.2)) return [folded.at[a], lastOf(folded, a + len - 1, text)];
    }
  }
  if (!partial || want.length <= PART) return null;
  // 从这一页末尾翻到下一页的句子：开头在这一页
  const head = hay.lastIndexOf(want.slice(0, PART));
  if (head >= 0) {
    let n = PART;
    while (n < want.length && head + n < hay.length && hay[head + n] === want[n]) n++;
    if (n >= LONG || hay.length - head - n <= MARGIN) return [folded.at[head], lastOf(folded, head + n - 1, text)];
  }
  // 从上一页翻过来的：结尾在这一页
  const tail = hay.indexOf(want.slice(-PART));
  if (tail >= 0) {
    let a = tail;
    let k = want.length - PART;
    while (a > 0 && k > 0 && hay[a - 1] === want[k - 1]) {
      a--;
      k--;
    }
    if (want.length - k >= LONG || a <= MARGIN) return [folded.at[a], lastOf(folded, tail + PART - 1, text)];
  }
  return null;
}

/** 一句话真的跨在这两页上（前一页是开头、后一页是结尾，合起来差不多是整句），不只是开头几个字一样 */
export function crosses(q: Quote, before: { text: string; folded: Folded }, after: { text: string; folded: Folded }): boolean {
  const whole = fold(q.quote).key.length;
  let got = 0;
  for (const p of [before, after]) {
    const at = findQuote(p.text, p.folded, q, true);
    if (!at) return false;
    got += fold(p.text.slice(...at)).key.length;
  }
  return got >= whole * 0.9 && got <= whole * 1.1;
}

/** 从原版页面选出来的文字：行尾断开的词接上，换行当空格 */
export function joinLines(text: string): string {
  return text
    .replace(/(\p{Ll})[-\u00ad\u2010]\s*\n\s*(?=\p{Ll})/gu, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** 一行里的许多小块并成一条；左右两栏隔得远，不并 */
export function mergeLines(boxes: Box[]): Box[] {
  const out: Box[] = [];
  for (const b of [...boxes].filter((b) => b.right - b.left > 0.5 && b.bottom - b.top > 0.5).sort((x, y) => x.top - y.top || x.left - y.left)) {
    const h = b.bottom - b.top;
    const line = out.find((o) => {
      const over = Math.min(o.bottom, b.bottom) - Math.max(o.top, b.top);
      const gap = Math.max(b.left - o.right, o.left - b.right);
      return over > Math.min(h, o.bottom - o.top) * 0.5 && gap < h * 1.5;
    });
    if (!line) out.push({ left: b.left, top: b.top, right: b.right, bottom: b.bottom });
    else {
      line.left = Math.min(line.left, b.left);
      line.right = Math.max(line.right, b.right);
      line.top = Math.min(line.top, b.top);
      line.bottom = Math.max(line.bottom, b.bottom);
    }
  }
  return out;
}

/** 从估计的那一页往两边找：guess、+1、−1、+2…（只在 lo–hi 之间） */
export function outward(guess: number, lo: number, hi: number): number[] {
  const g = Math.min(hi, Math.max(lo, guess));
  const out = [g];
  for (let d = 1; g + d <= hi || g - d >= lo; d++) {
    if (g + d <= hi) out.push(g + d);
    if (g - d >= lo) out.push(g - d);
  }
  return out;
}
