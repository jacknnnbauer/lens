// 图片放大的换算。k 是相对原尺寸的倍数；x、y 是图片中心离窗口中心多远。

export interface Size {
  w: number;
  h: number;
}

export interface Zoom {
  k: number;
  x: number;
  y: number;
}

/** 最多放到整图的多少倍 */
const MAX = 8;
/** 比窗口小的图打开时最多放到原尺寸的多少倍：再大就糊了 */
const SMALL = 2;

/** 整张图刚好放得下的倍数 */
export const fitScale = (img: Size, view: Size) => Math.min(view.w / img.w, view.h / img.h, SMALL);

/** 图比窗口宽（高）的方向才能挪，最多挪到边 */
export function clampPan(z: Zoom, img: Size, view: Size): Zoom {
  const limit = (v: number, room: number) => (room <= 0 ? 0 : Math.max(-room, Math.min(room, v)));
  return { k: z.k, x: limit(z.x, (img.w * z.k - view.w) / 2), y: limit(z.y, (img.h * z.k - view.h) / 2) };
}

/** 以 at（离窗口中心多远）为中心再放大 by 倍 */
export function zoomAt(z: Zoom, by: number, at: { x: number; y: number }, img: Size, view: Size, fit: number): Zoom {
  const k = Math.max(fit, Math.min(fit * MAX, z.k * by));
  const r = k / z.k;
  return clampPan({ k, x: at.x - (at.x - z.x) * r, y: at.y - (at.y - z.y) * r }, img, view);
}
