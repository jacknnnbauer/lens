// 卡片墙的拼法：每张卡片占一到三栏，按顺序放进最低的空位；放完再把缝隙补齐，墙面右边、下边都是齐的。
// 只算数，不碰 DOM；量高度、挑栏数和字号在 wallLayout.ts。

export interface Placed {
  /** 从第几栏开始 */
  x: number;
  y: number;
  span: number;
  h: number;
}

/** 按顺序放：总是放到最低、最靠左的位置。top 是墙的高度，waste 是横跨时压出来的空档。有卡片比墙还宽时返回 null */
export function place(spans: number[], heights: number[], cols: number, gap: number): { cards: Placed[]; top: number; waste: number; sky: number[] } | null {
  const sky = new Array<number>(cols).fill(0);
  const cards: Placed[] = [];
  let waste = 0;
  for (let i = 0; i < spans.length; i++) {
    const span = spans[i];
    if (span > cols) return null;
    let x = 0;
    let y = Infinity;
    for (let c = 0; c + span <= cols; c++) {
      const top = Math.max(...sky.slice(c, c + span));
      if (top < y - 0.5) {
        y = top;
        x = c;
      }
    }
    for (let c = x; c < x + span; c++) {
      waste += y - sky[c];
      sky[c] = y + heights[i] + gap;
    }
    cards.push({ x, y, span, h: heights[i] });
  }
  return { cards, top: Math.max(0, ...sky) - gap, waste, sky };
}

const crosses = (a: Placed, x: number, span: number) => a.x < x + span && x < a.x + a.span;

/** 补齐：先往下伸到下一张或墙底，再往两边占掉没人用的栏 */
export function settle(cards: Placed[], cols: number, gap: number, floor: number): Placed[] {
  const out = cards.map((p) => ({ ...p }));
  for (const p of out) {
    let bottom = floor;
    for (const q of out) if (q.y > p.y && crosses(q, p.x, p.span)) bottom = Math.min(bottom, q.y - gap);
    p.h = Math.max(p.h, bottom - p.y);
  }
  const free = (p: Placed, c: number) => c >= 0 && c < cols && !out.some((q) => q !== p && crosses(q, c, 1) && q.y < p.y + p.h && p.y < q.y + q.h);
  for (const p of out) {
    while (free(p, p.x + p.span)) p.span++;
    while (free(p, p.x - 1)) {
      p.x--;
      p.span++;
    }
  }
  return out;
}

/** 除了卡片之间的缝，每一栏从顶到底一共还空着多少（各栏相加） */
export function holes(cards: Placed[], cols: number, gap: number, floor: number): number {
  let empty = 0;
  for (let c = 0; c < cols; c++) {
    let y = 0;
    for (const p of cards.filter((q) => crosses(q, c, 1)).sort((a, b) => a.y - b.y)) {
      empty += Math.max(0, p.y - y);
      y = p.y + p.h + gap;
    }
    empty += Math.max(0, floor - (y - gap));
  }
  return empty;
}
