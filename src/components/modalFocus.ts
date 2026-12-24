// 自己画的弹窗（不是 <dialog>）：打开时把键盘焦点收进来，Tab 只在里面转，关掉后还给原来的地方。

import { useEffect, type RefObject } from "react";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function holdFocus(box: HTMLElement, first: HTMLElement = box): () => void {
  const from = document.activeElement;
  if (!box.contains(from)) {
    if (first === box) box.tabIndex = -1;
    first.focus({ preventScroll: true });
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Tab") return;
    const list = Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !el.closest("[hidden]"));
    if (list.length === 0) return e.preventDefault();
    const [head, tail] = [list[0], list[list.length - 1]];
    const now = document.activeElement;
    const out = now === box || !box.contains(now);
    if (e.shiftKey ? out || now === head : out || now === tail) {
      e.preventDefault();
      (e.shiftKey ? tail : head).focus();
    }
  };
  document.addEventListener("keydown", onKey, true);
  return () => {
    document.removeEventListener("keydown", onKey, true);
    if (from instanceof HTMLElement && from.isConnected && !box.contains(from)) from.focus({ preventScroll: true });
  };
}

/** open：弹窗现在是不是开着（一直开着的不用传） */
export function useModalFocus(box: RefObject<HTMLElement | null>, open = true, first?: RefObject<HTMLElement | null>) {
  useEffect(() => (open && box.current ? holdFocus(box.current, first?.current ?? undefined) : undefined), [box, open, first]);
}
