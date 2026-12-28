// 原版页面上的划线和搜索标色：画在文字层下面的一层方块（混色成荧光笔，不挡字也不挡选字）。
// 位置按百分比记，缩放时不用重画；页面离开视野被 pdf.js 撤掉后，再排出来时重新画。

import type { PDFDocumentProxy } from "pdfjs-dist";
import type { Annotation } from "../../ipc/annotations";
import { crosses, findQuote, fold, mergeLines, outward, type Box, type Folded, type Quote } from "../../pdf/textMap";
import { layerText, rangeOf, selectedPart, type LayerText } from "../../pdf/pageLayer";
import { pagesOf, selectionText, type PageSelection } from "../../pdf/pageAnchor";
import { pageFor } from "../../pdf/viewMap";
import type { SearchResults } from "../../ipc/articles";
import { findHits } from "./findHits";
import { motionReduced } from "../../theme/motion";
import styles from "./PdfPages.module.css";

/** 要去的一处文字：在哪一章的什么位置（估页码用），或者就在哪一页 */
export interface PdfGoal extends Quote {
  chapter: number;
  pos: number;
  page: number | null;
  /** 一条标注：闪它自己；没有 id 时按 kind */
  id?: number;
  /** find：书内搜索现在看的这一处，一直标着；flash：闪一下 */
  kind: "find" | "flash";
}

/** 跳过去以后那一处停在视野上部的这个高度 */
const LAND = 0.3;
const FLASH_MS = 1600;
/** 按章里的位置估出来的页码，最多差这么几页 */
const NEAR = 4;

interface PageText extends LayerText {
  folded: Folded;
}

export class PdfMarks {
  private items: Annotation[] = [];
  private find: SearchResults | null = null;
  private now: { page: number; goal: PdfGoal } | null = null;
  private pages = new Map<number, PageText>();
  /** 「第几页:哪条标注」是不是跨页的半句 */
  private halves = new Map<string, boolean>();
  private folds = new Map<number, Promise<{ text: string; folded: Folded }>>();
  private landing: { page: number; goal: PdfGoal } | null = null;
  private seq = 0;

  constructor(
    private box: HTMLElement,
    private doc: PDFDocumentProxy,
    private pdfPages: number[],
    private toPage: (n: number) => void,
  ) {}

  private pageEl(n: number): HTMLElement | null {
    return this.box.querySelector<HTMLElement>(`.page[data-page-number="${n}"]`);
  }

  /** 文字层排好了 */
  rendered(n: number) {
    const layer = this.pageEl(n)?.querySelector(".textLayer");
    if (!layer) return;
    const t = layerText(layer);
    this.pages.set(n, { ...t, folded: fold(t.text) });
    this.paint(n);
    if (this.landing?.page === n) this.land();
  }

  setItems(items: Annotation[]) {
    this.items = items;
    this.repaint();
  }

  /** 书内搜索在找什么；收起搜索时给 null */
  setFind(find: SearchResults | null) {
    this.find = find;
    if (!find) this.now = null;
    this.repaint();
  }

  private repaint() {
    for (const n of this.pages.keys()) this.paint(n);
  }

  /** 这条标注画在这一页的哪一段 */
  private spot(a: Annotation, n: number, t: PageText): [number, number] | null {
    const [from, to] = a.page !== null ? [a.page, a.page + 1] : pagesOf(this.pdfPages, a.chapter, this.doc.numPages);
    if (n < from || n > to) return null;
    const whole = findQuote(t.text, t.folded, a);
    if (whole) return whole;
    const part = findQuote(t.text, t.folded, a, true);
    if (!part) return null;
    // 只露出一半：看过前后页，确实是同一句才画
    const key = `${n}:${a.id}`;
    const sure = this.halves.get(key);
    if (sure === undefined) {
      this.halves.set(key, false);
      void this.isHalf(a, n).then((yes) => {
        this.halves.set(key, yes);
        if (yes) this.paint(n);
      });
    }
    return sure ? part : null;
  }

