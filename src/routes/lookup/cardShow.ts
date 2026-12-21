// 词典卡片的动画：连按 5 次 Enter 或连点 5 次空白处，露出来的卡片随机来一段（单栏和卡片墙都行）。
// 拼图翻牌（背面合成一整页书，正中压一枚放大镜）、洗牌开扇（收成一叠、摊开、逐张抽一下、发回）、镜片滑过（放大经过的文字）。
// 卡片还没到屏幕上方时先滚过去。只动替身，不改顺序和内容；动画中按键、点击、滚动立刻还原。减少动画时只轻轻跳一下。

import { motionReduced } from "../../theme/motion";
import { useAppliedTheme } from "../../theme/useApplyTheme";
import { scrollRoot, viewTop } from "../../windows/main/scroll";
import { cropArt, GLASS, glassArt, logoArt, logoLayout, logoMotion } from "./logoArt";

export type ShowKind = "flip" | "fan" | "lens";
const KINDS: ShowKind[] = ["flip", "fan", "lens"];

/** 连击计数：windowMs 内第 count 次 hit 返回 true（然后重新计数） */
export function burstCounter(count: number, windowMs: number) {
  let hits: number[] = [];
  return {
    hit(now: number): boolean {
      hits = hits.filter((t) => now - t < windowMs);
      hits.push(now);
      if (hits.length < count) return false;
      hits = [];
      return true;
    },
    reset() {
      hits = [];
    },
  };
}

/** 随机挑一种，不和上一次相同 */
export function pickShow(last: ShowKind | null, random: () => number = Math.random): ShowKind {
  const pool = KINDS.filter((k) => k !== last);
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
}

/** 扇形里每张牌的角度（度）：左右对称，整把不超过 64 度、相邻不超过 15 度 */
export function fanAngles(n: number): number[] {
  if (n <= 1) return [0];
  const step = Math.min(15, 64 / (n - 1));
  return Array.from({ length: n }, (_, i) => Math.round((i - (n - 1) / 2) * step * 10) / 10);
}

/** 宽卡片上下翻，高卡片（卡片墙里）左右翻：绕短的方向转，近大远小才不夸张 */
export const flipAxis = (w: number, h: number): "X" | "Y" => (h > w ? "Y" : "X");

/** 相邻两张隔多久：卡片多时压缩，总共不超过 total */
export const stagger = (n: number, step: number, total: number): number => (n <= 1 ? 0 : Math.min(step, total / (n - 1)));

/** 翻过去、停住、翻回来（turn 是翻一次占全程的比例）。转动和抬起分开：
 *  每次转动从头到尾一条曲线，中途立起来时速度最快；拆成两段的话会在那儿顿一下 */
export function turnFrames(axis: "X" | "Y", turn: number) {
  const at = (deg: number) => `${axis.toLowerCase()} ${axis === "X" ? -deg || 0 : deg}deg`;
  const home = 1 - turn;
  return {
    rotate: [
      { rotate: at(0), offset: 0, easing: TURN },
      { rotate: at(180), offset: turn },
      { rotate: at(180), offset: home, easing: TURN },
      { rotate: at(360), offset: 1 },
    ],
    lift: [
      { translate: "0 0 0px", offset: 0, easing: LIFT },
      { translate: "0 0 70px", offset: turn / 2, easing: LIFT },
      { translate: "0 0 0px", offset: turn },
      { translate: "0 0 0px", offset: home, easing: LIFT },
      { translate: "0 0 70px", offset: home + turn / 2, easing: LIFT },
      { translate: "0 0 0px", offset: 1 },
    ],
  };
}

const RADIUS = 14;
/** 带脚本的词典在沙盒 iframe 里，替身要重新加载；最多等这么久 */
const FRAME_WAIT_MS = 900;
const SPRING = "linear(0, .009, .035 2.1%, .141 4.4%, .723 12.9%, .938 16.7%, 1.017 20.5%, 1.044 24.6%, 1.043 29%, 1.014 38.7%, .998 50%, 1)";
const TURN = "cubic-bezier(.45, .05, .25, 1)";
const LIFT = "cubic-bezier(.37, 0, .63, 1)";
const SHADOW = "color-mix(in srgb, #0b1020 24%, transparent)";

