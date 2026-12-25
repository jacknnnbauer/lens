import { type RefObject, useEffect } from "react";
import { useImmersive } from "../stores/immersive";
import { useSettings } from "../stores/settings";
import { scrollRoot, topInset } from "../windows/main/scroll";
import { titleBarStyle } from "../windows/main/titleBarStyle";
import { useHeadwordAway } from "./store";

/** 词头滚出去：交给顶栏的小标签 */
export function useAway(head: RefObject<HTMLElement | null>, word: string): void {
  const bar = titleBarStyle(useSettings((s) => s.settings?.layout));
  const immersive = useImmersive((s) => s.on);
  useEffect(() => {
    const el = head.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => useHeadwordAway.setState({ word, away: !e.isIntersecting && e.boundingClientRect.height > 0 && e.boundingClientRect.bottom <= (e.rootBounds?.top ?? 0) + 1 }),
      { root: scrollRoot(), rootMargin: `-${Math.round(topInset())}px 0px 0px 0px` },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      useHeadwordAway.setState({ away: false });
    };
  }, [head, word, bar, immersive]);
}
