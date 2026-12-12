// 生词本。

import { invoke } from "@tauri-apps/api/core";
import type { ContextRow } from "./history";

export interface WordContext extends ContextRow {
  createdAt: number;
  /** 收藏时这句里的意思；为空时显示词的简释 */
  sense: string | null;
}

/** 卡片上显示的释义：最近那条语境自己的意思，没有就用简释 */
export function shownBrief(w: Word): string | null {
  return w.contexts[0]?.sense || w.brief;
}

export interface Word {
  id: number;
  lemma: string;
  brief: string | null;
  /** 0 新词 · 1–4 学习中 · 5 已掌握 */
  familiarity: number;
  /** 下次复习（毫秒时间戳）；没开始复习为 null */
  dueAt: number | null;
  /** 复习次数 */
  reps: number;
  createdAt: number;
  tags: string[];
  /** 新的在前 */
  contexts: WordContext[];
  lookups: number;
}

export type WordStatus = "new" | "learning" | "mastered";

export interface WordQuery {
  status?: WordStatus;
  tag?: string;
  search?: string;
  sort?: "added" | "alpha" | "familiarity" | "due";
  limit?: number;
  offset?: number;
}

export interface TagCount {
  name: string;
  count: number;
}

export interface WordbookStats {
  total: number;
  metThisWeek: number;
  frequentUnsaved: string[];
}

export function saveWord(
  query: string,
  opts: { brief?: string | null; contextId?: number | null; tags?: string[]; sense?: string | null; sensePicked?: boolean } = {},
): Promise<number> {
  return invoke<number>("save_word", { query, brief: opts.brief ?? null, contextId: opts.contextId ?? null, tags: opts.tags ?? null, sense: opts.sense ?? null, sensePicked: opts.sensePicked ?? false });
}

/** 改这条语境里这个词的意思（空串清掉，退回简释） */
export function setContextSense(wordId: number, contextId: number, sense: string | null): Promise<void> {
  return invoke("set_context_sense", { wordId, contextId, sense });
}

/** 编辑语境句：生词必须还在句中，返回改后的语境 */
export function editContextSentence(contextId: number, sentence: string): Promise<ContextRow> {
  return invoke<ContextRow>("edit_context_sentence", { contextId, sentence });
}

export function wordId(query: string): Promise<number | null> {
  return invoke<number | null>("word_id", { query });
}

export function listWords(q: WordQuery = {}): Promise<Word[]> {
  return invoke<Word[]>("list_words", { ...q });
}

export function updateWord(id: number, patch: { brief?: string; familiarity?: number; tags?: string[] }): Promise<void> {
  return invoke("update_word", { id, patch });
}

export function deleteWord(id: number): Promise<boolean> {
  return invoke<boolean>("delete_word", { id });
}

export function unlinkWordContext(wordId: number, contextId: number): Promise<void> {
  return invoke("unlink_word_context", { wordId, contextId });
}

export function listTags(): Promise<TagCount[]> {
  return invoke<TagCount[]>("list_tags");
}

export function wordbookStats(): Promise<WordbookStats> {
  return invoke<WordbookStats>("wordbook_stats");
}

export interface ReviewCounts {
  /** 到期的复习（含学习中） */
  due: number;
  /** 今天还可以引入的新词 */
  new: number;
  doneToday: number;
}

export interface ReviewItem {
  word: Word;
  /** 评分 1..4 各自的下次到期时间 */
  nextDue: [number, number, number, number];
}

export function reviewCounts(dayStart: number): Promise<ReviewCounts> {
  return invoke<ReviewCounts>("review_counts", { dayStart });
}

export function reviewQueue(dayStart: number, limit?: number): Promise<ReviewItem[]> {
  return invoke<ReviewItem[]>("review_queue", { dayStart, limit: limit ?? null });
}

/** 1 忘了 · 2 模糊 · 3 记得 · 4 简单；返回下次到期时间 */
export function reviewRate(id: number, rating: number): Promise<number> {
  return invoke<number>("review_rate", { id, rating });
}

/** 导出生词本（按筛选）：anki = Anki 可直接导入的 .txt，csv = Excel 能打开的 CSV。返回导出的词数 */
export function exportWordbook(path: string, format: "anki" | "csv", q: { status?: WordStatus; tag?: string; search?: string } = {}): Promise<number> {
  return invoke<number>("export_wordbook", { path, format, status: q.status ?? null, tag: q.tag ?? null, search: q.search || null });
}

export interface AnkiOptions {
  deck: string;
  /** 识记卡（单词 → 释义） */
  recall: boolean;
  /** 语境卡（挖空的原句 → 单词） */
  context: boolean;
  /** 从本地词典取发音 */
  audio: boolean;
  accent: "us" | "uk";
}

export interface AnkiExportResult {
  words: number;
  cards: number;
  /** 带上了发音的词数 */
  audio: number;
}

/** 导出 Anki 牌组包（.apkg，按筛选）：笔记类型、卡片模板、发音都在里面，双击就能导入 */
export function exportAnkiPackage(path: string, options: AnkiOptions, q: { status?: WordStatus; tag?: string; search?: string } = {}): Promise<AnkiExportResult> {
  return invoke<AnkiExportResult>("export_anki_package", { path, options, status: q.status ?? null, tag: q.tag ?? null, search: q.search || null });
}
