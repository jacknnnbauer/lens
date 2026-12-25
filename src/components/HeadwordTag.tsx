// 顶栏中间的小标签：查词页往下滚、词头看不见了以后，说明现在看的是哪个词。点它滑回顶部，按住拖照样移动窗口。

import { getCurrentWindow } from "@tauri-apps/api/window";
import { useRef } from "react";
import { useHeadwordAway } from "../headword/store";
import { tr } from "../i18n";
import { useRoute } from "../stores/route";
import { useSettings } from "../stores/settings";
import { scrollToTop } from "../windows/main/scroll";
import styles from "./HeadwordTag.module.css";

const DRAG_PX = 4;

export function HeadwordTag() {
  const { word, away } = useHeadwordAway();
  const on = useSettings((s) => s.settings?.layout.headwordTag) ?? true;
  const shown = useRoute((s) => s.page) === "lookup" && away;
  const press = useRef<{ x: number; y: number } | null>(null);
  if (!word || !on) return null;
  return (
    <button
      type="button"
      className={styles.tag}
      data-shown={shown || undefined}
      tabIndex={shown ? 0 : -1}
      aria-hidden={!shown}
      aria-label={tr("{w}，回到顶部", { w: word })}
      onPointerDown={(e) => {
        press.current = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
      }}
      onPointerMove={(e) => {
        const p = press.current;
        if (!p || !(e.buttons & 1) || Math.hypot(e.clientX - p.x, e.clientY - p.y) < DRAG_PX) return;
        press.current = null;
        void getCurrentWindow().startDragging();
      }}
      onClick={() => scrollToTop()}
    >
      {word}
    </button>
  );
}