/** 一张卡片露出来的那一截（视口坐标） */
interface Shown {
  el: HTMLElement;
  /** 露出部分离卡片顶多远 */
  y0: number;
  x: number;
  y: number;
  w: number;
  h: number;
  cutTop: boolean;
  cutBottom: boolean;
}

function shownPart(el: HTMLElement): Shown | null {
  const r = el.getBoundingClientRect();
  const top = viewTop();
  const y = Math.max(r.top, top);
  const h = Math.min(r.bottom, window.innerHeight) - y;
  if (r.width <= 0 || h < 24) return null;
  return { el, y0: y - r.top, x: r.left, y, w: r.width, h, cutTop: r.top < top, cutBottom: r.bottom > window.innerHeight };
}

const css = (el: HTMLElement, style: Partial<CSSStyleDeclaration>) => Object.assign(el.style, style);

/** 复制一张卡片，连同 shadow DOM 里的词条正文 */
function cloneCard(s: Shown): HTMLElement {
  const copy = s.el.cloneNode(true) as HTMLElement;
  const from = [s.el, ...s.el.querySelectorAll<HTMLElement>("*")];
  const to = [copy, ...copy.querySelectorAll<HTMLElement>("*")];
  from.forEach((o, k) => {
    const root = o.shadowRoot;
    const c = to[k];
    if (!root || !c || c.shadowRoot) return;
    const sr = c.attachShadow({ mode: "open" });
    sr.append(...Array.from(root.childNodes, (n) => n.cloneNode(true)));
    sr.adoptedStyleSheets = root.adoptedStyleSheets;
  });
  copy.removeAttribute("id");
  copy.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
  const cs = getComputedStyle(s.el);
  css(copy, { margin: "0", width: `${s.w}px`, boxSizing: "border-box", font: cs.font, color: cs.color, boxShadow: "none", visibility: "visible" });
  return copy;
}

let running: (() => void) | null = null;
let last: ShowKind | null = null;

/** 这个事件要不要打断正在播的动画。刚开播的 0.8 秒里，连按、连点多出来的那几下不算 */
export function interrupts(e: { type: string; key?: string }, sinceMs: number, resized: boolean): boolean {
  if (e.type === "resize") return resized;
  const burst = e.type === "pointerdown" || (e.type === "keydown" && e.key === "Enter");
  return !(burst && sinceMs < 800);
}

/** 要往下滚多少，第一张卡片才到屏幕上方；差不多到了、或已经滚过了就是 0 */
export const scrollNeeded = (cardTop: number, top: number): number => (cardTop - top > 40 ? cardTop - top - 14 : 0);

const GLIDE_MS = 420;
let gliding = false;

/** 先把卡片滚到屏幕上方（上面有词汇网络等内容时），再播一段动画。途中按键、点击、滚轮就停下，不播了 */
export async function startCardShow(cards: HTMLElement[], word: string): Promise<void> {
  if (running || gliding) return;
  const root = scrollRoot();
  const by = motionReduced() ? 0 : scrollNeeded(Math.min(...cards.map((c) => c.getBoundingClientRect().top)), viewTop());
  if (by > 0) {
    gliding = true;
    const went = await glideBy(root, by);
    gliding = false;
    if (!went) return;
  }
  const there = cards.filter((c) => c.isConnected);
  if (there.length === cards.length) playCardShow(there, word);
}

function glideBy(root: HTMLElement, by: number): Promise<boolean> {
  return new Promise((resolve) => {
    const from = root.scrollTop;
    const began = performance.now();
    const kinds = ["keydown", "pointerdown", "wheel", "resize"];
    let frame = 0;
    const end = (ok: boolean) => {
      cancelAnimationFrame(frame);
      for (const t of kinds) window.removeEventListener(t, onInput, true);
      resolve(ok);
    };
    const onInput = (e: Event) => {
      if (interrupts(e as KeyboardEvent, performance.now() - began, true)) end(false);
    };
    for (const t of kinds) window.addEventListener(t, onInput, { capture: true, passive: true });
    const step = (now: number) => {
      const k = Math.min(1, Math.max(0, now - began) / GLIDE_MS);
      root.scrollTop = from + by * (k < 0.5 ? 4 * k ** 3 : 1 - (2 - 2 * k) ** 3 / 2);
      if (k < 1) frame = requestAnimationFrame(step);
      else end(true);
    };
    frame = requestAnimationFrame(step);
  });
}

