// 没有自带封面的书：按书名挑一组颜色和一种版式，同一本书永远是同一张。

export const COVER_PALETTES = 12;

/** 色带 | 题签 | 大字 | 词纹（底纹是书里的难词）| 插图（书里的插画） */
export type CoverLayout = "band" | "slip" | "type" | "words" | "picture";

export interface CoverOptions {
  /** 书里有能用的插图 */
  art?: boolean;
  /** 书里挑出了难词 */
  words?: boolean;
  /** 很小（左栏顶上那张）：竖排的题签认不出来，换成色带 */
  small?: boolean;
}

function hash(title: string): number {
  let h = 0x811c9dc5;
  for (const ch of title.trim()) h = Math.imul(h ^ (ch.codePointAt(0) ?? 0), 0x01000193) >>> 0;
  // 末尾再充分搅匀：颜色、版式各取一段，互不牵连
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

export function drawnCover(title: string, opts: CoverOptions = {}): { palette: number; layout: CoverLayout } {
  const h = hash(title);
  const palette = h % COVER_PALETTES;
  if (opts.art) return { palette, layout: "picture" };
  const pool: CoverLayout[] = opts.words ? ["band", "slip", "type", "words"] : ["band", "slip", "type"];
  const layout = pool[(h >>> 8) % pool.length];
  return { palette, layout: opts.small && layout === "slip" ? "band" : layout };
}
