// 翻牌背面的图：放大的 Lens 标志。放大镜里高亮的那一行换成正在查的词，四周一行行短线是书页。
// 整幅图横跨露出来的所有卡片，每张卡片的背面只画自己那一块，合起来才是完整的标志。

/** 相对整幅图左上角的一张卡片 */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LogoLayout {
  cx: number;
  cy: number;
  /** 镜圈半径 */
  r: number;
  font: number;
}

const HAN = /[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]/;
/** 大约几个字宽：汉字算 1，拉丁字母算 0.54 */
const ems = (s: string) => Math.max(0.6, Array.from(s).reduce((n, c) => n + (HAN.test(c) ? 1 : 0.54), 0));

const clamp = (v: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));

/** 镜片放哪、多大：单词落在最靠近中间的那张卡片里，不被卡片之间的缝切断；镜圈和手柄都不出画面 */
export function logoLayout(cards: Box[], w: number, h: number, word: string): LogoLayout {
  const off = (b: Box) => Math.hypot(clamp(w / 2, b.x, b.x + b.w) - w / 2, clamp(h / 2, b.y, b.y + b.h) - h / 2) + Math.abs(b.x + b.w / 2 - w / 2) * 0.5;
  // 只露出一条边的卡片放不下单词，尽量不选
  const roomy = cards.filter((b) => b.h >= 72);
  const pool = roomy.length > 0 ? roomy : cards;
  const card = pool.reduce((a, b) => (off(b) < off(a) ? b : a));
  const cx = card.x + card.w / 2;
  const half = Math.min(card.h / 2, 110);
  const cy = clamp(h / 2, card.y + half, card.y + card.h - half);
  const r = Math.max(4, Math.min(h * 0.41, w * 0.27, cy * 0.86, (h - cy) * 0.68, cx * 0.86, (w - cx) * 0.68));
  const n = ems(word);
  const font = Math.max(4, Math.min(half * 1.12, (r * 1.62) / n, (card.w * 0.84) / n));
  return { cx, cy, r, font };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const bar = (x: number, y: number, w: number, h: number, o: number) => `<rect x="${x}" y="${y - h / 2}" width="${w}" height="${h}" rx="${h / 2}" fill="#fff" opacity="${o}"/>`;

/** 整幅图的 SVG；颜色取 --show-a / --show-b（见 cardShow） */
export function logoArt(cards: Box[], w: number, h: number, word: string): string {
  const { cx, cy, r, font } = logoLayout(cards, w, h, word);
  // 固定种子：每张卡片各画一遍整幅图，短线必须一样才接得上
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let page = "";
  for (let y = (cy % 36) - 36; y < h + 36; y += 36)
    for (let x = 28; x < w - 28; ) {
      const l = Math.min(24 + rnd() * 92, w - 28 - x);
      if (l > 10) page += bar(x, y, l, 6, 0.13);
      x += l + 12;
    }
  const d = Math.SQRT1_2 * r;
  const lines = [-2, -1, 1, 2].map((k) => bar(cx - r * (k % 2 ? 0.62 : 0.4), cy + k * r * 0.42, r * (k % 2 ? 1.24 : 0.8), r * 0.09, 0.28)).join("");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="display:block">` +
    `<defs><linearGradient id="show-bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="var(--show-a)"/><stop offset="1" stop-color="var(--show-b)"/></linearGradient>` +
    `<clipPath id="show-glass"><circle cx="${cx}" cy="${cy}" r="${r * 0.92}"/></clipPath></defs>` +
    `<rect width="${w}" height="${h}" fill="url(#show-bg)"/>${page}` +
    `<path d="M${cx + d * 1.02} ${cy + d * 1.02} ${cx + d * 1.86} ${cy + d * 1.86}" stroke="#fff" stroke-width="${r * 0.27}" stroke-linecap="round"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${r * 1.1}" fill="var(--show-b)"/><g clip-path="url(#show-glass)">${lines}</g>` +
    // 单词底下垫一条镜片底色，字行离得近时不会叠在一起
    `<rect x="${cx - r * 0.86}" y="${cy - font * 0.72}" width="${r * 1.72}" height="${font * 1.44}" fill="var(--show-b)"/>` +
    `<text x="${cx}" y="${cy}" text-anchor="middle" dominant-baseline="central" fill="#fff" style="font-family:var(--font-display, Georgia, serif);font-size:${font}px">${esc(word)}</text>` +
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#fff" stroke-width="${r * 0.13}"/></svg>`
  );
}