/** 播一段动画；正在播、或没有卡片露出来时不播（返回 null） */
export function playCardShow(cards: HTMLElement[], word: string, kind: ShowKind = pickShow(last)): ShowKind | null {
  if (running) return null;
  // 结果刚浮上来的那段还没播完就直接到位，免得量到半路上的位置
  for (const el of cards) for (const a of el.getAnimations()) if (a.effect?.getComputedTiming().endTime !== Infinity) a.finish();
  const shown = cards
    .map(shownPart)
    .filter((s): s is Shown => s !== null)
    .sort((a, b) => a.y - b.y || a.x - b.x);
  if (shown.length === 0) return null;
  last = kind;

  const anims: Animation[] = [];
  const undo: Array<() => void> = [];
  let frame = 0;
  let stopped = false;
  const began = performance.now();
  const size = `${window.innerWidth}x${window.innerHeight}`;
  const onInput = (e: Event) => {
    if (interrupts(e as KeyboardEvent, performance.now() - began, `${window.innerWidth}x${window.innerHeight}` !== size)) stop();
  };
  const reveal: Array<() => void> = [];
  const stop = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(frame);
    for (const a of anims) a.cancel();
    for (const f of [...reveal, ...undo]) f();
    for (const t of ["keydown", "pointerdown", "wheel", "resize"]) window.removeEventListener(t, onInput, true);
    running = null;
  };
  running = stop;
  // 播完自己收尾；中途按键、点击、滚动、改窗口大小立刻还原
  for (const t of ["keydown", "pointerdown", "wheel", "resize"]) window.addEventListener(t, onInput, { capture: true, passive: true });
  // 自然播完时先在舞台底下把真卡片画好，过两帧再撤舞台，交接时不闪不顿
  const finish = () => {
    for (const f of reveal) f();
    requestAnimationFrame(() => requestAnimationFrame(stop));
  };
  const settle = () => void Promise.all(anims.map((a) => a.finished)).then(finish, () => undefined);

  if (motionReduced()) {
    for (const s of shown) anims.push(s.el.animate([{ transform: "none" }, { transform: "translateY(-4px)" }, { transform: "none" }], { duration: 300, easing: "ease-out" }));
    settle();
    return kind;
  }

  // 舞台只盖住滚动区（标题栏下面），转出去的部分裁掉；准备好之前看不见
  const top0 = viewTop();
  const stage = document.createElement("div");
  stage.setAttribute("aria-hidden", "true");
  stage.inert = true;
  css(stage, { position: "fixed", left: "0", right: "0", bottom: "0", top: `${top0}px`, overflow: "hidden", pointerEvents: "none", zIndex: "900", opacity: "0", perspective: "1600px", perspectiveOrigin: "50% 45%" });
  const dark = useAppliedTheme.getState().dark;
  stage.style.setProperty("--show-a", dark ? "color-mix(in srgb, var(--accent) 42%, #14161c)" : "color-mix(in srgb, var(--accent) 88%, white)");
  stage.style.setProperty("--show-b", dark ? "color-mix(in srgb, var(--accent) 20%, #14161c)" : "color-mix(in srgb, var(--accent) 76%, black)");
  document.body.appendChild(stage);
  undo.push(() => stage.remove());

  const start = kind === "flip" ? buildFlip(stage, top0, shown, word) : kind === "fan" ? buildFan(stage, top0, shown) : buildLens(stage, top0, shown);

  void framesReady(stage).then(() => {
    if (stopped) return;
    stage.style.opacity = "1";
    if (kind !== "lens")
      for (const { el } of shown) {
        const prev = el.style.visibility;
        el.style.visibility = "hidden";
        reveal.push(() => {
          el.style.visibility = prev;
        });
      }
    const step = start(anims);
    if (!step) return settle();
    const t0 = performance.now();
    const tick = (now: number) => {
      if (!step(Math.max(0, now - t0))) return finish();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  });
  return kind;
}

/** 立即结束正在播的动画并还原（页面卸载时用） */
export function stopCardShow(): void {
  running?.();
}

