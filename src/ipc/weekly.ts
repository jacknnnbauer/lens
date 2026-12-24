// 阅读周报（Rust：commands/weekly.rs · db/weekly.rs）

import { invoke } from "@tauri-apps/api/core";
import type { Month } from "../weekly/month";
import type { Week } from "../weekly/week";

export interface WeeklyQuote {
  quote: string;
  note: string | null;
  /** 书名 / 文章名 */
  title: string;
  /** 电子书章节名 */
  chapter: string | null;
  createdAt: number;
}

export interface WeeklyReport {
  /** 有阅读记录的那几天 */
  days: { day: string; seconds: number }[];
  readSeconds: number;
  readWords: number;
  vocab: { value: number; previous: number | null; points: [string, number][] } | null;
  newWords: number;
  newWordSamples: string[];
  quotes: WeeklyQuote[];
}

/** 记一次阅读：今天（本地日期）这篇读了几秒、往前读了多少词 */
export const readingLogAdd = (day: string, articleId: number, seconds: number, words: number) =>
  invoke<void>("reading_log_add", { day, articleId, seconds, words });

export const weeklyReport = (w: Week) => invoke<WeeklyReport>("weekly_report", { fromDay: w.fromDay, toDay: w.toDay, fromMs: w.fromMs, toMs: w.toMs });

export interface MonthReport {
  /** articleId：当天读得最久、还在书架上的那一篇 */
  days: { day: string; seconds: number; articleId: number | null }[];
  /** 读得久的在前 */
  books: { articleId: number; seconds: number; words: number; marks: number }[];
}

export const monthReport = (m: Month) => invoke<MonthReport>("month_report", { fromDay: m.fromDay, toDay: m.toDay, fromMs: m.fromMs, toMs: m.toMs });

/** 自己每分钟读多少词；还没量出来为 null */
export const readingPace = () => invoke<number | null>("reading_pace");

/** 往后翻了一页，返回现在的速度 */
export const readingPaceAdd = (words: number, seconds: number) => invoke<number | null>("reading_pace_add", { words, seconds });

/** 存卡片 PNG（Canvas toDataURL 的结果） */
export const weeklySavePng = (path: string, base64: string) => invoke<void>("weekly_save_png", { path, base64 });
