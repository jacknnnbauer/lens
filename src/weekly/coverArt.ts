// 在 Canvas 上画封面：有自带的用自带的，没有的照书架上那张的颜色和版式画（省掉作者）。

import { bookUrl } from "../dict-render/lensUrl";
import type { ArticleMeta } from "../ipc/articles";
import { drawnCover, type CoverLayout } from "../routes/reader/drawnCover";
import { fitTitle, TITLE_LINE } from "./coverTitle";
import { FONT } from "./layout";

export type DrawCover = (ctx: CanvasRenderingContext2D, book: ArticleMeta, x: number, y: number, w: number) => void;

function load(book: ArticleMeta, path: string | null): Promise<HTMLImageElement | null> {
  if (!path) return Promise.resolve(null);
  return new Promise((done) => {
    const img = new Image();
    img.crossOrigin = "anonymous"; // 不然画上去以后存不成图片
    img.onload = () => done(img.naturalWidth > 0 ? img : null);
    img.onerror = () => done(null);
    img.src = bookUrl(book.id, path);
  });
}

/** 占满 w×h，多出来的裁掉；at 是竖着从哪里裁（0 顶 – 1 底） */
function fill(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number, at: number) {
  const k = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const sw = w / k;
  const sh = h / k;
  ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) * at, sw, sh, x, y, w, h);
}

const light = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return 0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255);
};

/** 书名在哪（占封面宽、高的比例）、最大多大、写在哪种颜色上 */
const TITLE: Record<CoverLayout, { box: [number, number, number, number]; start: number; on: "bg" | "ink"; center?: boolean }> = {
  band: { box: [0.08, 0.29, 0.84, 0.42], start: 0.17, on: "ink", center: true },
  slip: { box: [0.08, 0.29, 0.84, 0.42], start: 0.17, on: "ink", center: true },
  type: { box: [0.09, 0.06, 0.82, 0.68], start: 0.24, on: "bg" },
  words: { box: [0.09, 0.55, 0.82, 0.28], start: 0.17, on: "ink" },
  picture: { box: [0.08, 0.72, 0.84, 0.24], start: 0.15, on: "bg" },
};

/** 先把要用的图都取来，再给出画法 */
export async function coverPainter(books: ArticleMeta[]): Promise<DrawCover> {
  const art = new Map(
    await Promise.all(
      books.map(async (b) => {
        const own = await load(b, b.cover);
        return [b.id, { own, picture: own ? null : await load(b, b.art) }] as const;
      }),
    ),
  );
  const look = getComputedStyle(document.documentElement);
  return (ctx, book, x, y, w) => {
    const h = w * 1.5;
    const { own = null, picture = null } = art.get(book.id) ?? {};
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, [2, 5, 5, 2]);
    ctx.clip();
    if (own) fill(ctx, own, x, y, w, h, 0.5);
    else {
      const { palette, layout } = drawnCover(book.title, { art: !!picture, words: !!book.artWords, small: true });
      const color = (k: string) => look.getPropertyValue(`--cover-${palette + 1}-${k}`).trim();
      const [bg, ink, acc] = [color("bg"), color("ink"), color("acc")];
      const box = (c: string, l: number, t: number, bw: number, bh: number) => {
        ctx.fillStyle = c;
        ctx.fillRect(x + l * w, y + t * h, bw * w, bh * h);
      };
      box(bg, 0, 0, 1, 1);
      if (layout === "picture" && picture) {
        // 两色印刷：亮的当纸，暗的当线
        const [paper, line] = light(bg) > light(ink) ? [bg, ink] : [ink, bg];
        const area = [x + 0.08 * w, y + 0.055 * h, 0.84 * w, 0.63 * h] as const;
        ctx.save();
        ctx.beginPath();
        ctx.rect(...area);
        ctx.clip();
        ctx.fillStyle = paper;
        ctx.fillRect(...area);
        ctx.globalCompositeOperation = "multiply";
        ctx.filter = "grayscale(1) contrast(1.15)";
        fill(ctx, picture, ...area, 0.2);
        ctx.filter = "none";
        ctx.globalCompositeOperation = "lighten";
        ctx.fillStyle = line;
        ctx.fillRect(...area);
        ctx.restore();
      } else if (layout === "band") {
        box(ink, 0, 0.24, 1, 0.52);
        box(acc, 0, 0.26, 1, 0.011);
        box(acc, 0, 0.729, 1, 0.011);
        ctx.strokeStyle = acc;
        ctx.lineWidth = 0.016 * w;
        ctx.beginPath();
        ctx.arc(x + w / 2, y + 0.88 * h, 0.045 * w, 0, Math.PI * 2);
        ctx.stroke();
      } else if (layout === "words") box(ink, 0, 0.52, 1, 0.34);
      else box(acc, 0.09, 0.82, 0.14, 0.01);

      const t = TITLE[layout];
      const [tx, ty, tw, th] = [x + t.box[0] * w, y + t.box[1] * h, t.box[2] * w, t.box[3] * h];
      const font = (size: number) => `600 ${size}px ${FONT.serif}`;
      const { size, lines } = fitTitle(book.title, tw, th, t.start * w, 0.095 * w, (s, px) => {
        ctx.font = font(px);
        return ctx.measureText(s).width;
      });
      ctx.font = font(size);
      ctx.fillStyle = t.on === "ink" ? bg : ink;
      ctx.textAlign = t.center ? "center" : "left";
      const top = t.center ? ty + (th - lines.length * size * TITLE_LINE) / 2 : ty;
      lines.forEach((s, i) => ctx.fillText(s, t.center ? tx + tw / 2 : tx, top + (i + 0.82) * size * TITLE_LINE));
    }
    ctx.restore();
    ctx.save();
    ctx.strokeStyle = "rgba(43, 38, 32, 0.16)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, [2, 5, 5, 2]);
    ctx.stroke();
    ctx.restore();
  };
}