/** 替身里的 iframe 都画出来了（它们加载好会报高度）；没有 iframe 时马上就绪 */
function framesReady(stage: HTMLElement): Promise<void> {
  const waiting = new Set(Array.from(stage.querySelectorAll("iframe"), (f) => f.contentWindow as MessageEventSource | null));
  if (waiting.size === 0) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      resolve();
    };
    const onMessage = (e: MessageEvent) => {
      if ((e.data as { lensFrame?: boolean; type?: string } | null)?.type !== "height") return;
      waiting.delete(e.source);
      // 再等一帧，画面才真的上屏
      if (waiting.size === 0) requestAnimationFrame(finish);
    };
    const timer = setTimeout(finish, FRAME_WAIT_MS);
    window.addEventListener("message", onMessage);
  });
}

/** 播放：有自己逐帧算的就返回每帧函数（返回 false 表示播完） */
type Start = (anims: Animation[]) => ((ms: number) => boolean) | void;

function buildFlip(stage: HTMLElement, top0: number, shown: Shown[], word: string): Start {
  const left = Math.min(...shown.map((s) => s.x));
  const top = Math.min(...shown.map((s) => s.y));
  const w = Math.max(...shown.map((s) => s.x + s.w)) - left;
  const h = Math.max(...shown.map((s) => s.y + s.h)) - top;
  const art = logoArt(w, h);
  const { cx, cy, r, font } = logoLayout(w, h, word);

  const cards = shown.map((s) => {
    const card = document.createElement("div");
    css(card, { position: "absolute", left: `${s.x}px`, top: `${s.y - top0}px`, width: `${s.w}px`, height: `${s.h}px`, transformStyle: "preserve-3d", willChange: "rotate, translate" });
    const axis = flipAxis(s.w, s.h);
    const radius = `${s.cutTop ? 0 : RADIUS}px ${s.cutTop ? 0 : RADIUS}px ${s.cutBottom ? 0 : RADIUS}px ${s.cutBottom ? 0 : RADIUS}px`;
    const face = (): HTMLElement => {
      const f = document.createElement("div");
      css(f, { position: "absolute", inset: "0", overflow: "hidden", borderRadius: radius, backfaceVisibility: "hidden" });
      card.appendChild(f);
      return f;
    };
    const copy = cloneCard(s);
    css(copy, { position: "absolute", left: "0", top: `${-s.y0}px` });
    face().appendChild(copy);
    const back = face();
    back.style.transform = `rotate${axis}(180deg)`;
    back.innerHTML = cropArt(art, { x: s.x - left, y: s.y - top, w: s.w, h: s.h });
    stage.appendChild(card);
    return { card, axis, order: s.x - left + (s.y - top) };
  });

  // 放大镜单独一层，盖在所有卡片上面：正好居中，也不会被卡片之间的缝切开
  const glass = document.createElement("div");
  const at = r * GLASS.pad;
  css(glass, { position: "absolute", left: `${left + cx - at}px`, top: `${top - top0 + cy - at}px`, transformOrigin: `${at}px ${at}px`, opacity: "0", willChange: "transform, opacity" });
  glass.innerHTML = glassArt(r, font, word);
  stage.appendChild(glass);

  return (anims) => {
    // 翻过去以后留出时间放标志自己的动画
    const D = 4700;
    const turn = 900 / D;
    const gap = stagger(cards.length, 95, 700);
    // 最后一张快翻好时滑进来，第一张往回翻之前离开
    anims.push(...logoMotion(glass, r, 620 + gap * (cards.length - 1), 60 + D - 900));
    // 从左上往右下依次翻
    [...cards]
      .sort((a, b) => a.order - b.order)
      .forEach(({ card, axis }, i) => {
        const { rotate, lift } = turnFrames(axis, turn);
        // 晚一点点起步：替身先完整画上屏，头几帧才不丢
        const timing = { duration: D, delay: 60 + i * gap, fill: "both" as const };
        anims.push(card.animate(rotate, timing), card.animate(lift, timing));
      });
  };
}