  private async isHalf(a: Annotation, n: number): Promise<boolean> {
    const [prev, here, next] = await Promise.all([n - 1, n, n + 1].map((k) => (k >= 1 && k <= this.doc.numPages ? this.textOf(k).catch(() => null) : null)));
    return !!here && ((!!next && crosses(a, here, next)) || (!!prev && crosses(a, prev, here)));
  }

  private paint(n: number) {
    const page = this.pageEl(n);
    const t = this.pages.get(n);
    const layer = page?.querySelector(".textLayer");
    if (!page || !t || !layer || !t.pieces[0]?.node.isConnected) {
      this.pages.delete(n);
      return;
    }
    page.querySelector(`:scope > .${styles.marks}`)?.remove();
    const out = document.createElement("div");
    out.className = styles.marks;
    const area = layer.getBoundingClientRect();
    const put = (r: Range | null, data: Record<string, string>) => {
      if (!r || !area.width || !area.height) return;
      const boxes = mergeLines(Array.from(r.getClientRects()));
      boxes.forEach((b, i) => {
        const el = document.createElement("i");
        Object.assign(el.dataset, data);
        if (data.note && i < boxes.length - 1) delete el.dataset.note;
        el.style.left = `${((b.left - area.left) / area.width) * 100}%`;
        el.style.top = `${((b.top - area.top) / area.height) * 100}%`;
        el.style.width = `${((b.right - b.left) / area.width) * 100}%`;
        el.style.height = `${((b.bottom - b.top) / area.height) * 100}%`;
        out.append(el);
      });
    };
    for (const a of this.items) {
      const at = this.spot(a, n, t);
      if (at) put(rangeOf(t, ...at), { hl: String(a.id), color: a.color, ...(a.note ? { note: "1" } : {}) });
    }
    if (this.find?.regex) {
      // 原版页面分不出段落，正则不能在这里重找：把结果里在这一页附近的几处标出来
      for (const h of this.find.hits) {
        if (Math.abs(pageFor(this.pdfPages, h.chapter, h.pos, this.doc.numPages) - n) > NEAR) continue;
        const at = findQuote(t.text, t.folded, { quote: h.text, prefix: h.before, suffix: h.after }, true);
        if (at) put(rangeOf(t, ...at), { find: "all" });
      }
    } else if (this.find) for (const h of findHits(layer as HTMLElement, this.find)) put(h.range, { find: "all" });
    if (this.now?.page === n) {
      const at = findQuote(t.text, t.folded, this.now.goal, true);
      if (at) put(rangeOf(t, ...at), { find: "now" });
    }
    if (out.childElementCount) page.insertBefore(out, layer);
  }

  /** 点到了哪条标注（后加的在上面）；附带它在屏幕上的位置 */
  hit(x: number, y: number): { id: number; x: number; y: number } | null {
    const all = Array.from(this.box.querySelectorAll<HTMLElement>(`.${styles.marks} > [data-hl]`));
    for (const el of all.reverse()) {
      const r = el.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return { id: Number(el.dataset.hl), x: r.left + r.width / 2, y: r.bottom };
    }
    return null;
  }

  /** 选中的文字和它前后的字，以及它在屏幕上占的地方；没选到页面上的字时返回 null */
  selection(range: Range): { sel: PageSelection; box: Box } | null {
    const parts: PageSelection[] = [];
    // 跨页时 Range 自己的外框包着整页：按字算
    const lines: Box[] = [];
    for (const [page, t] of [...this.pages].sort((a, b) => a[0] - b[0])) {
      const layer = this.pageEl(page)?.querySelector(".textLayer");
      const at = layer && selectedPart(layer, t, range);
      if (!at) continue;
      parts.push({ page, text: t.text, start: at[0], end: at[1] });
      lines.push(...mergeLines(Array.from(rangeOf(t, ...at)?.getClientRects() ?? [])));
    }
    if (!parts.length || !lines.length) return null;
    const v = this.box.getBoundingClientRect();
    return {
      sel: selectionText(parts),
      box: {
        left: Math.min(...lines.map((l) => l.left)),
        right: Math.max(...lines.map((l) => l.right)),
        top: Math.max(v.top + 8, Math.min(...lines.map((l) => l.top))),
        bottom: Math.min(v.bottom - 8, Math.max(...lines.map((l) => l.bottom))),
      },
    };
  }

