// 阅读视图：读到哪、跳到哪、翻一页。滚动和翻页各有一份实现，进度、书签、批注、目录只认这个接口。

import { motionReduced } from "../../theme/motion";
import { scrollRoot, viewTop } from "../../windows/main/scroll";
import type { WordIndex } from "./markdown";
import { currentPos, readPos, scrollToPos, spanAt } from "./position";

export interface GoOptions {
  /** 滑过去（开了「减少动画」时仍直接到位） */
  animate?: boolean;
  /** 放在屏幕中间；默认放在顶上。翻页时都是翻到它所在的那一页 */
  middle?: boolean;
}

export interface ReadView {
  /** 现在读到哪（本章纯文本的 0–1） */
  pos(): number;
  goPos(pos: number): void;
  /** 到这个元素，或这一段文字（搜索命中） */
  goEl(el: Element | Range, opts?: GoOptions): void;
  /** 本章开头 / 结尾 */
  goEdge(edge: "start" | "end"): void;
  /** 翻一页；"edge" = 已经在本章尽头，由外面换章 */
  turn(dir: 1 | -1): "moved" | "edge";
  /** 目录锚点是不是已经读到 */
  passed(el: Element): boolean;
  /** 屏幕上第一段看得见的原文 */
  visibleText(): string;
  /** 这一屏的起止位置（0–1）；止 = 下一屏第一个词，到本章末尾为 1 */
  span(): [number, number];
  /** 已经显示到第几页、本章一共几页；滚动时为 null */
  pages(): { shown: number; total: number } | null;
  /** 位置变了就通知：read = 自己读过去的，jump = 跳过去的 */
  subscribe(cb: (why: "read" | "jump") => void): () => void;
  destroy(): void;
  // 下面几个只有翻页视图有
  /** 正文、窗口大小或字号变了：重新分页，留在原来的地方 */
  relayout?(): void;
  /** 重排时以这个元素为准，直到自己翻页 */
  hold?(el: Element): void;
  /** 离屏幕上这一点最近的词；after = 这一点在它后面 */
  wordNear?(x: number, y: number): { word: Element; after: boolean } | null;
  /** 已经翻到本章最后一屏 */
  atEnd?(): boolean;
  /** 自己重新分了页（页数可能变了） */
  onLayout?(cb: () => void): () => void;
}

/** 停下来这么久才算读到新位置 */
const SETTLE_MS = 600;
const BLOCKS = "p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, td";

