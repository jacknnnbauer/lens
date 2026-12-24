// 翻页视图：正文排成一栏接一栏（CSS 分栏），翻页就是整条往左移一屏；看得见的只有外框里的那一屏。
// 停在哪由一个「锚点」定：重新排版（窗口、字号变了，图片载入了）后翻到锚点所在的那一屏，
// 只有自己翻页或跳转才换锚点，所以反复调整大小也不会越漂越远。

import { motionReduced } from "../../theme/motion";
import { WORD_CLASS, type WordIndex } from "./markdown";
import { wordNear } from "./dragSelect";
import { columnAt, pageBox, spreadAt, spreadCount, type PageBox } from "./pageMath";
import { spanAt } from "./position";
import type { GoOptions, ReadView } from "./readView";

export interface PagedView extends ReadView {
  relayout(): void;
  hold(el: Element): void;
  atEnd(): boolean;
  onLayout(cb: () => void): () => void;
}

type Anchor = "start" | "end" | Element;

const TURN_MS = 220;
const SLOW_MS = 30;
const SETTLE_MS = 120;
const LABEL_CHARS = 200;
/**
 * 分栏时正文的最小高度。外面的工具栏一变高，浏览器会先按「高度未定」试排一遍，这时整页的高度是 0；
 * 表格的顶边在 0 高的页里永远放不下，浏览器就一直往后加页，窗口卡死、内存一直涨。
 */
const MIN_PAGE = "6em";

