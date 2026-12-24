// 点注号：注释在旁边弹出，书页不动。外框和摆放跟词旁卡片一样；里面的词可以点着查。
// 收起：点别处、Esc、翻页、滚动正文。查词卡片从它里面弹出来时，先收卡片再收它。

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { tr } from "../../i18n";
import { WORD_CLASS, wrapWords } from "./markdown";
import { placeCard, type Box } from "./placeCard";
import styles from "./NotePop.module.css";
import prose from "./ReaderPage.module.css";

const WIDTH = 460;

export interface NoteState {
  /** 洗过的 HTML */
  html: string;
  /** 注号和书页在屏幕上的位置 */
  at: Box;
  area: Box;
  /** 点的那个链接；再点一次就收起 */
  from: Element;
  /** 注释里的链接点了去哪 */
  onLink: (a: HTMLAnchorElement) => void;
}

interface Props {
  note: NoteState;
  onPick: (word: string, range: Range) => void;
  onClose: (by?: Element | null) => void;
}

export function NotePop({ note, onPick, onClose }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number; maxHeight: number } | null>(null);
  const width = Math.min(WIDTH, note.area.right - note.area.left - 16);

  // 先照内容排出来量高，再决定放上面还是下面：都在画出来之前做完
  useLayoutEffect(() => {
    const el = text.current;
    const outer = box.current;
    if (!el || !outer) return;
    el.innerHTML = note.html;
    wrapWords(el);
    outer.style.maxHeight = "none";
    const maxHeight = Math.round((note.area.bottom - note.area.top) / 2);
    const p = placeCard(note.at, note.area, { width, maxHeight, height: outer.offsetHeight });
    outer.style.maxHeight = "";
    setPlace(p);
  }, [note, width]);

  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
    };
    const down = (e: MouseEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (t && (box.current?.contains(t) || t.closest("[data-word-card]"))) return;
      close.current(t);
    };
    const scroll = (e: Event) => {
      if (e.target instanceof Node && e.target.contains(note.from)) close.current();
    };
    const resize = () => close.current();
    window.addEventListener("keydown", key);
    window.addEventListener("mousedown", down, true);
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("mousedown", down, true);
      window.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", resize);
    };
  }, [note]);

  const onClick = (e: React.MouseEvent) => {
    const t = e.target as HTMLElement;
    const a = t.closest("a");
    if (a) {
      e.preventDefault();
      note.onLink(a);
      return;
    }
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) return;
    const w = t.closest<HTMLElement>(`.${WORD_CLASS}`);
    if (!w?.textContent) return;
    const r = document.createRange();
    r.selectNodeContents(w);
    onPick(w.textContent, r);
  };

  return createPortal(
    <div ref={box} className={styles.pop} role="dialog" aria-label={tr("注释")} style={place ? { left: place.left, top: place.top, width, maxHeight: place.maxHeight } : { left: 0, top: 0, width, visibility: "hidden" }}>
      <div ref={text} lang="en" data-reader="" className={`${prose.prose} ${styles.text}`} onClick={onClick} />
    </div>,
    document.body,
  );
}
