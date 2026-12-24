// 点正文里的图：铺满窗口看。滚轮以指针为中心放大，拖动，双击在整图和原尺寸之间切换；点空白或 Esc 回到书页。
// 开合都从图在书页上的位置展开、收回。

import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { tr } from "../../i18n";
import { motionReduced } from "../../theme/motion";
import { clampPan, fitScale, zoomAt, type Size, type Zoom } from "./zoomMath";
import styles from "./ImageZoom.module.css";

const MS = 220;
/** 四周留的空（下面要放图注） */
const EDGE = { w: 48, h: 64 };

export interface ZoomedImage {
  src: string;
  size: Size;
  caption: string;
  /** 书页上的那张图：开合时从它的位置来、回到它那里 */
  from: HTMLImageElement;
}

/** 点的这张图能不能放大：句子里的小图、还没载入的不能 */
export function zoomable(img: HTMLImageElement): ZoomedImage | null {
  const r = img.getBoundingClientRect();
  if (!img.complete || Math.min(img.naturalWidth, img.naturalHeight, r.width, r.height) < 48) return null;
  const text = (img.closest("figure")?.querySelector("figcaption")?.textContent ?? "").replace(/\s+/g, " ").trim();
  const alt = img.alt.trim();
  // 很多书的 alt 是文件名或「Image」，不算图注
  const named = /^(?:image|img|images?\d*|alt|cover|picture|photo|figure|图片|插图|封面)?[\s\d_-]*$|\.(?:jpe?g|png|gif|svg|webp)$|^https?:/i.test(alt);
  return { src: img.currentSrc || img.src, size: { w: img.naturalWidth, h: img.naturalHeight }, caption: text || (named ? "" : alt), from: img };
}

export function ImageZoom({ image, onClose }: { image: ZoomedImage; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pic = useRef<HTMLImageElement>(null);
  const at = useRef<Zoom>({ k: 1, x: 0, y: 0 });
  const closing = useRef(false);
  const { size, from } = image;

  const view = (): Size => ({ w: window.innerWidth, h: window.innerHeight });
  const fit = useCallback(() => {
    const v = view();
    return fitScale(size, { w: v.w - 2 * EDGE.w, h: v.h - 2 * EDGE.h });
  }, [size]);
  const put = useCallback((z: Zoom, smooth = false) => {
    at.current = z;
    const el = pic.current;
    if (!el) return;
    // 放大以后图会盖到图注那里：先藏起来
    dialog.current?.toggleAttribute("data-close", z.k > fit() * 1.02);
    el.style.transition = smooth && !motionReduced() ? `transform ${MS}ms cubic-bezier(0.2, 0.7, 0.2, 1)` : "none";
    el.style.transform = `translate(-50%, -50%) translate(${z.x}px, ${z.y}px) scale(${z.k})`;
  }, [fit]);
  /** 书页上那张图现在的位置 */
  const home = useCallback((): Zoom | null => {
    const r = from.isConnected ? from.getBoundingClientRect() : null;
    if (!r?.width) return null;
    const v = view();
    return { k: r.width / size.w, x: r.left + r.width / 2 - v.w / 2, y: r.top + r.height / 2 - v.h / 2 };
  }, [from, size]);

  useLayoutEffect(() => {
    dialog.current?.showModal();
    const start = home();
    if (start) put(start);
    void pic.current?.offsetWidth;
    put({ k: fit(), x: 0, y: 0 }, true);
    dialog.current?.setAttribute("data-on", "");
  }, [home, put, fit]);

  const done = useRef(onClose);
  done.current = onClose;
  const close = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    dialog.current?.removeAttribute("data-on");
    const to = home();
    if (to) put(to, true);
    setTimeout(() => done.current(), motionReduced() ? 0 : MS);
  }, [home, put]);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    const point = (e: MouseEvent) => ({ x: e.clientX - window.innerWidth / 2, y: e.clientY - window.innerHeight / 2 });
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      put(zoomAt(at.current, Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0018)), point(e), size, view(), fit()));
    };
    const dbl = (e: MouseEvent) => {
      if (e.target !== pic.current) return;
      const f = fit();
      // 整图就差不多是原尺寸时，双击放到两倍
      const full = Math.abs(1 - f) < 0.1 || f > 1 ? f * 2 : 1;
      put(at.current.k > f * 1.02 ? { k: f, x: 0, y: 0 } : zoomAt(at.current, full / at.current.k, point(e), size, view(), f), true);
    };
    const resize = () => put({ k: fit(), x: 0, y: 0 });
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("dblclick", dbl);
    window.addEventListener("resize", resize);
    return () => {
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("dblclick", dbl);
      window.removeEventListener("resize", resize);
    };
  }, [put, fit, size]);

  const onPointerDown = (e: React.PointerEvent<HTMLImageElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    const start = { ...at.current };
    const from = { x: e.clientX, y: e.clientY };
    el.setPointerCapture(e.pointerId);
    el.dataset.drag = "";
    const move = (m: PointerEvent) => put(clampPan({ k: start.k, x: start.x + m.clientX - from.x, y: start.y + m.clientY - from.y }, size, view()));
    const up = () => {
      delete el.dataset.drag;
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };

  return (
    <dialog
      ref={dialog}
      className={styles.zoom}
      aria-label={image.caption || tr("图片")}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target !== pic.current) close();
      }}
    >
      <img ref={pic} src={image.src} alt={image.caption} width={size.w} height={size.h} draggable={false} onPointerDown={onPointerDown} />
      {image.caption && <p className={styles.caption}>{image.caption}</p>}
    </dialog>
  );
}
