// 阅读月报的「一个月」：本地时间一号零点到下月一号零点。

import { getLang } from "../i18n";
import { dayOf } from "./week";

export interface Month {
  start: Date;
  fromDay: string;
  toDay: string;
  fromMs: number;
  toMs: number;
  year: number;
  /** 1–12 */
  month: number;
}

export function monthOf(date: Date): Month {
  const start = new Date(date.getFullYear(), date.getMonth(), 1);
  const end = new Date(date.getFullYear(), date.getMonth() + 1, 1);
  return { start, fromDay: dayOf(start), toDay: dayOf(end), fromMs: start.getTime(), toMs: end.getTime(), year: start.getFullYear(), month: start.getMonth() + 1 };
}

export const shiftMonth = (m: Month, n: number): Month => monthOf(new Date(m.year, m.month - 1 + n, 1));

/** 2026 年 11 月 / November 2026 */
export const monthTitle = (m: Month): string =>
  getLang() === "en" ? m.start.toLocaleDateString("en", { month: "long", year: "numeric" }) : `${m.year} 年 ${m.month} 月`;

/** 一周一行，周一在前；不在这个月的格子是 null */
export function calendar(m: Month): (number | null)[][] {
  const lead = (m.start.getDay() + 6) % 7;
  const days = new Date(m.year, m.month, 0).getDate();
  return Array.from({ length: Math.ceil((lead + days) / 7) }, (_, w) =>
    Array.from({ length: 7 }, (_, i) => {
      const d = w * 7 + i - lead + 1;
      return d >= 1 && d <= days ? d : null;
    }),
  );
}