export function pagedView(stage: HTMLElement, flow: HTMLElement, index: () => WordIndex | null): PagedView {
  // 页脚也要知道书页多宽，所以写在外面一层
  const host = stage.parentElement ?? stage;
  const subs = new Set<(why: "read" | "jump") => void>();
  let box: PageBox | null = null;
  let spread = 0;
  let spreads = 1;
  let columns = 1;
  let anchor: Anchor = "start";
  let size = { w: 0, h: 0 };
  /** 上次重新分页花了多久（毫秒）：很长的章节排一次要几百毫秒 */
  let cost = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queued = false;

  const spans = () => index()?.spans ?? [];
  // 不用 offsetLeft：表格里的词是相对单元格算的
  const origin = () => flow.getBoundingClientRect().left;
  const leftOf = (el: Element | Range) => (el.getClientRects()[0] ?? el.getBoundingClientRect()).left;

  /** 最后一段内容的右边。不用 scrollWidth：过宽的内容会把它撑大 */
  function lastRight(): number {
    const left = origin();
    for (let el = flow.lastElementChild; el; el = el.previousElementSibling) {
      const rects = Array.from(el.getClientRects());
      if (rects.length) return Math.max(...rects.map((r) => r.right)) - left;
    }
    return 0;
  }

  /** 第 at 屏的第一个词；没有时（后面全是图片）为 null */
  function firstSpan(at = spread): HTMLElement | null {
    const list = spans();
    if (!box) return null;
    const left = origin();
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (spreadAt(leftOf(list[mid]) - left, box) >= at) hi = mid;
      else lo = mid + 1;
    }
    return list[lo] ?? null;
  }

  /** 拿来定位的元素换成它里面（或后面）的第一个词：标注的 <mark> 会拆掉重画，词一直在 */
  function firm(el: Element): Element {
    const word = el.closest(`.${WORD_CLASS}`) ?? el.querySelector(`.${WORD_CLASS}`);
    if (word) return word;
    if (el.matches("img, svg") || el.querySelector("img, svg")) return el;
    return spans().find((s) => el.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING) ?? el;
  }

  /** 以现在这一屏为准 */
  function anchorHere(): Anchor {
    if (spread === 0) return "start";
    const first = firstSpan();
    if (box) {
      const b = box;
      const left = origin();
      const here = (el: Element) => el.getClientRects().length > 0 && spreadAt(leftOf(el) - left, b) === spread;
      if (first && here(first)) return first;
      const img = Array.from(flow.querySelectorAll("img, svg")).find(here);
      if (img) return img;
    }
    return first ?? "end";
  }

  function show(animate: boolean) {
    if (!box) return;
    flow.style.transition = animate && !motionReduced() ? `transform ${TURN_MS}ms ease` : "none";
    flow.style.transform = `translateX(${-spread * box.step}px)`;
  }

  function toAnchor(animate = false) {
    if (!box) return;
    if (anchor === "start") spread = 0;
    else if (anchor === "end") spread = spreads - 1;
    else spread = Math.min(spreads - 1, spreadAt(leftOf(anchor) - origin(), box));
    show(animate);
  }

  const measure = () => ({ w: stage.clientWidth, h: stage.clientHeight });

  function relayout(to = measure()) {
    const { w, h } = to;
    size = to;
    if (!w || !h) return; // 藏着（正在编辑、看 PDF 原版）
    const began = performance.now();
    // 每次重排时图片都已经在位：等翻到了才载入的话，后面的页会一直变
    for (const img of Array.from(flow.querySelectorAll<HTMLImageElement>('img[loading="lazy"]'))) img.loading = "eager";
    // 从 <html> 上读字号和页宽：问正文自己要的话，浏览器会先按旧的栏宽整章排一遍
    const look = getComputedStyle(document.documentElement);
    box = pageBox(w, parseFloat(look.getPropertyValue("--reader-size")) || 17, parseFloat(look.getPropertyValue("--reader-measure")) || 1);
    host.style.setProperty("--page-w", `${box.width}px`);
    flow.style.columnWidth = `${box.column}px`;
    flow.style.columnGap = `${box.gap}px`;
    flow.style.minHeight = MIN_PAGE;
    host.style.setProperty("--page-h", `${h}px`);
    const right = lastRight();
    spreads = spreadCount(right, box);
    columns = right > 0 ? columnAt(right - 2, box) + 1 : 1;
    if (anchor instanceof Element && !flow.contains(anchor)) anchor = "start";
    toAnchor();
    cost = performance.now() - began;
  }

  const layoutSubs = new Set<() => void>();
  const relayoutNow = (to?: { w: number; h: number }) => {
    relayout(to);
    for (const cb of layoutSubs) cb();
  };
  /** 几张图片接连载入时合成一次 */
  const relayoutSoon = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      relayoutNow();
    });
  };

  /** 刚露出来、还没按现在的大小排过时先排一次 */
  const ready = () => {
    const now = measure();
    if (now.w !== size.w || now.h !== size.h) relayout(now);
  };
  const tell = (why: "read" | "jump") => {
    for (const cb of subs) cb(why);
  };
  /** 露在外面、排过版 */
  const laidOut = () => box !== null && size.w > 0 && size.h > 0;
  const jump = (to: Anchor, animate = false) => {
    ready();
    anchor = to;
    // 藏着（在看 PDF 原版）时只记下要去哪，露出来再翻过去；这时的位置不算读到的
    if (!laidOut()) return;
    toAnchor(animate);
    tell("jump");
  };

  const onMedia = (e: Event) => {
    if (e.target instanceof HTMLImageElement) relayoutSoon();
  };
  flow.addEventListener("load", onMedia, true);
  flow.addEventListener("error", onMedia, true);
  const resized = () => {
    const now = measure();
    if (now.w === size.w && now.h === size.h) return;
    clearTimeout(timer);
    // 拖着窗口边时每一帧都会来：排得慢的长章节等手停下来再排
    if (cost > SLOW_MS) timer = setTimeout(() => relayoutNow(), SETTLE_MS);
    else relayoutNow(now);
  };
  const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resized);
  ro?.observe(stage);
  // 这两个都在画下一帧之前就排好，不会闪一下别的页。字号、行距、字体写在 <html> 上；字体文件载入后字宽也会变
  const mo = new MutationObserver(() => relayoutNow(size)); // 这时外框没变；去量它会多排一次版
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "data-gloss-font"] });
  document.fonts?.addEventListener("loadingdone", relayoutSoon);

  return {
    relayout: () => relayout(),
    hold(el) {
      if (flow.contains(el)) anchor = firm(el);
    },
    wordNear(x, y) {
      if (!laidOut() || !box) return null;
      const { per, column, gap, step } = box;
      const list = spans();
      const at = (el: HTMLElement | null) => (el ? list.indexOf(el) : list.length);
      const here = list.slice(at(firstSpan()), at(firstSpan(spread + 1)));
      const left = origin() + spread * step;
      const cols = Array.from({ length: per }, (_, i): [number, number] => [left + i * (column + gap), left + i * (column + gap) + column]);
      const n = wordNear(
        here.map((s) => s.getClientRects()[0] ?? s.getBoundingClientRect()),
        cols,
        x,
        y,
      );
      return n && { word: here[n.at], after: n.after };
    },
    atEnd: () => laidOut() && spread >= spreads - 1,
    pos() {
      const ix = index();
      const list = spans();
      if (!ix || list.length === 0 || anchor === "start") return 0;
      const span = anchor instanceof HTMLElement && anchor.dataset.start !== undefined ? anchor : firstSpan();
      return span ? Math.min(1, Number(span.dataset.start) / Math.max(1, ix.plain.length)) : 1;
    },
    goPos(pos) {
      const ix = index();
      jump((pos > 0 && ix ? spanAt(ix.spans, pos, ix.plain.length) : null) ?? "start");
    },
    goEl(el: Element | Range, { animate = false }: GoOptions = {}) {
      if (el instanceof Element) return jump(firm(el), animate);
      ready();
      if (!laidOut() || !box) return;
      // 一段文字：按它自己在哪一屏算（中文段落没有词可以靠，整段又可能跨好几屏）
      const from = el.startContainer;
      const word = (from instanceof Element ? from : from.parentElement)?.closest(`.${WORD_CLASS}`);
      if (word) return jump(word, animate);
      spread = Math.max(0, Math.min(spreads - 1, spreadAt(leftOf(el) - origin(), box)));
      show(animate);
      anchor = anchorHere();
      tell("jump");
    },
    goEdge: (edge) => jump(edge),
    turn(dir) {
      ready();
      const next = spread + dir;
      if (next < 0 || next >= spreads) return "edge";
      spread = next;
      show(true);
      anchor = anchorHere();
      tell("read");
      return "moved";
    },
    passed: (el) => !!box && spreadAt(leftOf(el) - origin(), box) <= spread,
    visibleText() {
      const ix = index();
      const first = firstSpan();
      if (!ix || !first) return "";
      const at = Number(first.dataset.start);
      return ix.plain.slice(at, at + LABEL_CHARS * 4).replace(/\s+/g, " ").trim().slice(0, LABEL_CHARS);
    },
    span() {
      const len = Math.max(1, index()?.plain.length ?? 1);
      const start = (el: HTMLElement | null) => (el ? Number(el.dataset.start) / len : 1);
      return [spread === 0 ? 0 : start(firstSpan()), spread >= spreads - 1 ? 1 : start(firstSpan(spread + 1))];
    },
    pages: () => ({ shown: Math.min(columns, (spread + 1) * (box?.per ?? 1)), total: columns }),
    subscribe(cb) {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    onLayout(cb) {
      layoutSubs.add(cb);
      return () => void layoutSubs.delete(cb);
    },
    destroy() {
      clearTimeout(timer);
      ro?.disconnect();
      mo.disconnect();
      document.fonts?.removeEventListener("loadingdone", relayoutSoon);
      flow.removeEventListener("load", onMedia, true);
      flow.removeEventListener("error", onMedia, true);
      flow.style.columnWidth = "";
      flow.style.columnGap = "";
      flow.style.minHeight = "";
      flow.style.transform = "";
      flow.style.transition = "";
      subs.clear();
      layoutSubs.clear();
    },
  };
}