function buildFan(stage: HTMLElement, top0: number, shown: Shown[]): Start {
  // 牌在屏幕上的大小；绕牌下方的一点摊开
  const CW = Math.max(190, Math.min(320, window.innerWidth * 0.3, (window.innerHeight - top0) * 0.3));
  const CH = CW * 1.39;
  const PIVOT = CH * 1.35;
  const px = window.innerWidth / 2;
  const py = top0 + (window.innerHeight - top0) * 0.52 - CH / 2 + PIVOT;
  const cards = shown.map((s, i) => {
    // 窄卡片整宽缩小；宽卡片缩到 0.55，只露左边一截，字还看得清
    const scale = Math.max(CW / s.w, 0.55);
    const cw = CW / scale;
    const ch = CH / scale;
    const box = document.createElement("div");
    const H = Math.max(s.h, ch);
    css(box, { position: "absolute", left: `${s.x}px`, top: `${s.y - top0}px`, width: `${s.w}px`, height: `${H}px`, transformOrigin: "0 0", zIndex: String(i), willChange: "transform" });
    const shade = document.createElement("div");
    css(shade, { position: "absolute", left: "0", top: "0", width: `${cw}px`, height: `${ch}px`, borderRadius: `${RADIUS / scale}px`, boxShadow: `0 ${14 / scale}px ${34 / scale}px ${SHADOW}`, opacity: "0" });
    const face = document.createElement("div");
    css(face, { position: "absolute", inset: "0", overflow: "hidden", background: "var(--card-bg, var(--panel))" });
    const copy = cloneCard(s);
    css(copy, { position: "absolute", left: "0", top: `${-s.y0}px` });
    face.appendChild(copy);
    // 牌的边：叠在一起时分得出一张张
    const edge = document.createElement("div");
    css(edge, { position: "absolute", left: "0", top: "0", width: `${cw}px`, height: `${ch}px`, borderRadius: `${RADIUS / scale}px`, boxShadow: `inset 0 0 0 ${1 / scale}px var(--line)`, opacity: "0" });
    box.append(shade, face, edge);
    stage.appendChild(box);
    return { s, box, shade, face, edge, scale, cw, ch, H };
  });

  return (anims) => {
    const n = cards.length;
    const angles = fanAngles(n);
    const T = { duration: 4300, fill: "both" as const };
    const each = stagger(n, 0.014, 0.06);
    const lift = stagger(n, 0.045, 0.19);
    cards.forEach(({ s, box, shade, face, edge, scale, cw, ch, H }, i) => {
      const jitter = [-3, 2.4, -1.6, 3.1][i % 4];
      const pose = (deg: number, up = 0) => `translate(${px - s.x}px, ${py - s.y}px) rotate(${deg}deg) translate(${-CW / 2}px, ${-PIVOT - up}px) scale(${scale})`;
      const home = "translate(0px, 0px) rotate(0deg) translate(0px, 0px) scale(1)";
      const late = i * each;
      const raise = 0.46 + i * lift;
      anims.push(
        box.animate(
          [
            { transform: home, offset: 0 },
            { transform: home, offset: late, easing: "cubic-bezier(.6, 0, .2, 1)" },
            { transform: pose(jitter), offset: 0.16 + late },
            { transform: pose(jitter), offset: 0.23, easing: SPRING },
            { transform: pose(angles[i]), offset: 0.44 },
            { transform: pose(angles[i]), offset: raise, easing: "ease-out" },
            { transform: pose(angles[i], 26), offset: raise + 0.04, easing: "ease-in-out" },
            { transform: pose(angles[i]), offset: raise + 0.09 },
            { transform: pose(angles[i]), offset: 0.78 + late, easing: "cubic-bezier(.5, 0, .15, 1)" },
            { transform: home, offset: 0.94 + late },
            { transform: home, offset: 1 },
          ],
          T,
        ),
      );
      const full = `inset(0px 0px ${H - s.h}px 0px round ${RADIUS}px)`;
      const card = `inset(0px ${Math.max(0, s.w - cw)}px ${H - ch}px 0px round ${RADIUS / scale}px)`;
      anims.push(
        face.animate(
          [
            { clipPath: full, offset: 0 },
            { clipPath: full, offset: late, easing: "cubic-bezier(.6, 0, .2, 1)" },
            { clipPath: card, offset: 0.16 + late },
            { clipPath: card, offset: 0.78 + late, easing: "cubic-bezier(.5, 0, .15, 1)" },
            { clipPath: full, offset: 0.94 + late },
            { clipPath: full, offset: 1 },
          ],
          T,
        ),
      );
      for (const x of [shade, edge]) anims.push(x.animate([{ opacity: 0 }, { opacity: 0, offset: 0.1 + late }, { opacity: 1, offset: 0.17 + late }, { opacity: 1, offset: 0.78 + late }, { opacity: 0, offset: 0.83 + late }, { opacity: 0 }], T));
    });
  };
}