export const squash = (el: HTMLElement) => (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();

/** 第一段 seen 的原文；一段都没有时用整章的 */
export function firstText(body: HTMLElement, seen: (el: HTMLElement) => boolean): string {
  for (const el of Array.from(body.querySelectorAll<HTMLElement>(BLOCKS))) {
    const text = seen(el) ? squash(el) : "";
    if (text) return text;
  }
  return squash(body);
}

/** 跳过去以后再对准几帧：长章节屏幕外的段落先按估计的高度占位，露出来换成真的高度时正文会被顶走 */
const STICK_FRAMES = 8;
/** 目标在几屏以内才滑过去 */
const GLIDE_SCREENS = 2;

/** 正文露出来的上沿：顶栏一直吸在上面，跳过去的地方要在它下面留一点空 */
const cover = () => viewTop() + (document.querySelector<HTMLElement>("[data-reader-bar]")?.offsetHeight ?? 0) + 8;

export function scrollView(body: HTMLElement, index: () => WordIndex | null): ReadView {
  const root = scrollRoot();
  const subs = new Set<(why: "read" | "jump") => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let jumped = false;
  const onScroll = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (root.scrollHeight <= root.clientHeight) return;
      last = here();
      const why = jumped ? "jump" : "read";
      jumped = false;
      for (const cb of subs) cb(why);
    }, SETTLE_MS);
  };
  root.addEventListener("scroll", onScroll, { passive: true });
  let frame = 0;
  const unstick = () => cancelAnimationFrame(frame);
  const stick = (go: () => void) => {
    unstick();
    go();
    let left = STICK_FRAMES;
    const again = () => {
      go();
      if (--left > 0) frame = requestAnimationFrame(again);
    };
    frame = requestAnimationFrame(again);
  };
  // 自己动手滚了就不再对准
  root.addEventListener("wheel", unstick, { passive: true });
  root.addEventListener("pointerdown", unstick, { passive: true });
  /** 字号、行距、字体写在 <html> 上：改了以后正文变长变短，回到原来的词上 */
  let last = 0;
  /**
   * 跳过去、改字号后对准的那个词：对准的是这个词，但它常在一行中间，按「屏幕顶上第一个词」算会退到行首，
   * 来回改几次字号就一点点往回漂。它还在顶上那一行时，读到哪就还算它
   */
  let held: number | null = null;
  const here = () => {
    const ix = index();
    if (held !== null && ix) {
      const r = spanAt(ix.spans, held, ix.plain.length)?.getBoundingClientRect();
      const c = cover();
      if (r && r.top > c - r.height && r.top < c + r.height) return held;
    }
    held = null;
    return currentPos(ix, root, cover());
  };
  const look = () => document.documentElement.style.cssText.match(/--reader-[^;]+/g)?.join() ?? "";
  let was = look();
  const mo = new MutationObserver(() => {
    const now = look();
    if (now === was) return;
    was = now;
    const to = last;
    held = to > 0 ? to : null;
    if (to > 0) stick(() => scrollToPos(index(), root, to, cover()));
  });
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
  /** 跳过去；本来就在那里、没滚动时不留下记号（否则下一次自己往下读会被当成跳转） */
  const jump = (go: () => void, smooth = false) => {
    const top = root.scrollTop;
    go();
    if (smooth || root.scrollTop !== top) jumped = true;
  };
  return {
    pos: here,
    goPos(pos) {
      last = pos;
      held = pos > 0 ? pos : null;
      jump(() => stick(() => scrollToPos(index(), root, pos, cover())));
    },
    goEl(el, { animate = false, middle = false } = {}) {
      const off = () => {
        const r = el.getBoundingClientRect();
        return r.top - (middle ? root.getBoundingClientRect().top + (root.clientHeight - r.height) / 2 : cover());
      };
      const go = (behavior: ScrollBehavior) => root.scrollTo({ top: root.scrollTop + off(), behavior });
      // 远处的段落高度是估计的，滑过去会停偏：近的才滑，远的直接到、再对准
      const smooth = animate && !motionReduced() && Math.abs(off()) <= root.clientHeight * GLIDE_SCREENS;
      jump(() => {
        if (smooth) {
          unstick();
          go("smooth");
        } else stick(() => go("auto"));
      }, smooth);
    },
    goEdge(edge) {
      unstick();
      jump(() => root.scrollTo({ top: edge === "start" ? 0 : root.scrollHeight }));
    },
    turn(dir) {
      unstick();
      const top = root.scrollTop;
      root.scrollBy({ top: dir * root.clientHeight * 0.9 });
      return root.scrollTop === top ? "edge" : "moved";
    },
    passed(el) {
      const view = root.getBoundingClientRect();
      return el.getBoundingClientRect().top <= view.top + Math.max(80, (root.clientHeight || view.height) / 3);
    },
    visibleText() {
      const top = cover();
      return firstText(body, (el) => el.getBoundingClientRect().bottom > top);
    },
    span() {
      const ix = index();
      const from = currentPos(ix, root, cover());
      return [from, ix ? Math.max(from, readPos(ix.spans, ix.plain.length, root.getBoundingClientRect().bottom)) : 1];
    },
    pages: () => null,
    subscribe(cb) {
      subs.add(cb);
      return () => {
        subs.delete(cb);
        // 换章、换书时丢掉还没到点的通知：那时正文和位置可能对不上
        if (subs.size === 0) clearTimeout(timer);
      };
    },
    destroy() {
      clearTimeout(timer);
      mo.disconnect();
      unstick();
      root.removeEventListener("wheel", unstick);
      root.removeEventListener("pointerdown", unstick);
      root.removeEventListener("scroll", onScroll);
      subs.clear();
    },
  };
}
