// 阅读周报、月报窗口：画好的卡片预览，左右翻、换一句金句、存成图片 / 复制图片。
// 谁都能打开它：useWeekly.getState().show(week)（书库顶上那一行、每周第一次的提示）。

import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { useModalFocus } from "../components/modalFocus";
import { copyCanvas, saveCanvas } from "../export/canvasImage";
import { tr } from "../i18n";
import { listArticles } from "../ipc/articles";
import { monthReport, weeklyReport, type WeeklyReport } from "../ipc/weekly";
import { toast } from "../stores/toast";
import { coverPainter } from "./coverArt";
import { canvasMeasure, drawCard } from "./drawCard";
import { H, layoutCard, W } from "./layout";
import { monthOf, monthTitle, shiftMonth, type Month } from "./month";
import { drawMonth, layoutMonth } from "./monthCard";
import { shiftWeek, weekOf, type Week } from "./week";
import styles from "./WeeklyDialog.module.css";

/** 看的是哪一周，或者哪一个月 */
export type Period = { unit: "week"; week: Week } | { unit: "month"; month: Month };

export const useWeekly = create<{ period: Period | null; show: (w: Week) => void; showMonth: (m: Month) => void; close: () => void }>((set) => ({
  period: null,
  show: (week) => set({ period: { unit: "week", week } }),
  showMonth: (month) => set({ period: { unit: "month", month } }),
  close: () => set({ period: null }),
}));

/** 这份周报有没有能画的东西 */
export function hasContent(r: WeeklyReport): boolean {
  return r.readSeconds >= 60 || !!r.vocab || r.newWords > 0 || r.quotes.length > 0;
}

/** 换成月：这一周过了大半的那个月；换回周：那个月的最后一周（这个月就是本周） */
const monthFor = (w: Week, now: Date) => monthOf(w.fromMs === weekOf(now).fromMs ? now : new Date(w.start.getFullYear(), w.start.getMonth(), w.start.getDate() + 3));
const weekFor = (m: Month, now: Date) => weekOf(new Date(Math.min(now.getTime(), m.toMs - 1)));

/** 画卡片要的都备齐了：画哪张、多高 */
interface Card {
  height: number;
  draw: (ctx: CanvasRenderingContext2D) => void;
}

const context = (el: HTMLCanvasElement) => el.getContext("2d");

