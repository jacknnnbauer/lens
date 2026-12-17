// 一本书的封面：有自带的就用，没有（或图坏了）就画一张。宽度由外面定，高宽比固定 3:2。

import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { bookUrl } from "../../dict-render/lensUrl";
import type { ArticleMeta } from "../../ipc/articles";
import { drawnCover, type CoverLayout } from "./drawnCover";
import styles from "./BookCover.module.css";

type CoverBook = Pick<ArticleMeta, "id" | "title" | "author" | "cover" | "art" | "artWords">;

const ZH = /[㐀-鿿豈-﫿]/;

/** 书名先用的字号（封面宽度的百分之几），放不下再一点点缩 */
const START: Record<CoverLayout, number> = { band: 15, slip: 13, type: 24, words: 14, picture: 13 };
/** 竖排题签的字号 */
const VERTICAL = 15;
/** 最小缩到这么大；还放不下就截掉，加省略号 */
const MIN = 5.5;

interface Fit {
  /** 封面宽度的百分之几 */
  size: number;
  text: string;
}

/** 同一本书同一种版式量一次就够：字号按封面宽度的比例存，封面大小变了照样合适 */
const fitted = new Map<string, Fit>();

/** 书名不从词中间断开：在一个看不见的副本上从大往小试，直到放得下 */
function measure(box: HTMLElement, sample: HTMLElement, start: number, vertical: boolean): Fit {
  const width = box.closest<HTMLElement>("[data-drawn]")?.clientWidth ?? 0;
  const full = sample.textContent ?? "";
  const probe = sample.cloneNode(true) as HTMLElement;
  probe.style.cssText = `position:absolute;left:0;top:0;visibility:hidden;${vertical ? "height:100%" : "width:100%"}`;
  box.append(probe);
  const over = () =>
    vertical
      ? probe.offsetWidth > box.clientWidth + 1 || probe.scrollHeight > box.clientHeight + 1
      : probe.offsetHeight > box.clientHeight + 1 || probe.scrollWidth > probe.clientWidth + 1;
  let size = start;
  for (;;) {
    probe.style.fontSize = `${(size * width) / 100}px`;
    if (!over() || size <= MIN) break;
    size = Math.max(MIN, size * 0.93);
  }
  let text = full;
  if (over()) {
    const cut = (n: number) => `${full.slice(0, n).replace(/[\s,;:·：，、]+$/u, "")}…`;
    let lo = 1;
    let hi = full.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      probe.textContent = cut(mid);
      if (over()) hi = mid - 1;
      else lo = mid;
    }
    text = cut(lo);
  }
  probe.remove();
  return { size, text };
}

function Title({ title, layout, zh }: { title: string; layout: CoverLayout; zh: boolean }) {
  const key = `${layout}|${title}`;
  const [fit, setFit] = useState<Fit | null>(() => fitted.get(key) ?? null);
  const box = useRef<HTMLSpanElement>(null);
  const text = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const known = fitted.get(key);
    if (known) {
      setFit(known);
      return;
    }
    setFit(null);
    let alive = true;
    // 字体到了再量；看不见（宽度是 0）就不量
    void document.fonts.ready.then(() => {
      if (!alive || !box.current || !text.current || box.current.clientWidth === 0) return;
      const vertical = zh && layout === "slip";
      const r = measure(box.current, text.current, vertical ? VERTICAL : START[layout] * (zh ? 0.9 : 1), vertical);
      fitted.set(key, r);
      setFit(r);
    });
    return () => {
      alive = false;
    };
  }, [key, layout, zh]);
  return (
    <span ref={box} className={styles.title}>
      <span ref={text} style={{ fontSize: `${fit?.size ?? MIN}cqw`, visibility: fit ? undefined : "hidden" }}>
        {fit?.text ?? title}
      </span>
    </span>
  );
}

/** 底纹的词：一遍铺不满，错开着重复 */
function pattern(words: string): string {
  const list = words.split(/\s+/).filter(Boolean);
  return Array.from({ length: 10 }, (_, i) => [...list.slice(i % list.length), ...list.slice(0, i % list.length)].join(" ")).join(" ");
}

/** `small`：很小的封面（列表、阅读时的左栏），不写字，只留颜色和图形 */
export function BookCover({ book, small = false }: { book: CoverBook; small?: boolean }) {
  const src = book.cover ? bookUrl(book.id, book.cover) : null;
  const art = book.art ? bookUrl(book.id, book.art) : null;
  const [broken, setBroken] = useState<string[]>([]);
  if (src && !broken.includes(src)) {
    return (
      <span className={styles.cover}>
        <img src={src} alt="" loading="lazy" draggable={false} onError={() => setBroken((b) => [...b, src])} />
      </span>
    );
  }
  const hasArt = !!art && !broken.includes(art);
  const { palette, layout } = drawnCover(book.title, { art: hasArt, words: !!book.artWords, small });
  const zh = ZH.test(book.title);
  const n = palette + 1;
  return (
    <span
      className={styles.cover}
      data-drawn=""
      data-layout={layout}
      data-zh={zh || undefined}
      style={{ "--cover-bg": `var(--cover-${n}-bg)`, "--cover-ink": `var(--cover-${n}-ink)`, "--cover-acc": `var(--cover-${n}-acc)` } as CSSProperties}
      aria-hidden="true"
    >
      {layout === "band" && <span className={styles.paper} />}
      {layout === "slip" && <span className={styles.label} />}
      {layout === "words" && (
        <>
          <span className={styles.words}>{pattern(book.artWords ?? "")}</span>
          <span className={styles.strip} />
        </>
      )}
      {layout === "picture" && art && (
        <span className={styles.pic}>
          <img src={art} alt="" loading="lazy" draggable={false} onError={() => setBroken((b) => [...b, art])} />
          <span className={styles.lines} />
        </span>
      )}
      {layout === "type" && <span className={styles.rule} />}
      {layout === "band" && <span className={styles.mark} />}
      {!small && <Title title={book.title} layout={layout} zh={zh} />}
      {!small && book.author && <span className={styles.author}>{book.author}</span>}
    </span>
  );
}
