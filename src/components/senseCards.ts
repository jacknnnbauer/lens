// 义项图谱、语境释义从哪些卡片里取义项：命中的词典；AI 双语例句是例句不是释义，不算。

import type { Card } from "../stores/lookup";

export function senseCards(cards: Card[]): Card[] {
  return cards.filter((c) => c.status === "hit" && c.source !== "ai");
}
