// 查词页的词头：搜索框和第一张卡片之间的一行大字，下面是音标。没有按钮，花样都在字上：
// 划过放大、停住拆词、点一下发音，滚出去以后由顶栏的小标签接着。

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { onSounded, playSound } from "../dict-render/sound";
import { type HeadwordInfo, headwordInfo } from "../ipc/lookup";
import type { Card } from "../stores/lookup";
import { useImmersive } from "../stores/immersive";
import { useSettings } from "../stores/settings";
import { motionReduced } from "../theme/motion";
import { scrollRoot, topInset } from "../windows/main/scroll";
import { titleBarStyle } from "../windows/main/titleBarStyle";
import { firstSound } from "./firstSound";
import { useFocusIn } from "./focusIn";
import { fitSize, isLatin, lensAt, partStarts, placeLabels, SIZE, splitGap, stressPlan } from "./logic";
import { useHeadwordAway } from "./store";
import styles from "./HeadwordRow.module.css";

/** 停住多久算「想看这个词怎么拆」 */
const DWELL_MS = 500;

const known = new Map<string, HeadwordInfo | null>();

/** 还没读到时为 undefined（先给音标留着位置，免得下面跳一下） */
function useInfo(word: string): HeadwordInfo | null | undefined {
  const [, refresh] = useState(0);
  useEffect(() => {
    if (known.has(word)) return;
    let alive = true;
    headwordInfo(word).then(
      (info) => {
        if (known.size > 200) known.clear();
        known.set(word, info);
        if (alive) refresh((n) => n + 1);
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [word]);
  return known.get(word);
}

interface Props {
  word: string;
  /** 确定的查询的编号（见 useFocusIn） */
  seq: number | null;
  cards: Card[];
}

export function HeadwordRow({ word: raw, seq, cards }: Props) {
  const word = useMemo(() => raw.normalize("NFC").trim(), [raw]);
  const latin = isLatin(word);
  const info = useInfo(latin ? word : "");
  const parts = info?.parts ?? [];
  const row = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLHeadingElement>(null);
  const probe = useRef<HTMLSpanElement>(null);
  const labels = useRef<HTMLSpanElement>(null);
  const letters = () => Array.from(head.current?.querySelectorAll<HTMLElement>("[data-l]") ?? []);
  useFocusIn(head, word, seq);

  // 字号按一行放得下来定；每个字母的宽度从连着写的样子量出来
  useLayoutEffect(() => {
    const [r, h, p] = [row.current, head.current, probe.current];
    if (!r || !h || !p) return;
    const measure = () => {
      const cs = getComputedStyle(r);
      const avail = r.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      if (avail <= 0) return;
      const size = fitSize(p.offsetWidth, avail);
      h.style.fontSize = `${size}px`;
      const text = p.firstChild;
      const spans = letters();
      if (!text || spans.length === 0) return;
      p.style.fontSize = `${size}px`;
      const range = document.createRange();
      const widths: number[] = [];
      let at = 0;
      for (const ch of word) {
        range.setStart(text, at);
        range.setEnd(text, (at += ch.length));
        if (ch !== " ") widths.push(range.getBoundingClientRect().width);
      }
      p.style.fontSize = `${SIZE}px`;
      spans.forEach((s, i) => {
        s.style.width = `${(widths[i] ?? 0) / size}em`;
      });
    };
    measure();
    // 换字体、字体加载完、窗口变宽变窄都会走到这里
    const ro = new ResizeObserver(measure);
    ro.observe(r);
    ro.observe(p);
    return () => ro.disconnect();
  }, [word]);

  // —— 动着是放大镜，停住是拆词 ——
  const hover = useRef({ timer: 0, open: false, quiet: false });
  const lens = (x: number | null, y = 0) => {
    const h = head.current;
    if (!h) return;
    const spans = letters();
    const off = x === null || motionReduced();
    const box = off ? null : h.getBoundingClientRect();
    // offsetLeft 不受放大影响，字母不会追着自己跑
    const spots = box ? spans.map((s) => ({ x: box.left + s.offsetLeft + s.offsetWidth / 2, top: box.top + s.offsetTop, h: s.offsetHeight })) : [];
    spans.forEach((s, i) => {
      const p = spots[i];
      const k = p && y >= p.top && y <= p.top + p.h ? lensAt((x ?? 0) - p.x) : 0;
      s.style.transform = k > 0 ? `translateY(${-4 * k}px) scale(${1 + 0.16 * k})` : "";
    });
  };
  const split = (open: boolean) => {
    const [r, l] = [row.current, labels.current];
    if (!r || !l || hover.current.open === open) return;
    const spans = letters();
    if (!open) {
      hover.current.open = false;
      delete r.dataset.split;
      for (const s of spans) s.style.marginLeft = "";
      return;
    }
    if (parts.length < 2) return;
    hover.current.open = true;
    const starts = partStarts(parts);
    const width = head.current?.offsetWidth ?? 0;
    const avail = l.clientWidth;
    const gap = splitGap(width, avail, parts.length);
    const centers = starts.map((from, i) => {
      const last = spans[(starts[i + 1] ?? spans.length) - 1];
      return (spans[from].offsetLeft + last.offsetLeft + last.offsetWidth) / 2 + gap * i;
    });
    const tags = Array.from(l.children) as HTMLElement[];
    const at = placeLabels(centers, tags.map((t) => t.offsetWidth), avail);
    tags.forEach((t, i) => {
      t.style.left = `${at[i]}px`;
    });
    starts.forEach((from, i) => {
      if (i > 0) spans[from].style.marginLeft = `${gap}px`;
    });
    r.dataset.split = "";
  };
  const rest = () => {
    clearTimeout(hover.current.timer);
    lens(null);
    split(false);
  };
  const onMove = (e: React.PointerEvent) => {
    const s = hover.current;
    if (s.open || s.quiet || e.buttons) return;
    lens(e.clientX, e.clientY);
    clearTimeout(s.timer);
    if (parts.length < 2) return;
    s.timer = window.setTimeout(() => {
      lens(null);
      split(true);
    }, DWELL_MS);
  };
  const onLeave = () => {
    rest();
    hover.current.quiet = false;
  };
  useEffect(() => {
    rest();
    return () => clearTimeout(hover.current.timer);
  }, [word]);

  // —— 读音 ——
  const bounce = (seconds: number | null) => {
    if (!info || motionReduced() || !head.current?.offsetParent) return;
    const spans = letters();
    const ink = getComputedStyle(head.current);
    const accent = ink.getPropertyValue("--accent").trim() || ink.color;
    rest();
    for (const beat of stressPlan(info.syllables, info.stress, seconds)) {
      for (const s of spans.slice(beat.from, beat.to)) {
        for (const a of s.getAnimations()) if (a.id === "stress") a.cancel();
        s.animate(
          [
            { transform: "none", color: ink.color },
            { transform: `translateY(${-beat.lift}px)`, color: beat.main ? accent : ink.color, offset: 0.4 },
            { transform: "none", color: ink.color },
          ],
          { id: "stress", duration: beat.ms * 1.4, delay: beat.delay, easing: "ease-in-out" },
        );
      }
    }
  };
  const bounceRef = useRef(bounce);
  bounceRef.current = bounce;
  useEffect(() => onSounded((s) => bounceRef.current(s)), []);
  const onClick = (e: React.MouseEvent) => {
    // 拖选、双击选中是要复制，不出声
    if (e.detail > 1 || !(window.getSelection()?.isCollapsed ?? true)) return;
    rest();
    hover.current.quiet = true;
    const url = firstSound(cards);
    if (!url) bounce(null);
    else void playSound(url).then((ok) => ok || bounceRef.current(null));
  };

  // —— 滚出去：交给顶栏 ——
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
  }, [word, bar, immersive]);

  const showUnder = latin && (info === undefined || !!info?.ipa || parts.length > 1);
  return (
    <div ref={row} className={styles.row} data-ui="headword" data-no-rise="">
      <h1
        ref={head}
        className={styles.word}
        data-latin={latin || undefined}
        aria-label={word}
        onPointerMove={latin ? onMove : undefined}
        onPointerLeave={latin ? onLeave : undefined}
        onClick={latin ? onClick : undefined}
      >
        {latin
          ? word.split(" ").map((g, i) => (
              <Fragment key={i}>
                {i > 0 && " "}
                <span className={styles.group} aria-hidden="true">
                  {[...g].map((c, k) => (
                    <span key={k} className={styles.letter} data-l="">
                      {c}
                    </span>
                  ))}
                </span>
              </Fragment>
            ))
          : word}
      </h1>
      <div className={styles.clip} aria-hidden="true">
        <span ref={probe} className={`${styles.word} ${styles.probe}`} style={{ fontSize: SIZE, maxWidth: "none" }}>
          {word}
        </span>
      </div>
      {showUnder && (
        <div className={styles.under}>
          <span className={styles.ipa}>{info?.ipa ? `/${info.ipa}/` : ""}</span>
          <span ref={labels} className={styles.parts} aria-hidden="true">
            {parts.map((p, i) => (
              <span key={i}>{p.gloss}</span>
            ))}
          </span>
        </div>
      )}
    </div>
  );
}
