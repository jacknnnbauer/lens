// 主窗口的滚动容器在自绘标题栏下方（不是 document），需要滚动的地方都通过这里拿。

import { useEffect, useState } from "react";
import { motionReduced } from "../../theme/motion";

export const SCROLL_ID = "lens-scroll";

export function scrollRoot(): HTMLElement {
  return document.getElementById(SCROLL_ID) ?? (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

const GLIDE_MS = 280;

/** 滑回顶部途中的位置：k 从 0 到 1，先快后慢 */
export function glideTop(from: number, k: number): number {
  return from * (1 - k) ** 3;
}

let glide = 0;

/** 滑回页面顶部。页面很长时先跳到离顶部一屏半的地方，只滑最后这段；途中滚轮或按下鼠标就停手 */
export function scrollToTop(): void {
  const root = scrollRoot();
  const id = ++glide;
  if (motionReduced() || root.scrollTop <= 0) {
    root.scrollTop = 0;
    return;
  }
  const from = Math.min(root.scrollTop, root.clientHeight * 1.5);
  const stop = () => {
    if (id === glide) glide++;
  };
  const opts = { once: true, passive: true };
  root.addEventListener("wheel", stop, opts);
  root.addEventListener("pointerdown", stop, opts);
  let start: number | null = null;
  const step = (now: number) => {
    start ??= now;
    const k = Math.min(1, (now - start) / GLIDE_MS);
    if (id === glide) root.scrollTop = glideTop(from, k);
    if (id === glide && k < 1) {
      requestAnimationFrame(step);
      return;
    }
    root.removeEventListener("wheel", stop);
    root.removeEventListener("pointerdown", stop);
  };
  requestAnimationFrame(step);
}

/** 主滚动区竖向滚动条占的宽度（没有滚动条或浮动滚动条时为 0）；内容高度或窗口大小变了跟着变 */
export function useScrollbarWidth(): number {
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = document.getElementById(SCROLL_ID);
    if (!el) return;
    const measure = () => setW(el.offsetWidth - el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, []);
  return w;
}

/** 标题栏（和沉浸模式的悬停区）浮在内容上时，主滚动区上沿被盖住的高度；不浮时为 0 */
export function topInset(): number {
  const el = document.getElementById(SCROLL_ID);
  return el ? parseFloat(getComputedStyle(el).scrollPaddingTop) || 0 : 0;
}

/** 内容露出来的上沿（视口坐标）：滚动区上沿 + 被标题栏盖住的高度 */
export function viewTop(): number {
  const el = document.getElementById(SCROLL_ID);
  return (el?.getBoundingClientRect().top ?? 0) + topInset();
}

// 按下去就是在操作内容的东西：词典卡片、按钮、链接、输入框、可聚焦的元素
const CONTENT = "article, button, a, input, textarea, select, label, summary, iframe, svg, [contenteditable], [role], [tabindex]:not([tabindex='-1'])";

function painted(el: Element): boolean {
  const cs = getComputedStyle(el);
  const bg = cs.backgroundColor;
  const hasBg = !!bg && bg !== "transparent" && !/rgba\([^)]*,\s*0\)$/.test(bg);
  const hasBorder = ["Top", "Right", "Bottom", "Left"].some((s) => parseFloat(cs.getPropertyValue(`border-${s.toLowerCase()}-width`)) > 0 && cs.getPropertyValue(`border-${s.toLowerCase()}-style`) !== "none");
  return hasBg || hasBorder || (cs.backgroundImage !== "" && cs.backgroundImage !== "none");
}

/** 标题栏浮在内容上时，顶上那条里按在这里能不能拖窗口：只有页面空隙（卡片之间、两边的空白）能拖，
 *  卡片、面板、按钮、文字照常操作。从按下的元素往上找到滚动区为止，碰到「内容」就不是空隙 */
export function isDragGap(target: Element | null): boolean {
  if (!target) return false;
  const stop = document.getElementById(SCROLL_ID);
  for (let el: Element | null = target; el && el !== stop; el = el.parentElement) {
    if (el.matches(CONTENT) || painted(el)) return false;
    if (Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim())) return false;
  }
  return true;
}
