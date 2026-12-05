// 侧栏「最近」里记哪个写法：一般记去掉首尾标点后的词（ubiquitous, → ubiquitous）；
// 但词典词头本身带着结尾标点时（「……（不可用不定式）」），要记原样，否则点回来就查不到了。

const squash = (s: string) => s.trim().split(/\s+/).join(" ");

/** query：框里的原文；normalized：后端去掉首尾标点后的写法；headwords：命中的词头 */
export function recentWord(query: string, normalized: string, headwords: string[]): string {
  const raw = squash(query);
  const k = raw.toLowerCase();
  if (raw && headwords.some((h) => squash(h).toLowerCase() === k)) return raw;
  return normalized || raw;
}
