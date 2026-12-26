// 七套字：每套主题用其中一套（设置 › 外观 › 字体可以固定成某一套，或自己配）。
// 界面、按钮、释义里的中文一律微软雅黑，阅读正文归 Aa 面板，都不在这里。

import { DEFAULT_THEME, findTheme, isThemeId, type BuiltinThemeId, type CustomTheme } from "./themes";

export type Han = "song" | "kai" | "yahei" | "slant";
export type Note = "kai" | "fang" | "yahei";

export interface TypeSpec {
  /** 英文词头 */
  head: string;
  /** 中文词头 */
  han: Han;
  /** 词头的粗细 */
  weight: number;
  /** 英文释义、例句 */
  gloss: string;
  /** 译文、摘录 */
  note: Note;
}

const YAHEI = '"Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans SC"';
// 自带的只收常用字，生僻字落到系统的宋体、楷体、仿宋
const HAN: Record<Han | Note, string> = {
  song: '"Noto Serif SC", "Source Han Serif SC", "SimSun"',
  kai: '"Lens Kai", "KaiTi"',
  fang: '"Lens Fang", "FangSong", "KaiTi"',
  slant: `"Lens Slant", ${YAHEI}`,
  yahei: YAHEI,
};
export const HAN_NAME: Record<Han | Note, string> = { song: "思源宋体", kai: "霞鹜文楷", fang: "朱雀仿宋", slant: "得意黑", yahei: "微软雅黑" };

const HEAD_WEIGHT: Record<string, number> = { Newsreader: 500, Literata: 500, Fraunces: 400, Playfair: 600, Geist: 600, "Bricolage Grotesque": 700 };
export const HEADS = Object.keys(HEAD_WEIGHT);
export const HANS: Han[] = ["song", "kai", "yahei", "slant"];
export const GLOSSES = ["Newsreader", "Literata", "Instrument Sans"];
export const NOTES: Note[] = ["kai", "fang", "yahei"];

export interface TypeSet {
  id: string;
  name: string;
  note: string;
  spec: TypeSpec;
}

export const TYPE_SETS: TypeSet[] = [
  { id: "study", name: "书斋", note: "安静的读书人。笔画匀称，读一下午也不累。", spec: { head: "Newsreader", han: "song", weight: 500, gloss: "Newsreader", note: "kai" } },
  { id: "longread", name: "长读", note: "为电子书画的字，小字也站得稳。", spec: { head: "Literata", han: "song", weight: 500, gloss: "Literata", note: "kai" } },
  { id: "letter", name: "笺纸", note: "词头也用楷体，像写在信笺上。", spec: { head: "Newsreader", han: "kai", weight: 400, gloss: "Newsreader", note: "fang" } },
  { id: "plate", name: "铜版", note: "粗细对比强，像旧报纸的大标题。", spec: { head: "Playfair", han: "song", weight: 700, gloss: "Newsreader", note: "fang" } },
  { id: "today", name: "今日", note: "没有衬线，干净、直接，像一件好工具。", spec: { head: "Geist", han: "yahei", weight: 600, gloss: "Instrument Sans", note: "yahei" } },
  { id: "soft", name: "柔光", note: "笔画圆润，宋体用细的一档，轻一些。", spec: { head: "Fraunces", han: "song", weight: 300, gloss: "Newsreader", note: "kai" } },
  { id: "block", name: "构成", note: "斜切的黑体，像展览海报。", spec: { head: "Bricolage Grotesque", han: "slant", weight: 700, gloss: "Instrument Sans", note: "yahei" } },
];

const OF_THEME: Record<BuiltinThemeId, string> = {
  paper: "study",
  split: "study",
  sepia: "longread",
  eink: "longread",
  moss: "longread",
  xuan: "letter",
  bloom: "letter",
  etching: "plate",
  midnight: "plate",
  light: "today",
  frost: "today",
  porcelain: "today",
  dark: "today",
  contrast: "today",
  mist: "soft",
  glass: "soft",
  dusk: "soft",
  bauhaus: "block",
};

const findSet = (id: string | undefined) => TYPE_SETS.find((s) => s.id === id);

/** 按 id 取一套；不认识的给书斋 */
export function setOf(id: string | undefined): TypeSet {
  return findSet(id) ?? TYPE_SETS[0];
}

