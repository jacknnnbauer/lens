// 查词相关命令与事件。

import { invoke } from "@tauri-apps/api/core";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { EntryBody, LookupDoneEvent, LookupHandle, LookupResultEvent } from "./types";

/** 立即返回；结果通过 onLookupResult 逐部推送，最后 onLookupDone。 */
/** scope = "reader"：阅读页查的，按设置 › 场景配置组 › 阅读时的词典 选词典 */
export function lookup(query: string, scope: "reader" | null = null): Promise<LookupHandle> {
  return invoke<LookupHandle>("lookup", { query, scope });
}

export function cancelLookup(requestId: string): Promise<void> {
  return invoke("cancel_lookup", { requestId });
}

export function suggest(prefix: string, limit = 8): Promise<string[]> {
  return invoke<string[]>("suggest", { prefix, limit });
}

// 查询事件由后端只发给发起查询的窗口，这里也只监听本窗口（主窗口与弹窗各查各的）

export function onLookupResult(cb: (e: LookupResultEvent) => void): Promise<UnlistenFn> {
  return getCurrentWebviewWindow().listen<LookupResultEvent>("lookup:result", (e) => cb(e.payload));
}

export function onLookupDone(cb: (e: LookupDoneEvent) => void): Promise<UnlistenFn> {
  return getCurrentWebviewWindow().listen<LookupDoneEvent>("lookup:done", (e) => cb(e.payload));
}

export interface HeadwordPart {
  text: string;
  gloss: string;
}

/** 词头那一行要的：内置数据里没有的为空 */
export interface HeadwordInfo {
  ipa: string;
  syllables: string[];
  stress: number | null;
  parts: HeadwordPart[];
}

export function headwordInfo(word: string): Promise<HeadwordInfo | null> {
  return invoke<HeadwordInfo | null>("headword_info", { word });
}

export interface HanSyllable {
  text: string;
  /** 1 到 4，轻声是 5 */
  tone: number;
}

/** 中文词头的拼音和另一种写法（查简体给繁体，查繁体给简体） */
export interface HanWord {
  readings: HanSyllable[][];
  other: string | null;
  traditional: boolean;
}

/** 一个字的笔画，坐标说明见 hanzi.rs */
export interface HanGlyph {
  strokes: string[];
  medians: Array<Array<[number, number]>>;
  /** 部件怎么排：左右、上下、内外；拆不开为空 */
  layout: "h" | "v" | "o" | "";
  /** gloss 以 ~ 开头的是读音 */
  parts: Array<{ text: string; gloss: string; strokes: number[] }>;
  near: Array<{ text: string; mine: number[]; theirs: number[] }>;
}

export function hanWord(word: string): Promise<HanWord | null> {
  return invoke<HanWord | null>("han_word", { word });
}

export function hanGlyph(char: string): Promise<HanGlyph | null> {
  return invoke<HanGlyph | null>("han_glyph", { char });
}

// —— 义项图谱（实验） ——

export interface AtlasSense {
  /** 词典在 dicts 里的下标 */
  dict: number;
  /** 在该词典里的顺序 */
  index: number;
  text: string;
  pos: string | null;
  domain: string | null;
}

export interface AtlasCluster {
  label: string;
  senses: AtlasSense[];
  dicts: number[];
  domain: string | null;
  /** 成员词性不一致时：[词典下标, 词性] */
  posDiff: Array<[number, string]>;
}

export interface SenseAtlas {
  dicts: Array<{ id: string; name: string; senses: number }>;
  clusters: AtlasCluster[];
}

export function senseAtlas(word: string, dicts: Array<{ id: string; name: string; entries: string[] }>): Promise<SenseAtlas> {
  return invoke<SenseAtlas>("sense_atlas", { word, dicts });
}

export interface FirstEntry {
  dictId: string;
  name: string;
  entries: Array<{ headword: string; body: EntryBody }>;
}

/** 第一本命中的本地词典的词条（只查本地，不影响当前查询、不记历史）：语境卡背面用 */
/** `dict`：先查这部词典，查不到再按生词本设置和配置组的顺序；`alts`：原形查不到时再查的写法（书里的变形） */
export function firstEntry(query: string, dict?: string | null, alts?: string[]): Promise<FirstEntry | null> {
  return invoke<FirstEntry | null>("first_entry", { query, dict: dict ?? null, alts: alts ?? null });
}

