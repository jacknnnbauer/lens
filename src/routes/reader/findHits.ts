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

function straight(c: string): string {
  if (c === "’" || c === "‘" || c === "＇") return "'";
  if (c === "“" || c === "”") return '"';
  return /\s/.test(c) ? " " : c;
}

function fold(c: string): string {
  const s = straight(c);
  if (s !== c) return s;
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

/** 上下标只隔开一个空格，不断段 */
const INLINE = /^SU[PB]$/;

/** 正则：正文按段交给 Rust 去找（和搜索结果同一个引擎），再对回文字节点。段首段尾不留空格，`^`、`$` 才对得上 */
export async function findPattern(root: HTMLElement, pattern: string, ranges: (pattern: string, paras: string[]) => Promise<[number, number, number][]>): Promise<Hit[]> {
  const paras: string[] = [];
  const at: [Text, number][][] = [];
  let text: string[] = [];
  let from: [Text, number][] = [];
  let space: [Text, number] | true | null = null;
  const end = () => {
    if (text.length) {
      paras.push(text.join(""));
      at.push(from);
    }
    text = [];
    from = [];
    space = null;
  };
  const walk = (el: Node) => {
    for (let n = el.firstChild; n; n = n.nextSibling) {
      if (n instanceof Text) {
        for (let i = 0; i < n.data.length; i++) {
          const c = straight(n.data[i]);
          if (c === " ") {
            space ??= [n, i];
            continue;
          }
          if (space && text.length) {
            text.push(" ");
            from.push(space === true ? [n, i] : space);
          }
          space = null;
          text.push(c);
          from.push([n, i]);
        }
      } else if (n instanceof Element) {
        const block = BLOCK.test(n.tagName);
        const gap = () => {
          if (!block) return;
          if (INLINE.test(n.nodeName)) space ??= true;
          else end();
        };
        gap();
        walk(n);
        gap();
      }
    }
  };
  walk(root);
  end();
  const found = await ranges(pattern, paras);
  // 前后文可能在上一段、下一段
  const starts: number[] = [];
  let len = 0;
  for (const p of paras) {
    starts.push(len);
    len += p.length + 1;
  }
  const whole = paras.join(" ");
  return found.map(([p, a, z]) => {
    const range = document.createRange();
    range.setStart(...at[p][a]);
    const [node, i] = at[p][z - 1];
    range.setEnd(node, i + 1);
    const [s, e] = [starts[p] + a, starts[p] + z];
    return { range, before: letters(whole.slice(Math.max(0, s - AROUND * 2), s)).slice(-AROUND), after: letters(whole.slice(e, e + AROUND * 2)).slice(0, AROUND) };
  });
}

/** 普通查找没找到，输入却像正则（.*、\b、[a-z]、a|b） */
export const looksLikePattern = (q: string) => !q.startsWith("/") && !/^".*"$/.test(q) && /\.[*+]|\\[bBwWdDsS]|\[[^\]]+\]|\S\|\S/.test(q);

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
