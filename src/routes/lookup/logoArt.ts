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
  // 会动的几部分用 data-part 标出来（见 logoMotion）；绕镜片中心缩放、旋转
  const origin = `style="transform-origin:${cx}px ${cy}px"`;
  const lines = [-2, -1, 1, 2]
    .map((k) => `<g data-part="line" ${origin}>${bar(cx - r * (k % 2 ? 0.62 : 0.4), cy + k * r * 0.42, r * (k % 2 ? 1.24 : 0.8), r * 0.09, 0.28)}</g>`)
    .join("");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="display:block">` +
    `<defs><linearGradient id="show-bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="var(--show-a)"/><stop offset="1" stop-color="var(--show-b)"/></linearGradient>` +
    `<linearGradient id="show-glint"><stop stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".34"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>` +
    `<clipPath id="show-glass"><circle cx="${cx}" cy="${cy}" r="${r * 0.94}"/></clipPath></defs>` +
    `<rect width="${w}" height="${h}" fill="url(#show-bg)"/>${page}` +
    `<g data-part="glass" ${origin}>` +
    `<path d="M${cx + d * 1.02} ${cy + d * 1.02} ${cx + d * 1.86} ${cy + d * 1.86}" stroke="#fff" stroke-width="${r * 0.27}" stroke-linecap="round"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${r * 1.1}" fill="var(--show-b)"/><g clip-path="url(#show-glass)">${lines}` +
    // 单词底下垫一条镜片底色，字行离得近时不会叠在一起
    `<rect x="${cx - r * 0.94}" y="${cy - font * 0.72}" width="${r * 1.88}" height="${font * 1.44}" fill="var(--show-b)"/>` +
    `<text data-part="word" x="${cx}" y="${cy}" text-anchor="middle" dominant-baseline="central" fill="#fff" style="font-family:var(--font-display, Georgia, serif);font-size:${font}px;transform-origin:${cx}px ${cy}px">${esc(word)}</text>` +
    `<g data-part="glint" opacity="0"><rect x="${cx - r * 0.3}" y="${cy - r * 1.2}" width="${r * 0.6}" height="${r * 2.4}" fill="url(#show-glint)" transform="rotate(24 ${cx} ${cy})"/></g></g>` +
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#fff" stroke-width="${r * 0.13}"/></g></svg>`
  );
}

/** 从整幅图里裁出一张卡片背面要画的那块：只画自己那么大；放大镜滑进来也碰不到的卡片，把会动的部分拿掉，省得跟着重画 */
export function cropArt(svg: string, b: Box, cx: number, cy: number, r: number): string {
  const own = svg.replace(/width="[^"]*" height="[^"]*" viewBox="[^"]*"/, `width="${b.w}" height="${b.h}" viewBox="${b.x} ${b.y} ${b.w} ${b.h}"`);
  // 镜片从右下滑进来，手柄也在右下，所以右、下两边多留
  const reached = b.x < cx + r * 2.8 && b.x + b.w > cx - r * 1.2 && b.y < cy + r * 2.8 && b.y + b.h > cy - r * 1.2;
  if (reached) return own;
  const at = own.indexOf('<g data-part="glass"');
  return at < 0 ? own : own.slice(0, at) + "</svg>";
}

/** 标志自己的动画：放大镜从右下斜着滑进来、转正停住，字行展开、单词放大到位，最后一道反光扫过。
 *  每张卡片背面各有一份图，都用同一条时间线（从 startMs 起），拼起来才对得上 */
export function logoMotion(root: ParentNode, r: number, startMs: number): Animation[] {
  const out: Animation[] = [];
  const each = (part: string, play: (el: Element, i: number) => Animation) => Array.from(root.querySelectorAll(`[data-part="${part}"]`)).forEach((el, i) => out.push(play(el, i)));
  const settle = "cubic-bezier(.2, .9, .25, 1.12)";
  each("glass", (el) =>
    el.animate([{ transform: `translate(${r * 0.55}px, ${r * 0.4}px) rotate(16deg) scale(.82)` }, { transform: "translate(0px, 0px) rotate(0deg) scale(1)" }], { delay: startMs, duration: 1050, easing: settle, fill: "both" }),
  );
  each("line", (el, i) => el.animate([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], { delay: startMs + 560 + (i % 4) * 70, duration: 420, easing: "cubic-bezier(.2, .7, .2, 1)", fill: "both" }));
  each("word", (el) => el.animate([{ transform: "scale(.3)", opacity: 0 }, { opacity: 1, offset: 0.4 }, { transform: "scale(1)", opacity: 1 }], { delay: startMs + 640, duration: 620, easing: settle, fill: "both" }));
  each("glint", (el) =>
    el.animate(
      [
        { transform: `translateX(${-r * 1.5}px)`, opacity: 1 },
        { transform: `translateX(${r * 1.5}px)`, opacity: 1 },
      ],
      { delay: startMs + 1420, duration: 800, easing: "ease-in-out" },
    ),
  );
  return out;
}
