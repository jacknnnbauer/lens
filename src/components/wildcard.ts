// 搜索框里的通配符：`*` 代表任意多个字符（16.4*、*不定式*、*ing）。
// 带 `*` 时只在下拉框里列出匹配的词头（Rust：DictIndex::wildcard），不直接查词。

/** 通配时下拉框最多列几个（和 Rust 的 suggest 上限一致） */
export const WILDCARD_LIMIT = 50;

export function isWildcard(q: string): boolean {
  return q.includes("*") && /[^*\s]/.test(q);
}