function buildLens(stage: HTMLElement, top0: number, shown: Shown[]): Start {
  const left = Math.min(...shown.map((s) => s.x));
  const right = Math.max(...shown.map((s) => s.x + s.w));
  const top = Math.min(...shown.map((s) => s.y));
  const bottom = Math.max(...shown.map((s) => s.y + s.h));
  const wide = right - left > 900;
  const R = wide ? 165 : 112;
  const ZOOM = 1.55;
  const round = { position: "absolute", left: "0", top: "0", width: `${R * 2}px`, height: `${R * 2}px`, borderRadius: "50%", willChange: "transform" };
  const glass = document.createElement("div");
  css(glass, { ...round, overflow: "hidden", background: "var(--bg)" });
  const inner = document.createElement("div");
  css(inner, { position: "absolute", left: "0", top: "0", width: `${window.innerWidth}px`, height: `${window.innerHeight}px`, transformOrigin: "0 0", willChange: "transform" });
  for (const s of shown) {
    const part = document.createElement("div");
    css(part, { position: "absolute", left: `${s.x}px`, top: `${s.y - top0}px`, width: `${s.w}px`, height: `${s.h}px`, overflow: "hidden", borderRadius: `${RADIUS}px` });
    const copy = cloneCard(s);
    css(copy, { position: "absolute", left: "0", top: `${-s.y0}px` });
    part.appendChild(copy);
    inner.appendChild(part);
  }
  glass.appendChild(inner);
  const rim = document.createElement("div");
  css(rim, {
    ...round,
    boxShadow: `0 18px 44px ${SHADOW}, 0 3px 10px ${SHADOW}, inset 0 0 0 1.5px rgb(255 255 255 / .75), inset 0 0 0 2.5px ${SHADOW}, inset 0 10px 26px rgb(255 255 255 / .28), inset 0 -14px 30px rgb(11 16 32 / .13)`,
  });
  const shine = document.createElement("div");
  css(shine, { position: "absolute", left: "15%", top: "9%", width: "42%", height: "22%", borderRadius: "50%", transform: "rotate(-28deg)", background: "radial-gradient(closest-side, rgb(255 255 255 / .45), transparent)" });
  rim.appendChild(shine);

  const D = wide ? 6400 : 5200;
  const mid = (left + right) / 2;
  const half = (right - left) / 2;
  // 单栏文字多在左边，镜片就在左半边来回；卡片墙横扫整个宽度
  const cx = wide ? mid : left + (right - left) * 0.32;
  const amp = wide ? half * 0.82 : (right - left) * 0.22;
  const y0 = top - top0 + Math.min(R * 0.7, (bottom - top) / 2);
  const y1 = Math.max(y0, bottom - top0 - R * 0.7);
  const place = (ms: number): boolean => {
    const p = Math.min(1, ms / D);
    const q = p < 0.5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2;
    const x = cx - amp * Math.cos(q * Math.PI * (wide ? 3 : 4));
    const y = y0 + (y1 - y0) * q + Math.sin(p * Math.PI * 4) * 6;
    const k = p < 0.1 ? 1 - (1 - p / 0.1) ** 3 : p > 0.92 ? 1 - ((p - 0.92) / 0.08) ** 2 : 1;
    glass.style.transform = rim.style.transform = `translate(${x - R}px, ${y - R}px) scale(${Math.max(0.001, k)})`;
    glass.style.opacity = rim.style.opacity = String(Math.min(1, k * 1.6));
    inner.style.transform = `translate(${R - x * ZOOM}px, ${R - y * ZOOM}px) scale(${ZOOM})`;
    return p < 1;
  };
  place(0);
  stage.append(glass, rim);
  return () => place;
}
