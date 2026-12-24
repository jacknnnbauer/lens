// 书页外框：两边点击翻页、滚轮翻页、页脚（本章还剩几页、全书读到多少；移上去变成全书进度条）、书签丝带。
// 滚动模式下它不起作用，只把正文包着，这样切换读法时正文不用重排一遍。

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { tr } from "../../i18n";
import { formatDuration } from "../../weekly/layout";
import { NOTCH, wheelTurn, type WheelState } from "./pageInput";
import styles from "./PageStage.module.css";

interface Props {
  paged: boolean;
  /** 只有一篇文章，没有章节 */
  whole: boolean;
  /** 本章还剩几页；还没排好时为 null */
  left: number | null;
  /** 照自己的速度，这一章还要读几分钟；速度还没量出来为 null */
  minutes: number | null;
  /** 全书读到百分之几 */
  percent: number;
  onTurn: (dir: 1 | -1) => void;
  onSeek: (fraction: number) => void;
  bookmarked: boolean;
  onUnbookmark: () => void;
  /** 刚跳过来：页脚左边换成回去的入口 */
  back: { label: string; go: () => void } | null;
  stage: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}

/** 鼠标滚一格不管缩放多少都算一格；触控板照原样 */
function delta(e: WheelEvent): number {
  const raw = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY ?? 0;
  const notch = e.deltaMode !== 0 || (raw !== 0 && raw % 120 === 0);
  return notch ? Math.sign(e.deltaY) * Math.max(NOTCH, Math.abs(e.deltaY)) : e.deltaY;
}

export function PageStage({ paged, whole, left, minutes, percent, onTurn, onSeek, bookmarked, onUnbookmark, back, stage, children }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const turn = useRef(onTurn);
  turn.current = onTurn;
  const seek = useRef(onSeek);
  seek.current = onSeek;

  useEffect(() => {
    const el = wrap.current;
    if (!paged || !el) return;
    const state: WheelState = { sum: 0, last: 0, turnedAt: -1e9, locked: false };
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return; // 缩放
      const dir = wheelTurn(state, delta(e), e.timeStamp);
      if (dir) turn.current(dir);
    };
    el.addEventListener("wheel", onWheel, { passive: true });
    return () => el.removeEventListener("wheel", onWheel);
  }, [paged]);

  // 拖着时只变数字，松手才跳
  const slider = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  useEffect(() => {
    const el = slider.current;
    if (!el) return;
    const commit = () => {
      setDrag(null);
      seek.current(Number(el.value) / 1000);
    };
    el.addEventListener("change", commit);
    return () => el.removeEventListener("change", commit);
  }, [paged]);

  const shown = drag === null ? percent : Math.round(drag / 10);
  const rest =
    left === null ? "" : left > 0 ? (whole ? tr("全文还剩 {n} 页", { n: left }) : tr("本章还剩 {n} 页", { n: left })) : whole ? tr("全文最后一页") : tr("本章最后一页");
  return (
    <div ref={wrap} className={styles.wrap} data-paged={paged || undefined}>
      <div ref={stage} className={paged ? styles.stage : styles.wrap}>
        {paged && bookmarked && <button type="button" className={styles.ribbon} aria-label={tr("取消书签")} title={tr("取消书签")} onMouseDown={(e) => e.preventDefault()} onClick={onUnbookmark} />}
        <div className={paged ? styles.sheet : styles.wrap}>{children}</div>
        {paged && (
          <>
            <button type="button" tabIndex={-1} className={`${styles.edge} ${styles.prev}`} aria-label={tr("上一页")} onMouseDown={(e) => e.preventDefault()} onClick={() => onTurn(-1)} />
            <button type="button" tabIndex={-1} className={`${styles.edge} ${styles.next}`} aria-label={tr("下一页")} onMouseDown={(e) => e.preventDefault()} onClick={() => onTurn(1)} />
          </>
        )}
      </div>
      {paged && (
        <div className={styles.foot} data-back={back ? "" : undefined}>
          {back ? <BackTo {...back} className={styles.back} /> : <span>{left && minutes ? `${rest} · ${tr("约 {t}", { t: formatDuration(minutes * 60) })}` : rest}</span>}
          <input
            ref={slider}
            type="range"
            data-seek=""
            className={styles.seek}
            min={0}
            max={1000}
            value={drag ?? Math.round(percent * 10)}
            aria-label={tr("全书进度")}
            aria-valuetext={`${shown}%`}
            onChange={(e) => setDrag(Number(e.target.value))}
          />
          <span>{left === null ? "" : `${shown}%`}</span>
        </div>
      )}
    </div>
  );
}

/** 「← 回到 章名 · 位置」 */
export function BackTo({ label, go, className }: { label: string; go: () => void; className: string }) {
  return (
    <button type="button" className={className} title={`${tr("回到 {where}", { where: label })}（Alt+←）`} onMouseDown={(e) => e.preventDefault()} onClick={go}>
      {`← ${tr("回到 {where}", { where: label })}`}
    </button>
  );
}
