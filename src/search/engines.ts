// 网页搜索：「英文怎么说」和 AI 双语例句的不花钱替代。只负责拼网址，结果在网页窗口或系统浏览器里看，
// Lens 不抓取、不解析搜索结果。引擎用户可选，也可以自己加（网址模板含 {word}，只能 http(s)）。

import { tr } from "../i18n";

export interface SearchEngine {
  id: string;
  /** 中文名；内置的在界面上用 tr() 翻 */
  name: string;
  template: string;
  /** 词典类网站：只给原词，不加「英文怎么说」「例句」 */
  dict?: boolean;
  /** 通用搜索引擎：加上「英文怎么说」「例句」表明意图 */
  general?: boolean;
}

export const BUILTIN_ENGINES: SearchEngine[] = [
  { id: "bing", name: "必应", template: "https://www.bing.com/search?q={word}", general: true },
  { id: "bing-dict", name: "必应词典", template: "https://cn.bing.com/dict/search?q={word}", dict: true },
  { id: "google", name: "Google", template: "https://www.google.com/search?q={word}", general: true },
  { id: "baidu", name: "百度", template: "https://www.baidu.com/s?wd={word}", general: true },
  { id: "duckduckgo", name: "DuckDuckGo", template: "https://duckduckgo.com/?q={word}", general: true },
];

const PLACEHOLDER = "{word}";

export function allEngines(custom: SearchEngine[]): SearchEngine[] {
  return [...BUILTIN_ENGINES, ...custom];
}

/** 存的引擎被删了：回到必应 */
export function pickEngine(id: string | undefined, custom: SearchEngine[]): SearchEngine {
  return allEngines(custom).find((e) => e.id === id) ?? BUILTIN_ENGINES[0];
}

/** 界面上显示的引擎名 */
export function engineName(e: SearchEngine): string {
  return e.general || e.dict ? tr(e.name) : e.name;
}

export function searchUrl(template: string, query: string): string {
  return template.split(PLACEHOLDER).join(encodeURIComponent(query));
}

/** 模板有问题时返回原因，没问题返回 null（和 Rust 的网页词典模板规则一致） */
export function templateError(template: string): string | null {
  const t = template.trim();
  if (!t.includes(PLACEHOLDER)) return tr("网址里要有 {word}，查的词会填在那里");
  let u: URL;
  try {
    u = new URL(searchUrl(t, "test"));
  } catch {
    return tr("网址无效");
  }
  if ((u.protocol !== "http:" && u.protocol !== "https:") || !u.hostname) return tr("网址只能是 http:// 或 https:// 开头");
  return null;
}

/** expression-zh = 中文要英文说法；expression-en = 英文句子换个说法；examples = 单词例句 */
export type SearchKind = "expression-zh" | "expression-en" | "examples";

export function searchQuery(engine: SearchEngine, kind: SearchKind, text: string): string {
  const t = text.trim();
  if (!engine.general) return t;
  if (kind === "expression-zh") return `${t} 英文怎么说`;
  if (kind === "expression-en") return `other ways to say "${t}"`;
  return `${t} 例句`;
}

/** 把引擎名填进「用{name}搜」这类文案：英文名两边留空格（用 Google 搜），中文名不留（用必应搜） */
export function withEngine(key: string, e: SearchEngine, vars: Record<string, string> = {}): string {
  const name = engineName(e);
  const padded = /^[\x20-\x7e]/.test(name) ? ` ${name} ` : name;
  return tr(key, { ...vars, name: padded }).replace(/\s{2,}/g, " ").replace(/，\s/g, "，").trim();
}
