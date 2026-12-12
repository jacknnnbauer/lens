// 一本书的封面：有自带的就用，没有（或图坏了）就画一张。宽度由外面定，高宽比固定 3:2。

import { useState, type CSSProperties, type ReactNode } from "react";
import { bookUrl } from "../../dict-render/lensUrl";
import type { ArticleMeta } from "../../ipc/articles";
import { drawnCover } from "./drawnCover";
import styles from "./BookCover.module.css";

/** 这个码位往后是中日文 */
const CJK = String.fromCodePoint(0x2e80);

// 画在 200 × 300 的版面下半部，书名在上半部
const MOTIFS: ReactNode[] = [
  // 落日
  <g key="sun">
    {[92, 70, 48, 26].map((r) => (
      <circle key={r} cx="100" cy="226" r={r} />
    ))}
    <circle cx="100" cy="226" r="10" fill="currentColor" />
  </g>,
  // 水波
  <g key="waves">
    {[176, 198, 220, 242, 264].map((y) => (
      <path key={y} d={`M0 ${y} q 16.7 -16 33.3 0 t 33.3 0 t 33.3 0 t 33.3 0 t 33.3 0 t 33.3 0`} />
    ))}
  </g>,
  // 山
  <g key="hills">
    <path d="M-10 290 L62 176 L134 290 Z" />
    <path d="M70 290 L138 206 L210 290 Z" fill="currentColor" fillOpacity="0.28" />
    <circle cx="152" cy="176" r="14" fill="currentColor" />
  </g>,
  // 拱门
  <g key="arches">
    {[78, 58, 38, 18].map((r) => (
      <path key={r} d={`M${100 - r} 300 V${236} a${r} ${r} 0 0 1 ${2 * r} 0 V300`} />
    ))}
  </g>,
  // 点阵
  <g key="dots" fill="currentColor" stroke="none">
    {[0, 1, 2, 3, 4].flatMap((row) => [0, 1, 2, 3, 4, 5].map((col) => <circle key={`${row}-${col}`} cx={25 + col * 30} cy={170 + row * 26} r={2 + ((row * 2 + col * 3) % 5) * 1.6} />))}
  </g>,
  // 斜纹
  <g key="slant">
    {[0, 1, 2, 3, 4, 5, 6].map((i) => (
      <path key={i} d={`M${-60 + i * 44} 300 L${40 + i * 44} 160`} strokeWidth={i % 2 ? 2 : 9} />
    ))}
  </g>,
];

export function BookCover({ book }: { book: Pick<ArticleMeta, "id" | "title" | "author" | "cover"> }) {
  const src = book.cover ? bookUrl(book.id, book.cover) : null;
  const [broken, setBroken] = useState<string | null>(null);
  if (src && broken !== src) {
    return (
      <span className={styles.cover}>
        <img src={src} alt="" loading="lazy" draggable={false} onError={() => setBroken(src)} />
      </span>
    );
  }
  const { palette, motif } = drawnCover(book.title);
  // 中日文一个字占两格；西文的词不拆开，所以还要看最长的词
  const len = [...book.title].reduce((n, ch) => n + (ch > CJK ? 2 : 1), 0);
  const word = Math.max(0, ...(book.title.match(/[\p{L}\p{N}'’]+/gu) ?? []).map((w) => (w > CJK ? 0 : w.length)));
  return (
    <span
      className={styles.cover}
      data-drawn=""
      data-size={len > 48 || word > 13 ? "s" : len > 24 || word > 10 ? "m" : "l"}
      style={{ "--cover-bg": `var(--cover-${palette + 1}-bg)`, "--cover-ink": `var(--cover-${palette + 1}-ink)` } as CSSProperties}
      aria-hidden="true"
    >
      <svg viewBox="0 0 200 300" fill="none" stroke="currentColor" strokeWidth="2.5">
        {MOTIFS[motif]}
      </svg>
      <span className={styles.title}>{book.title}</span>
      {book.author && <span className={styles.author}>{book.author}</span>}
    </span>
  );
}
