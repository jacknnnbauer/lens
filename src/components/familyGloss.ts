// 词汇网络 AI 版的卡片内容：本词和每个相关词各一行「词性 释义」，易混词多一句怎么区分。
// 早先存下的结果没有词性、也没有本词的释义，从本地词典补。

import type { WordFamily, WordGloss } from "../ipc/lookup";

export interface FamilyWord {
  word: string;
  gloss: string;
  note: string;
}

export interface FamilyCardData {
  gloss: string;
  groups: { kind: string; words: FamilyWord[] }[];
  /** 还缺词性或释义、要问本地词典的词 */
  missing: string[];
}

const ORDER = ["derived", "root", "confusable", "synonym"];
const HAS_POS = /^[a-z]+\./i;

export function familyCard(data: WordFamily, local: Map<string, WordGloss>): FamilyCardData {
  const notes = new Map(data.notes.map((n) => [n.word, n]));
  const missing: string[] = [];
  const line = (word: string, ai: string) => {
    if (HAS_POS.test(ai)) return ai;
    missing.push(word);
    const own = local.get(word);
    const text = ai || own?.gloss || "";
    return HAS_POS.test(text) ? text : [own?.pos, text].filter(Boolean).join(" ");
  };
  const gloss = line(data.word, data.gloss ?? "");
  const groups = ORDER.flatMap((kind) => data.groups.filter((g) => g.kind === kind && g.words.length > 0)).map((g) => ({
    kind: g.kind,
    words: g.words.map((word) => ({ word, gloss: line(word, notes.get(word)?.gloss ?? ""), note: g.kind === "confusable" ? (notes.get(word)?.note ?? "") : "" })),
  }));
  return { gloss, groups, missing: [...new Set(missing)] };
}
