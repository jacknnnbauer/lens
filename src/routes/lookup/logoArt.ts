// 翻牌拼出来的图：放大的 Lens 标志。卡片背面合起来是一整页书（一行行短线），每张只画自己那一块；
// 放大镜单独一层，盖在正中间，高亮的那一行换成正在查的词。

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

/** 放大镜在画面正中，大小以手柄不出画面为准 */
export function logoLayout(w: number, h: number, word: string): LogoLayout {
  const r = Math.max(4, Math.min(h * 0.33, w * 0.27, 300));
  return { cx: w / 2, cy: h / 2, r, font: Math.max(4, Math.min(r * 0.52, (r * 1.62) / ems(word))) };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const bar = (x: number, y: number, w: number, h: number, o: number) => `<rect x="${x}" y="${y - h / 2}" width="${w}" height="${h}" rx="${h / 2}" fill="#fff" opacity="${o}"/>`;

/** 整页书的 SVG；颜色取 --show-a / --show-b（见 cardShow） */
export function logoArt(w: number, h: number): string {
  // 固定种子：每张卡片各画一遍整幅图，短线必须一样才接得上
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let page = "";
  for (let y = ((h / 2) % 36) - 36; y < h + 36; y += 36)
    for (let x = 28; x < w - 28; ) {
      const l = Math.min(24 + rnd() * 92, w - 28 - x);
      if (l > 10) page += bar(x, y, l, 6, 0.13);
      x += l + 12;
    }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="display:block">` +
    `<defs><linearGradient id="show-bg" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${w}" y2="${h}"><stop stop-color="var(--show-a)"/><stop offset="1" stop-color="var(--show-b)"/></linearGradient></defs>` +
    `<rect width="${w}" height="${h}" fill="url(#show-bg)"/>${page}</svg>`
  );
}

/** 从整幅图里裁出一张卡片背面要画的那块 */
export function cropArt(svg: string, b: Box): string {
  return svg.replace(/width="[^"]*" height="[^"]*" viewBox="[^"]*"/, `width="${b.w}" height="${b.h}" viewBox="${b.x} ${b.y} ${b.w} ${b.h}"`);
}

/** 镜片中心离图的左、上边多远，整张图多大（按镜圈半径算）：右下留给手柄 */
export const GLASS = { pad: 1.15, size: 2.65 };

/** 放大镜的 SVG；镜片中心在 (0, 0) */
export function glassArt(r: number, font: number, word: string): string {
  const d = Math.SQRT1_2 * r;
  const side = r * GLASS.size;
  // 会动的几部分用 data-part 标出来（见 logoMotion），绕镜片中心缩放
  const lines = [-2, -1, 1, 2]
    .map((k) => `<g data-part="line">${bar(-r * (k % 2 ? 0.62 : 0.4), k * r * 0.42, r * (k % 2 ? 1.24 : 0.8), r * 0.09, 0.28)}</g>`)
    .join("");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}" viewBox="${-r * GLASS.pad} ${-r * GLASS.pad} ${side} ${side}" style="display:block">` +
    `<defs><linearGradient id="show-glint"><stop stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".34"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>` +
    `<clipPath id="show-glass"><circle r="${r * 0.94}"/></clipPath></defs>` +
    `<path d="M${d * 1.02} ${d * 1.02} ${d * 1.86} ${d * 1.86}" stroke="#fff" stroke-width="${r * 0.27}" stroke-linecap="round"/>` +
    `<circle r="${r * 1.1}" fill="var(--show-b)"/><g clip-path="url(#show-glass)">${lines}` +
    // 单词底下垫一条镜片底色，字行离得近时不会叠在一起
    `<rect x="${-r * 0.94}" y="${-font * 0.72}" width="${r * 1.88}" height="${font * 1.44}" fill="var(--show-b)"/>` +
    `<text data-part="word" text-anchor="middle" dominant-baseline="central" fill="#fff" style="font-family:var(--font-display, Georgia, serif);font-size:${font}px">${esc(word)}</text>` +
    `<g data-part="glint" opacity="0"><rect x="${-r * 0.3}" y="${-r * 1.2}" width="${r * 0.6}" height="${r * 2.4}" fill="url(#show-glint)" transform="rotate(24)"/></g></g>` +
    `<circle r="${r}" fill="none" stroke="#fff" stroke-width="${r * 0.13}"/></svg>`
  );
}

/** 放大镜的动画：从右下斜着滑进来、转正停住，字行展开、单词放大到位，一道反光扫过；endMs 前抬起来淡出，卡片再翻回去 */
export function logoMotion(glass: HTMLElement, r: number, startMs: number, endMs: number): Animation[] {
  const settle = "cubic-bezier(.2, .9, .25, 1.12)";
  const LEAVE = 340;
  const total = endMs - startMs;
  const out: Animation[] = [
    glass.animate(
      [
        { transform: `translate(${r * 0.8}px, ${r * 0.6}px) rotate(16deg) scale(.82)`, opacity: 0, easing: settle },
        { opacity: 1, offset: 260 / total },
        { transform: "translate(0px, 0px) rotate(0deg) scale(1)", offset: 1050 / total },
        { transform: "translate(0px, 0px) rotate(0deg) scale(1)", opacity: 1, offset: 1 - LEAVE / total, easing: "cubic-bezier(.5, 0, .8, .4)" },
        { transform: `translate(${r * 0.18}px, ${r * 0.14}px) rotate(5deg) scale(1.08)`, opacity: 0 },
      ],
      { delay: startMs, duration: total, fill: "both" },
    ),
  ];
  const each = (part: string, play: (el: Element, i: number) => Animation) => Array.from(glass.querySelectorAll(`[data-part="${part}"]`)).forEach((el, i) => out.push(play(el, i)));
  each("line", (el, i) => el.animate([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], { delay: startMs + 420 + i * 70, duration: 420, easing: "cubic-bezier(.2, .7, .2, 1)", fill: "both" }));
  each("word", (el) => el.animate([{ transform: "scale(.3)", opacity: 0 }, { opacity: 1, offset: 0.4 }, { transform: "scale(1)", opacity: 1 }], { delay: startMs + 500, duration: 620, easing: settle, fill: "both" }));
  each("glint", (el) =>
    el.animate(
      [
        { transform: `translateX(${-r * 1.5}px)`, opacity: 1 },
        { transform: `translateX(${r * 1.5}px)`, opacity: 1 },
      ],
      { delay: startMs + 1250, duration: 800, easing: "ease-in-out" },
    ),
  );
  return out;
}
