// 什么时候出「翻译」：一整句外文（不含汉字）；单词、短语先交给词典，词典都没有再翻；中文交给「英文怎么说」。

import { isSentence } from "../components/sentence";

/** 一次最多翻多少字（和 Rust 的 translate_ai::MAX_CHARS 一致） */
export const MAX_CHARS = 600;

const HAN = /\p{Script=Han}/u;

export function translatable(text: string): boolean {
  const t = text.trim();
  return !!t && !HAN.test(t) && [...t].length <= MAX_CHARS && isSentence(t);
}

/**
 * 词典都没查到时能不能改用翻译：外文单词、短语、短句都行（「the cat is happy」不够长，不算整句）。
 * 单独一串带数字、符号的不翻：多半是网址、邮箱、编号、密钥，不该自动发出去。
 */
export function translatableMiss(text: string): boolean {
  const t = text.trim();
  if (!/\p{L}/u.test(t) || HAN.test(t) || [...t].length > MAX_CHARS) return false;
  return /\s/.test(t) || /^[\p{L}\p{M}'’-]+[.,!?;:…]*$/u.test(t);
}
