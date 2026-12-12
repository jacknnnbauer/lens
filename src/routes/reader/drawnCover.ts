// 没有自带封面的书：按书名挑一组底色和一种图形，同一本书永远是同一张。

export const COVER_PALETTES = 6;
export const COVER_MOTIFS = 6;

export function drawnCover(title: string): { palette: number; motif: number } {
  let h = 0x811c9dc5;
  for (const ch of title.trim()) h = Math.imul(h ^ (ch.codePointAt(0) ?? 0), 0x01000193) >>> 0;
  // 低位混得不够匀，先搅一下
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = (h ^ (h >>> 12)) >>> 0;
  return { palette: h % COVER_PALETTES, motif: Math.floor(h / COVER_PALETTES) % COVER_MOTIFS };
}
