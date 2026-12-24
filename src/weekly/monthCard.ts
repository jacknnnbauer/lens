// 月报卡片：日历上每天放当天读得最久那本书的封面，下面是这个月读过的书。layoutMonth 只算位置，drawMonth 画。

import { tr } from "../i18n";
import type { ArticleMeta } from "../ipc/articles";
import type { MonthReport } from "../ipc/weekly";
import { progressText } from "../routes/reader/shelve";
import type { DrawCover } from "./coverArt";
import { C, text } from "./drawCard";
import { CONTENT, FONT, FOOT_GAP, formatDuration, PAD, W, wrapText, type Measure } from "./layout";
import { calendar, monthTitle, type Month } from "./month";

const HEAD = 268;
const COL = CONTENT / 7;
/** 有封面的一周、一天没读的一周 */
const WEEK_H = 208;
const IDLE_H = 62;
const DAY_COVER = 82;
const ROW_H = 142;
const ROW_COVER = 74;
const MAX_ROWS = 8;
const TITLE_FONT = `600 34px ${FONT.serif}`;
const META_FONT = `25px ${FONT.sans}`;
const TEXT_X = PAD + ROW_COVER + 30;

export interface MonthLayout {
  height: number;
  title: string;
  total: string;
  days: number;
  cells: { date: number; x: number; top: number; book: ArticleMeta | null; time: string | null }[];
  rows: { top: number; book: ArticleMeta; title: string; meta: string }[];
  /** 没列出来的还有几本 */
  more: number;
}

/** 格子窄：1 时 26 分 / 45 分 */
function shortTime(seconds: number): string {
  const m = Math.round(seconds / 60);
  return m < 60 ? tr("{m} 分", { m }) : m % 60 === 0 ? tr("{h} 时", { h: m / 60 }) : tr("{h} 时 {m} 分", { h: Math.floor(m / 60), m: m % 60 });
}

/** 这个月没读过时为 null。不到一分钟的日子当作没读 */
export function layoutMonth(m: Month, report: MonthReport, articles: ArticleMeta[], measure: Measure): MonthLayout | null {
  const byId = new Map(articles.map((a) => [a.id, a]));
  const byDate = new Map(report.days.filter((d) => d.seconds >= 60).map((d) => [Number(d.day.slice(8)), d]));
  if (byDate.size === 0) return null;
  const cells: MonthLayout["cells"] = [];
  let y = HEAD + 56;
  for (const week of calendar(m)) {
    week.forEach((date, i) => {
      if (date === null) return;
      const d = byDate.get(date);
      cells.push({ date, x: PAD + i * COL, top: y, book: (d?.articleId != null && byId.get(d.articleId)) || null, time: d ? shortTime(d.seconds) : null });
    });
    y += week.some((d) => d !== null && byDate.has(d)) ? WEEK_H : IDLE_H;
  }
  y += 34;
  const known = report.books.filter((b) => byId.has(b.articleId));
  const rows = known.slice(0, MAX_ROWS).map((b, i) => {
    const book = byId.get(b.articleId)!;
    return {
      top: y + i * ROW_H,
      book,
      title: wrapText(book.title, W - PAD - TEXT_X, (s) => measure(s, TITLE_FONT), 1)[0] ?? "",
      meta: [formatDuration(b.seconds), progressText(book), b.words > 0 && tr("收了 {n} 个词", { n: b.words }), b.marks > 0 && tr("划了 {n} 处", { n: b.marks })].filter(Boolean).join(" · "),
    };
  });
  const more = known.length - rows.length;
  y += rows.length * ROW_H + (more > 0 ? 44 : 0);
  return {
    height: Math.round(y + 40 + FOOT_GAP),
    title: monthTitle(m),
    total: formatDuration(report.days.reduce((n, d) => n + d.seconds, 0)),
    days: byDate.size,
    cells,
    rows,
    more,
  };
}

export function drawMonth(ctx: CanvasRenderingContext2D, l: MonthLayout, cover: DrawCover) {
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, l.height);
  text(ctx, l.title, PAD, 166, `700 72px ${FONT.number}`, C.ink, 2);
  ctx.textAlign = "right";
  text(ctx, `${l.total} · ${tr("读了 {n} 天", { n: l.days })}`, W - PAD, 162, `28px ${FONT.sans}`, C.label);
  ctx.textAlign = "left";
  ctx.fillStyle = C.ink;
  ctx.globalAlpha = 0.85;
  ctx.fillRect(PAD, 214, CONTENT, 2);
  ctx.globalAlpha = 1;
  ["一", "二", "三", "四", "五", "六", "日"].forEach((d, i) => text(ctx, tr(d), PAD + i * COL, HEAD + 6, `20px ${FONT.sans}`, C.faint));

  for (const c of l.cells) {
    text(ctx, String(c.date), c.x, c.top, `20px ${FONT.sans}`, c.time ? C.label : C.empty);
    if (!c.time) continue;
    const top = c.top + 14;
    const h = DAY_COVER * 1.5;
    if (c.book) cover(ctx, c.book, c.x, top, DAY_COVER);
    else {
      // 那天读的书已经不在书架上
      ctx.fillStyle = C.empty;
      ctx.fillRect(c.x, top, DAY_COVER, h);
    }
    text(ctx, c.time, c.x, top + h + 27, `20px ${FONT.sans}`, C.noteInk);
  }

  for (const r of l.rows) {
    cover(ctx, r.book, PAD, r.top, ROW_COVER);
    text(ctx, r.title, TEXT_X, r.top + 48, TITLE_FONT, C.ink);
    text(ctx, r.meta, TEXT_X, r.top + 92, META_FONT, C.label);
  }
  if (l.more > 0) text(ctx, tr("还有 {n} 本", { n: l.more }), TEXT_X, l.height - FOOT_GAP - 54, META_FONT, C.faint);

  text(ctx, tr("词镜 Lens"), PAD, l.height - FOOT_GAP + 16, `22px ${FONT.sans}`, C.faint);
  ctx.textAlign = "right";
  text(ctx, tr("读英文原著，查词不离页"), W - PAD, l.height - FOOT_GAP + 16, `22px ${FONT.sans}`, C.faint);
  ctx.textAlign = "left";
}