  /** 没排出来的页也能拿到文字 */
  private textOf(n: number): Promise<{ text: string; folded: Folded }> {
    let p = this.folds.get(n);
    if (!p) {
      p = this.doc
        .getPage(n)
        .then((pg) => pg.getTextContent())
        .then((c) => {
          const text = c.items.map((i) => ("str" in i ? i.str + (i.hasEOL ? "\n" : "") : "")).join("");
          return { text, folded: fold(text) };
        });
      this.folds.set(n, p);
    }
    return p;
  }

  /** 翻到这一处：先按位置估一页，再往两边找到真有这段字的那一页 */
  async show(goal: PdfGoal) {
    const turn = ++this.seq;
    const total = this.doc.numPages;
    const guess = goal.page ?? pageFor(this.pdfPages, goal.chapter, goal.pos, total);
    const [lo, hi] = goal.page !== null ? [goal.page, goal.page] : pagesOf(this.pdfPages, goal.chapter, total);
    let page = Math.min(Math.max(1, guess), total);
    let whole = false;
    let part: number | null = null;
    for (const n of outward(guess, lo, hi)) {
      const t = await this.textOf(n).catch(() => null);
      if (turn !== this.seq) return;
      if (!t) continue;
      if (findQuote(t.text, t.folded, goal)) {
        page = n;
        whole = true;
        break;
      }
      // 跨页的一句：停在它开头的那一页
      if (findQuote(t.text, t.folded, goal, true)) part = part === null ? n : Math.min(part, n);
    }
    if (!whole && part !== null) page = part;
    this.now = goal.kind === "find" ? { page, goal } : null;
    this.landing = { page, goal };
    this.repaint();
    if (this.pages.has(page) && this.pages.get(page)?.pieces[0]?.node.isConnected) this.land();
    else this.toPage(page);
  }

  private land() {
    const to = this.landing;
    this.landing = null;
    const t = to && this.pages.get(to.page);
    if (!to || !t) return;
    const at = findQuote(t.text, t.folded, to.goal, true);
    const r = at && rangeOf(t, ...at);
    if (!r) return this.toPage(to.page);
    const b = r.getBoundingClientRect();
    const v = this.box.getBoundingClientRect();
    // 已经在眼前就不动
    if (b.top < v.top + 24 || b.bottom > v.bottom - 24) this.box.scrollTo({ top: this.box.scrollTop + b.top - v.top - v.height * LAND, behavior: Math.abs(b.top - v.top) < v.height * 1.5 && !motionReduced() ? "smooth" : "auto" });
    if (to.goal.kind === "find") return;
    const page = this.pageEl(to.page);
    const marks = page?.querySelectorAll<HTMLElement>(`.${styles.marks} > [data-hl="${to.goal.id}"]`);
    const flash = (els: Iterable<HTMLElement>) => {
      for (const el of els) {
        el.dataset.flash = "";
        setTimeout(() => delete el.dataset.flash, FLASH_MS);
      }
    };
    if (marks?.length) return flash(marks);
    // 不是标注（书库例句）：临时画一条
    this.now = to;
    this.paint(to.page);
    const now = this.pageEl(to.page)?.querySelectorAll<HTMLElement>(`.${styles.marks} > [data-find="now"]`);
    now?.forEach((el) => (el.dataset.find = "flash"));
    setTimeout(() => {
      if (this.now === to) this.now = null;
      this.paint(to.page);
    }, FLASH_MS);
  }
}
