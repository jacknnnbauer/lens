// 文章生词扫描（Rust：commands/scan.rs、scan.rs）。

import { invoke } from "@tauri-apps/api/core";

export type ScanStatus = "new" | "saved" | "known";

export interface ScanWord {
  lemma: string;
  /** 文中出现过的词形（小写） */
  forms: string[];
  count: number;
  rank: number | null;
  status: ScanStatus;
  /** 第一次出现的那句话，词在句中的 UTF-16 区间 */
  sentence: string | null;
  hlStart: number;
  hlEnd: number;
}

export interface ScanResult {
  words: ScanWord[];
  /** 文中要高亮的词：UTF-16 区间 + words 下标 */
  tokens: Array<{ start: number; end: number; word: number }>;
  total: number;
  unique: number;
  /** 认识的词次占比 */
  coverage: number;
  /** 排名用的词频表 */
  source: "coca" | "builtin";
}

export function scanText(text: string, level: number): Promise<ScanResult> {
  return invoke<ScanResult>("scan_text", { text, level });
}

/** 一句话里收过的词：UTF-16 区间、生词本里的写法和简释 */
export interface SavedInText {
  start: number;
  end: number;
  lemma: string;
  brief: string | null;
}

export const savedWordsIn = (text: string) => invoke<SavedInText[]>("saved_words_in", { text });

export function setKnownWords(lemmas: string[], known: boolean): Promise<void> {
  return invoke("set_known_words", { lemmas, known });
}

export interface ScanSave {
  lemma: string;
  surface: string;
  sentence: string | null;
  hlStart: number;
  hlEnd: number;
  brief: string | null;
}

export function saveScannedWords(items: ScanSave[], title?: string, tags?: string[], articleId?: number): Promise<number> {
  return invoke<number>("save_scanned_words", { items, title: title || null, tags: tags ?? null, articleId: articleId ?? null });
}

export interface KnownImport {
  /** 词表里认出来的词（原形、去重） */
  found: number;
  /** 其中原来不在「认识」里的 */
  added: number;
  /** 导入后「认识」一共多少词 */
  total: number;
}

/** 导入用户认识的词表（txt / csv）：都标成「认识」 */
export function importKnownWords(path: string): Promise<KnownImport> {
  return invoke("import_known_words", { path });
}

export function knownWordsCount(): Promise<number> {
  return invoke("known_words_count");
}

/** 清空「认识」 */
export function clearKnownWords(): Promise<void> {
  return invoke("clear_known_words");
}