/** 这套主题配的字；自定义主题带着它复制来的那套 */
export function setOfTheme(theme: string, customs: readonly CustomTheme[] = []): TypeSet {
  const custom = findTheme(theme, customs)?.custom;
  return setOf(custom ? custom.typeSet : OF_THEME[theme as BuiltinThemeId]);
}

export interface TypeChoice {
  theme: string;
  followSystem: boolean;
  lightTheme: string;
  /** theme（跟随主题）| own（自己配的）| 某一套的 id */
  typeSet: string;
  typeOwn: TypeSpec;
}

/** 手改过的设置文件里可能有不认识的字体 */
function clean(s: TypeSpec): TypeSpec {
  const d = TYPE_SETS[0].spec;
  return {
    head: HEADS.includes(s.head) ? s.head : d.head,
    han: HANS.includes(s.han) ? s.han : d.han,
    weight: s.weight >= 100 && s.weight <= 900 ? s.weight : d.weight,
    gloss: GLOSSES.includes(s.gloss) ? s.gloss : d.gloss,
    note: NOTES.includes(s.note) ? s.note : d.note,
  };
}

/** 现在该用哪套字。override 是读书、沉浸模式临时换的主题 */
export function currentType(a: TypeChoice, override: string | null, customs: readonly CustomTheme[] = []): { id: string; spec: TypeSpec } {
  if (a.typeSet === "own") return { id: "own", spec: clean(a.typeOwn) };
  // 跟随系统时字跟白天那套走：天黑了只变颜色，不然词头会突然从衬线变成无衬线
  const wanted = override ?? (a.followSystem ? a.lightTheme : a.theme);
  const set = findSet(a.typeSet) ?? setOfTheme(isThemeId(wanted, customs) ? wanted : DEFAULT_THEME, customs);
  return { id: set.id, spec: set.spec };
}

/** 换其中一行的字；词头换了字体，粗细也换成适合它的 */
export function withPart(s: TypeSpec, part: "head" | "han" | "gloss" | "note", value: string): TypeSpec {
  return { ...s, [part]: value, ...(part === "head" ? { weight: HEAD_WEIGHT[value] ?? 500 } : {}) };
}

const isSans = (latin: string) => latin === "Geist" || latin === "Bricolage Grotesque" || latin === "Instrument Sans";
const generic = (latin: string) => (isSans(latin) ? "sans-serif" : "serif");

export const headStack = (head: string, han: Han) => `"${head}", ${HAN[han]}, ${generic(head)}`;
export const noteStack = (gloss: string, note: Note) =>
  isSans(gloss) ? `"${gloss}", "Charis SIL", ${HAN[note]}, sans-serif` : `"${gloss}", "Charis SIL", Georgia, ${HAN[note]}, serif`;
// Charis SIL 只补正文字体没有的音标；导出的 HTML 不带字体文件，西文落到 Georgia
export const glossStack = (gloss: string) => (isSans(gloss) ? `"${gloss}", ${YAHEI}, sans-serif` : `"${gloss}", "Charis SIL", Georgia, ${YAHEI}, serif`);

/** 一套字写成 CSS 变量：<html> 上、主题缩略图和设置里的样张上都用它 */
export function typeVars(s: TypeSpec): Record<string, string> {
  // 楷体、得意黑只有一种粗细，生词本里的词要加粗，换成同一路的粗体
  const bold: Han = s.han === "kai" ? "song" : s.han === "slant" ? "yahei" : s.han;
  return {
    "--font-headword": headStack(s.head, s.han),
    "--headword-weight": String(s.weight),
    "--font-word": headStack(s.head, bold),
    "--font-gloss": glossStack(s.gloss),
    "--font-note": noteStack(s.gloss, s.note),
  };
}

/** 换字以前要先载好的字体（document.fonts.load 的写法） */
export function typeFaces(s: TypeSpec): string[] {
  const first = (stack: string) => stack.split(",")[0];
  return [`${s.weight} 20px "${s.head}"`, `${s.weight} 20px ${first(HAN[s.han])}`, `20px "${s.gloss}"`, `20px ${first(HAN[s.note])}`];
}

/** 载好再换，字不会先空一下；载不出来也不等太久 */
export function loadType(s: TypeSpec): Promise<unknown> {
  if (typeof document === "undefined" || !document.fonts?.load) return Promise.resolve();
  const all = Promise.all(typeFaces(s).map((f) => document.fonts.load(f, "a词").catch(() => [])));
  return Promise.race([all, new Promise((done) => setTimeout(done, 700))]);
}
