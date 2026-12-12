// 词旁卡片放哪：优先在词的下方，放不下放上方；两边都不够高就放大的一侧并压低卡片。始终不盖住点的词。

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** 离词多远 */
const GAP = 10;
/** 离阅读区边缘至少多远 */
const MARGIN = 8;

export function placeCard(word: Box, area: Box, want: { width: number; maxHeight: number; height: number }): { left: number; top: number; maxHeight: number; side: "below" | "above" } {
  const below = area.bottom - MARGIN - (word.bottom + GAP);
  const above = word.top - GAP - (area.top + MARGIN);
  const side = below >= Math.min(want.height, want.maxHeight) || below >= above ? "below" : "above";
  const maxHeight = Math.max(0, Math.min(want.maxHeight, side === "below" ? below : above));
  const height = Math.min(want.height, maxHeight);
  const middle = (word.left + word.right) / 2 - want.width / 2;
  const left = Math.max(area.left + MARGIN, Math.min(middle, area.right - MARGIN - want.width));
  return { left, top: side === "below" ? word.bottom + GAP : word.top - GAP - height, maxHeight, side };
}