export function WeeklyDialog() {
  const period = useWeekly((s) => s.period);
  const { show, showMonth, close } = useWeekly.getState();
  const [report, setReport] = useState<WeeklyReport | null>(null);
  const [card, setCard] = useState<Card | "empty" | null>(null);
  const [quote, setQuote] = useState(0);
  const [drawn, setDrawn] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const now = new Date();
  const week = period?.unit === "week" ? period.week : null;
  const month = period?.unit === "month" ? period.month : null;

  useEffect(() => {
    setReport(null);
    setCard(null);
    setDrawn(false);
    setQuote(0);
    if (!week && !month) return;
    let alive = true;
    const ready = async () => {
      if (week) {
        const r = await weeklyReport(week);
        if (alive) setReport(r);
        return;
      }
      if (!month) return;
      const [r, articles] = await Promise.all([monthReport(month), listArticles(), document.fonts.ready]);
      const ctx = context(document.createElement("canvas"));
      const layout = ctx && layoutMonth(month, r, articles, canvasMeasure(ctx));
      if (!layout) return alive && setCard("empty");
      const books = new Map([...layout.cells, ...layout.rows].flatMap((x) => (x.book ? [[x.book.id, x.book] as const] : [])));
      const cover = await coverPainter([...books.values()]);
      if (alive) setCard({ height: layout.height, draw: (c) => drawMonth(c, layout, cover) });
    };
    ready().catch((e) => alive && toast(String(e)));
    return () => {
      alive = false;
    };
  }, [week, month]);

  // 周报：换一句金句要重新排（等字体加载好，免得第一次画出来是替代字体）
  useEffect(() => {
    if (!week || !report) return;
    let alive = true;
    void document.fonts.ready.then(() => {
      const ctx = context(document.createElement("canvas"));
      if (!alive || !ctx) return;
      const layout = hasContent(report) ? layoutCard(report, quote, canvasMeasure(ctx), week.fromDay) : null;
      setCard(layout ? { height: layout.height, draw: (c) => drawCard(c, layout, week) } : "empty");
    });
    return () => {
      alive = false;
    };
  }, [week, report, quote]);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el && context(el);
    if (!card || card === "empty" || !ctx) return;
    // 改尺寸会清空画布、重置状态，所以先改再画
    el.height = card.height;
    card.draw(ctx);
    setDrawn(true);
  }, [card]);

  const latest = week ? week.fromMs >= weekOf(now).fromMs : !!month && month.fromMs >= monthOf(now).fromMs;
  const move = (n: 1 | -1) => {
    if (n > 0 && latest) return;
    if (week) show(shiftWeek(week, n));
    else if (month) showMonth(shiftMonth(month, n));
  };
  const act = useRef({ move, close });
  act.current = { move, close };
  const open = period !== null;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") act.current.close();
      else if (e.key === "ArrowLeft") act.current.move(-1);
      else if (e.key === "ArrowRight") act.current.move(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const box = useRef<HTMLDivElement>(null);
  useModalFocus(box, open);

  if (!period) return null;
  const md = (d: Date) => `${d.getMonth() + 1}.${d.getDate()}`;
  const [name, prev, prevTip, next, nextTip] = week
    ? [tr("阅读周报"), tr("上一周"), tr("上一周（←）"), tr("下一周"), tr("下一周（→）")]
    : [tr("阅读月报"), tr("上一月"), tr("上一月（←）"), tr("下一月"), tr("下一月（→）")];
  const save = (el: HTMLCanvasElement) =>
    week
      ? saveCanvas(el, `Lens 周报 ${week.year}-W${String(week.week).padStart(2, "0")}.png`, tr("已保存周报图片"))
      : month && saveCanvas(el, `Lens 月报 ${month.fromDay.slice(0, 7)}.png`, tr("已保存月报图片"));

  return (
    <div className={styles.backdrop} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div ref={box} className={styles.dialog} role="dialog" aria-modal="true" aria-label={name}>
        <header className={styles.head}>
          <button type="button" className={styles.nav} aria-label={prev} title={prevTip} onClick={() => move(-1)}>
            ‹
          </button>
          <span className={styles.range}>
            {week ? tr("第 {week} 周 · {from} – {to}", { week: week.week, from: md(week.start), to: md(new Date(week.end.getTime() - 86_400_000)) }) : month && monthTitle(month)}
          </span>
          <button type="button" className={styles.nav} aria-label={next} title={nextTip} disabled={latest} onClick={() => move(1)}>
            ›
          </button>
          <span className={styles.spacer} />
          <span className={styles.units}>
            <button type="button" aria-pressed={!!week} onClick={() => month && show(weekFor(month, now))}>
              {tr("周")}
            </button>
            <button type="button" aria-pressed={!!month} onClick={() => week && showMonth(monthFor(week, now))}>
              {tr("月")}
            </button>
          </span>
          <button type="button" className={styles.close} aria-label={tr("关闭")} onClick={close}>
            ×
          </button>
        </header>

        <div className={styles.stage} data-tall={month ? "" : undefined}>
          {card === "empty" ? (
            <p className={styles.empty}>{week ? tr("这周还没有阅读记录") : tr("这个月还没有阅读记录")}</p>
          ) : (
            <canvas ref={canvas} width={W} height={H} className={styles.card} data-ready={drawn || undefined} />
          )}
        </div>

        {card !== "empty" && (
          <footer className={styles.foot}>
            {week && report && report.quotes.length > 1 && (
              <button type="button" className={styles.ghost} onClick={() => setQuote((q) => q + 1)}>
                {tr("换一句")}
              </button>
            )}
            <span className={styles.spacer} />
            <button type="button" className={styles.ghost} disabled={!drawn} onClick={() => canvas.current && void copyCanvas(canvas.current)}>
              {tr("复制图片")}
            </button>
            <button type="button" className={styles.primary} disabled={!drawn} onClick={() => canvas.current && void save(canvas.current)}>
              {tr("存成图片")}
            </button>
          </footer>
        )}
      </div>
    </div>
  );
}
