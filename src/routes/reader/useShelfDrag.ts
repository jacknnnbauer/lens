// 书架上把一本书拖到另一本上。用指针事件自己做：系统的拖放留给「把文件拖进窗口」。

import { useEffect, useRef, useState } from "react";
import type { ArticleMeta } from "../../ipc/articles";
import { dropOf, type Drop } from "./shelfDrop";

export interface ShelfDrag {
  book: ArticleMeta;
  x: number;
  y: number;
  width: number;
  target: string | null;
  drop: Drop | null;
}

/** 移动这么多像素才算拖，免得点一下手抖 */
const SLOP = 6;
/** 拖到离上下边这么近时跟着滚 */
const EDGE = 56;

function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) if (p.scrollHeight > p.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  return null;
}

export function useShelfDrag(onDrop: (book: ArticleMeta, drop: Drop) => void) {
  const [drag, setDrag] = useState<ShelfDrag | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const done = useRef(onDrop);
  done.current = onDrop;
  useEffect(() => () => stop.current?.(), []);

  const start = (book: ArticleMeta) => (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || e.pointerType === "touch") return;
    stop.current?.();
    const el = e.currentTarget;
    const from = { x: e.clientX, y: e.clientY };
    const scroller = scrollerOf(el);
    const width = el.getBoundingClientRect().width;
    let now: ShelfDrag | null = null;
    let frame = 0;

    const place = (x: number, y: number) => {
      const target = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-drop]")?.dataset.drop ?? null;
      now = { book, x, y, width, target, drop: dropOf(book, target) };
      setDrag(now);
    };
    const follow = () => {
      frame = requestAnimationFrame(follow);
      if (!now || !scroller) return;
      const r = scroller.getBoundingClientRect();
      const by = now.y < r.top + EDGE ? -10 : now.y > r.bottom - EDGE ? 10 : 0;
      const before = scroller.scrollTop;
      if (by) scroller.scrollTop += by;
      if (scroller.scrollTop !== before) place(now.x, now.y);
    };
    const move = (m: PointerEvent) => {
      if (!now) {
        if (Math.hypot(m.clientX - from.x, m.clientY - from.y) < SLOP) return;
        frame = requestAnimationFrame(follow);
      }
      m.preventDefault();
      place(m.clientX, m.clientY);
    };
    const end = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("blur", end);
      window.removeEventListener("keydown", key, true);
      stop.current = null;
      setDrag(null);
      if (!now) return;
      // 拖完松手浏览器还会补一次点击，别把书打开了
      const swallow = (c: MouseEvent) => {
        c.preventDefault();
        c.stopPropagation();
      };
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, true), 0);
    };
    const up = () => {
      const last = now;
      end();
      if (last?.drop) done.current(book, last.drop);
    };
    const key = (k: KeyboardEvent) => {
      if (k.key !== "Escape" || !now) return;
      k.preventDefault();
      k.stopPropagation();
      end();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", end);
    window.addEventListener("blur", end);
    window.addEventListener("keydown", key, true);
    stop.current = end;
  };

  return { drag, start };
}
