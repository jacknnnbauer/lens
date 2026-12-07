// 主窗口的滚动容器在自绘标题栏下方（不是 document），需要滚动的地方都通过这里拿。

import { useEffect, useState } from "react";

export const SCROLL_ID = "lens-scroll";

export function scrollRoot(): HTMLElement {
  return document.getElementById(SCROLL_ID) ?? (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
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
