// 用笔画画出来的一个字：拆成部件、标出和形近字不同的笔画、在田字格里写一遍。

import { useEffect, useId, useRef } from "react";
import type { HanGlyph } from "../ipc/lookup";
import { BOX, partShift, strokeTimes } from "./han";
import styles from "./HanRow.module.css";

const Frame = ({ children, className }: { children: React.ReactNode; className: string }) => (
  <svg className={className} viewBox={`0 0 ${BOX} ${BOX}`} aria-hidden="true">
    <g transform={`translate(0 ${BOX - 62}) scale(1 -1)`}>{children}</g>
  </svg>
);

/** 表读音的部件用正文色，表意思的用强调色；都表意思的只亮第一块 */
export function partTint(glyph: HanGlyph, i: number): boolean {
  const sound = glyph.parts.some((p) => p.gloss.startsWith("~"));
  return sound ? !glyph.parts[i].gloss.startsWith("~") : i === 0;
}

export function SplitGlyph({ glyph }: { glyph: HanGlyph }) {
  return (
    <Frame className={styles.glyph}>
      {glyph.parts.map((p, i) => (
        <g key={i} className={styles.part} data-tint={partTint(glyph, i) || undefined} style={{ "--to": partShift(glyph.layout, i, glyph.parts.length) } as React.CSSProperties}>
          {p.strokes.map((k) => (
            <path key={k} d={glyph.strokes[k]} />
          ))}
        </g>
      ))}
    </Frame>
  );
}

export function MarkedGlyph({ glyph, marks }: { glyph: HanGlyph; marks: number[] }) {
  return (
    <Frame className={styles.glyph}>
      {glyph.strokes.map((d, i) => (
        <path key={i} d={d} className={marks.includes(i) ? styles.differs : styles.dim} />
      ))}
    </Frame>
  );
}

/** 写一遍；写完停一会儿调用 onDone */
export function PenGlyph({ glyph, onDone }: { glyph: HanGlyph; onDone: () => void }) {
  const id = useId();
  const box = useRef<HTMLSpanElement>(null);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const times = strokeTimes(glyph.medians);
    const wait = 260;
    const anims = Array.from(box.current?.querySelectorAll<SVGPolylineElement>("polyline") ?? []).map((l, i) =>
      l.animate(
        [
          { strokeDashoffset: `${times[i].length + 1}`, opacity: 1 },
          { strokeDashoffset: "0", opacity: 1 },
        ],
        { duration: times[i].ms, delay: wait + times[i].delay, easing: "ease-in-out", fill: "forwards" },
      ),
    );
    const last = times[times.length - 1];
    const timer = setTimeout(() => done.current(), wait + (last ? last.delay + last.ms : 0) + 1000);
    return () => {
      clearTimeout(timer);
      for (const a of anims) a.cancel();
    };
  }, [glyph]);
  return (
    <span ref={box} className={styles.pad}>
      <Frame className={styles.pen}>
        {glyph.strokes.map((d, i) => (
          <path key={`g${i}`} d={d} className={styles.ghost} />
        ))}
        {glyph.strokes.map((d, i) => {
          const length = strokeTimes(glyph.medians)[i].length;
          return (
            <g key={i}>
              <clipPath id={`${id}${i}`}>
                <path d={d} />
              </clipPath>
              <polyline points={glyph.medians[i].join(" ")} clipPath={`url(#${id}${i})`} strokeDasharray={`${length + 1} ${length + 200}`} opacity={0} />
            </g>
          );
        })}
      </Frame>
    </span>
  );
}
