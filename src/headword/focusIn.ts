// 对焦：确定查了一个词，词头从虚到实。边打字边出的结果不播，同一个词再查也不重播。

import { type RefObject, useLayoutEffect, useRef } from "react";
import { motionReduced } from "../theme/motion";

/** seq：这次确定的查询的编号；还没有结果、或者只是边打边查时传 null */
export function useFocusIn(el: RefObject<HTMLElement | null>, word: string, seq: number | null): void {
  const last = useRef<{ word: string; seq: number } | null>(null);
  useLayoutEffect(() => {
    if (seq === null || !word || last.current?.seq === seq) return;
    const same = last.current?.word === word;
    last.current = { word, seq };
    if (same || !el.current || motionReduced()) return;
    el.current.animate(
      [
        { filter: "blur(8px)", opacity: 0.25, letterSpacing: "0.06em" },
        { filter: "blur(0)", opacity: 1, letterSpacing: "0" },
      ],
      { duration: 380, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" },
    );
  }, [el, word, seq]);
}
