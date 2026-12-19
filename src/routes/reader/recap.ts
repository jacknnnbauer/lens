// 前情提要：隔几天再打开一本书时，正文顶上一张小卡片帮你想起读到哪了。
// 这里是不碰界面的判断：什么时候出现、精读本里取哪几章的摘要、列哪几条划线。

/** 隔这么久没打开才出现 */
export const RECAP_GAP_MS = 3 * 86_400_000;

export function shouldRecap(o: { previousOpen: number | null; now: number; isBook: boolean; chapter: number; pos: number }): boolean {
  if (!o.isBook || o.previousOpen === null) return false;
  if (o.chapter === 0 && o.pos <= 0) return false;
  return o.now - o.previousOpen >= RECAP_GAP_MS;
}

/** 「CHAPTER III.」「Chapter III」「III」都当成同一章 */
const norm = (t: string) =>
  t
    .toLowerCase()
    .replace(/\bchapter\b/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** 精读本里当前这一章之前的两章摘要（当前这章不给，免得剧透）；对不上章名就不给 */
export function summariesBefore<T extends { title: string }>(summaries: T[], current: string, count = 2): T[] {
  const key = norm(current);
  if (!key) return [];
  const i = summaries.findIndex((s) => norm(s.title) === key);
  return i <= 0 ? [] : summaries.slice(Math.max(0, i - count), i);
}

/** 这本书最近划的几条 */
export function recentHighlights<T extends { createdAt: number }>(items: T[], count = 3): T[] {
  return [...items].sort((a, b) => b.createdAt - a.createdAt).slice(0, count);
}