export interface SenseCandidate {
  label: string;
  pos: string | null;
  dicts: string[];
  firstDict: string;
  senseNo: number;
  score: number;
}

export interface ContextSenseResult {
  surface: string;
  pos: string | null;
  best: SenseCandidate | null;
  others: SenseCandidate[];
  reasons: string[];
  ruledOut: string[];
  confident: boolean;
}

/** 语境释义（本地）：这句话里的这个词是哪个意思、依据（UTF-16 高亮区间） */
export function contextSense(input: {
  word: string;
  sentence: string;
  hlStart: number;
  hlEnd: number;
  dicts: Array<{ id: string; name: string; entries: string[] }>;
}): Promise<ContextSenseResult> {
  return invoke<ContextSenseResult>("context_sense", { input });
}

export interface ContextAiResult {
  /** 这句里的中文意思 */
  zh: string;
  /** 依据 */
  why: string;
  /** 对应的词典义项；词典里没有贴切的为 null */
  sense: { label: string; firstDict: string; senseNo: number } | null;
  model: string;
  /** 缓存里取的：当时判断的时间；刚判断的为 null */
  cachedAt: number | null;
  costUsd: number;
}

export type ContextInput = Parameters<typeof contextSense>[0];

/** 语境释义（DeepSeek）：先查缓存，force 时重新判断 */
export const contextSenseAi = (input: ContextInput, force: boolean) => invoke<ContextAiResult>("context_sense_ai", { input, force });

/** 语境释义（DeepSeek）只查缓存，不联网 */
export const contextSenseAiCached = (word: string, sentence: string, hlStart: number, hlEnd: number) =>
  invoke<ContextAiResult | null>("context_sense_ai_cached", { word, sentence, hlStart, hlEnd });

export interface WordFamily {
  word: string;
  stem: string;
  root: string | null;
  /** kind：derived 派生词 | root 同根词 | confusable 易混词 | synonym 近义词 */
  groups: Array<{ kind: string; words: string[] }>;
  /** 词根的中文含义（只有 AI 版有） */
  rootMeaning: string | null;
  /** 本词的词性和中文释义（只有 AI 版有；早先存下的没有） */
  gloss: string | null;
  /** 相关词的中文释义；易混词另有一句怎么区分（只有 AI 版有） */
  notes: Array<{ word: string; gloss: string; note: string }>;
  /** 在线 AI 生成的 */
  ai: boolean;
}

/** 词汇网络（离线）：派生词、同根词、易混词、近义词 */
export interface WordGloss {
  word: string;
  pos: string | null;
  gloss: string | null;
  /** 中文释义取自哪部词典 */
  dict: string | null;
}

/** 词汇网络表格视图：每个词的词性和第一段中文释义 */
export interface SenseGloss {
  word: string;
  pos: string | null;
  /** 各义项的中文（最多 4 个） */
  senses: string[];
  /** 取自哪部词典 */
  dict: string | null;
}

/** 全书预习：每个词各义项的中文，先查 `dict`；原形查不到时查 `forms`（书里的写法）。一次最多 200 个 */
export function senseGlosses(words: Array<{ lemma: string; forms: string[] }>, dict: string | null): Promise<SenseGloss[]> {
  return invoke<SenseGloss[]>("sense_glosses", { words, dict });
}

export function wordGlosses(words: string[]): Promise<WordGloss[]> {
  return invoke<WordGloss[]>("word_glosses", { words });
}

export function wordFamily(query: string): Promise<WordFamily> {
  return invoke<WordFamily>("word_family", { query });
}

/** 词汇网络 AI 版：只查缓存（不联网、不花钱） */
export function wordFamilyAiCached(query: string): Promise<WordFamily | null> {
  return invoke<WordFamily | null>("word_family_ai_cached", { query });
}

/** 词汇网络 AI 版：没缓存才调用 AI（force 时重新生成） */
export function wordFamilyAi(query: string, force = false): Promise<WordFamily> {
  return invoke<WordFamily>("word_family_ai", { query, force });
}
