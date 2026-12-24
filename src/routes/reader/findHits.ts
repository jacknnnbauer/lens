// 在排好的正文里标出书内搜索的命中：规则和 Rust 的 book_search 一样（小写、弯引号当直引号、空白并成一个空格、
// 整词或从词头开始），所以那边的第几处就是这边的第几处；对不上时按前后文找。

export interface Matcher {
  terms: string[];
  whole: boolean;
}

export interface Hit {
  range: Range;
  /** 前后各一小段，只留字母和字（注号两边算得不一样），用来核对 */
  before: string;
  after: string;
}

/** 把前后的字隔开的标签：段落一类，还有上下标（词后面的注号不算词的一部分） */
const BLOCK = /^(?:SUP|SUB|P|LI|UL|OL|H[1-6]|BLOCKQUOTE|T[DHR]|TABLE|D[LTD]|FIGURE|FIGCAPTION|DIV|SECTION|ARTICLE|ASIDE|PRE|HR|BR)$/;
const AROUND = 24;

const joins = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c) && !/[\u2e80-\u9fff\uac00-\ud7af]/.test(c);
const letters = (s: string) => s.replace(/\P{L}+/gu, "").toLowerCase();

function fold(c: string): string {
  if (c === "’" || c === "‘" || c === "＇") return "'";
  if (c === "“" || c === "”") return '"';
  if (/\s/.test(c)) return " ";
  const low = c.toLowerCase();
  return low.length === 1 ? low : c;
}

export function findHits(root: HTMLElement, m: Matcher): Hit[] {
  const terms = m.terms.filter(Boolean).sort((a, b) => b.length - a.length);
  if (!terms.length) return [];
  // 正文压成一行，记下每个字符在哪个文本节点的哪个位置；段落之间补一个空格
  const flat: string[] = [];
  const at: ([Text, number] | null)[] = [];
  const gap = () => {
    if (flat.length && flat[flat.length - 1] !== " ") {
      flat.push(" ");
      at.push(null);
    }
  };
  const walk = (el: Node) => {
    for (let n = el.firstChild; n; n = n.nextSibling) {
      if (n instanceof Text) {
        for (let i = 0; i < n.data.length; i++) {
          const c = fold(n.data[i]);
          if (c === " " && (!flat.length || flat[flat.length - 1] === " ")) continue;
          flat.push(c);
          at.push([n, i]);
        }
      } else if (n instanceof Element) {
        const block = BLOCK.test(n.tagName);
        if (block) gap();
        walk(n);
        if (block) gap();
      }
    }
  };
  walk(root);
  const text = flat.join("");
  const out: Hit[] = [];
  for (let i = 0; i < text.length; i++) {
    const t = terms.find((x) => text.startsWith(x, i) && !(joins(text[i - 1]) && joins(x[0])) && !(m.whole && joins(text[i + x.length]) && joins(x[x.length - 1])));
    if (!t) continue;
    const a = at[i];
    const z = at[i + t.length - 1];
    if (a && z) {
      const range = document.createRange();
      range.setStart(a[0], a[1]);
      range.setEnd(z[0], z[1] + 1);
      out.push({ range, before: letters(text.slice(Math.max(0, i - AROUND * 2), i)).slice(-AROUND), after: letters(text.slice(i + t.length, i + t.length + AROUND * 2)).slice(0, AROUND) });
    }
    i += t.length - 1;
  }
  return out;
}

/** 搜索结果里的一处，在这一章的命中里是第几个；一个都没有时 -1 */
export function nearest(hits: Hit[], want: { nth: number; before: string; after: string }): number {
  if (!hits.length) return -1;
  const before = letters(want.before);
  const after = letters(want.after);
  const same = (h: Hit) => {
    const b = Math.min(before.length, h.before.length, 12);
    const a = Math.min(after.length, h.after.length, 12);
    return a + b > 0 && (b === 0 || before.slice(-b) === h.before.slice(-b)) && after.slice(0, a) === h.after.slice(0, a);
  };
  const nth = Math.min(want.nth, hits.length - 1);
  if (want.nth < hits.length && same(hits[nth])) return nth;
  let best = -1;
  hits.forEach((h, i) => {
    if (same(h) && (best < 0 || Math.abs(i - want.nth) < Math.abs(best - want.nth))) best = i;
  });
  return best < 0 ? nth : best;
}
