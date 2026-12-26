// 卡片墙的排版：在导出窗口里量每张卡片的高度，挑栏数、横跨几栏、字号，尽量排进一张 A3；
// 实在放不下就从第二张起接着分栏排。拼法本身在 wallPack.ts。

import type { Paper } from "../export-templates/template";
import type { TypeSpec } from "../theme/type";
import { holes, place, settle, type Placed } from "./wallPack";

const MARGIN = 52;
const GAP = 18;
const TOP = 48;
/** 页脚占的地方 */
const FOOT = 52;
/** 词头字号：短边的十分之一左右（约占纸宽四分之一），太长的词再缩 */
const WORD = 0.104;
const Z_MAX = 1.4;
/** 释义 17px × 0.5 ≈ 6.4 磅，和纸质词典差不多；再小就看不清了 */
const Z_MIN = 0.5;
const Z_STEP = 0.02;
/** 接着排的时候用的字号 */
const Z_FLOW = 0.6;
/** 一栏的宽度（折合成正常字号），太窄太宽都不好读 */
const COL = { min: 290, best: 400, max: 520 };

/** 纸张的像素大小（96dpi），往小里取整，免得多出一页 */
export function sheetSize(paper: Paper): { w: number; h: number } {
  return paper === "a3" ? { w: 1122, h: 1587 } : { w: 1587, h: 1122 };
}

interface Best {
  cost: number;
  z: number;
  cols: number;
  cards: Placed[];
  top: number;
  spans: number[];
  /** 补不上的空档 */
  gaps: number;
}

export function layoutWall(root: HTMLElement, paper: Paper, type: { spec: TypeSpec; head: string }): { sheets: "one" | "many"; z: number } {
  const { w, h } = sheetSize(paper);
  const wall = root.querySelector<HTMLElement>(".wall");
  const sheet = wall?.querySelector<HTMLElement>(".wall-sheet");
  const word = sheet?.querySelector<HTMLElement>("h1");
  if (!wall || !sheet || !word) return { sheets: "one", z: 1 };
  wall.style.setProperty("--wall-w", `${w}px`);
  wall.style.setProperty("--wall-h", `${h}px`);
  const inner = w - 2 * MARGIN;
  const cards = Array.from(sheet.querySelectorAll<HTMLElement>("article"));
  const inside = cards.map((c) => c.querySelector<HTMLElement>(".wall-in"));

  const headBottom = placeHead(sheet, word, inner, Math.min(w, h) * WORD, type);
  const avail = h - FOOT - headBottom;
  wall.style.setProperty("--wall-head", `${headBottom}px`);

  const seen = new Map<string, number>();
  const wear = (i: number, z: number, span: number, width: number) => {
    cards[i].style.width = `${width}px`;
    cards[i].style.setProperty("--z", String(z));
    inside[i]?.setAttribute("data-cols", String(span));
  };
  const height = (i: number, z: number, span: number, width: number): number => {
    const key = `${i}|${z}|${span}|${width}`;
    const known = seen.get(key);
    if (known !== undefined) return known;
    wear(i, z, span, width);
    const got = Math.ceil(cards[i].getBoundingClientRect().height);
    seen.set(key, got);
    return got;
  };
  const widthOf = (span: number, cols: number) => ((inner - GAP * (cols - 1)) / cols) * span + GAP * (span - 1);

  // 内容少的时候不硬拉到页底，留白比空卡片好看
  const floorOf = (top: number) => (top > avail * 0.7 ? avail : top);

  /** 这个字号、这个栏数下最好的拼法 */
  const tryPack = (z: number, cols: number, best: Best | null): Best | null => {
    const one = cards.map((_, i) => height(i, z, 1, widthOf(1, cols)));
    if (one.reduce((a, b) => a + b + GAP, 0) > (avail + GAP) * cols * 1.02) return best;
    // 只让最高的几张试着横跨，组合不会太多
    const tall = one.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]).slice(0, 5).map((v) => v[1]);
    for (let n = 0; n < 3 ** tall.length; n++) {
      const spans = cards.map(() => 1);
      let q = n;
      for (const i of tall) {
        spans[i] = 1 + (q % 3);
        q = Math.floor(q / 3);
      }
      if (spans.some((s) => s > cols)) continue;
      const heights = spans.map((s, i) => (s === 1 ? one[i] : height(i, z, s, widthOf(s, cols))));
      // 横着拉得太扁的不要
      if (heights.some((v, i) => v > avail || (spans[i] > 1 && v < 150 && cards.length > 1))) continue;
      const got = place(spans, heights, cols, GAP);
      if (!got || got.top > avail) continue;
      const ragged = got.sky.reduce((a, b) => a + got.top + GAP - b, 0) / cols;
      const done = settle(got.cards, cols, GAP, floorOf(got.top));
      const gaps = holes(done, cols, GAP, floorOf(got.top));
      const cost = ragged + (got.waste * 3) / cols + (avail - got.top) * 0.6 + gaps * 20;
      if (!best || cost < best.cost) best = { cost, z, cols, cards: done, top: got.top, spans, gaps };
    }
    return best;
  };

  // 先按面积估一个字号，从那里往小里试，不用从最大的开始
  const cols1 = Math.max(1, Math.round(inner / COL.best));
  const area = cards.reduce((a, _, i) => a + height(i, 1, 1, widthOf(1, cols1)) + GAP, 0) / cols1;
  const start = Math.min(Z_MAX, Math.round((Math.sqrt(avail / Math.max(1, area)) * 1.1) / Z_STEP) * Z_STEP);
  // 找到不留空档的就用；只有带空档的，再往小里试几档，还没有就算了
  let best: Best | null = null;
  let spare: Best | null = null;
  for (let z = start; z >= Z_MIN - 1e-6 && !best && !(spare && z < spare.z * 0.88); z -= Z_STEP) {
    const size = Math.round(z * 100) / 100;
    for (let cols = 2; cols <= 6; cols++) {
      const reads = widthOf(1, cols) / size;
      if (reads >= COL.min && reads <= COL.max) best = tryPack(size, cols, best);
    }
    if (best && best.gaps > 1) {
      spare ??= best;
      best = null;
    }
  }
  best ??= spare;

  if (best) {
    const { cols, z, spans } = best;
    best.cards.forEach((p, i) => {
      wear(i, z, spans[i], widthOf(p.span, cols));
      Object.assign(cards[i].style, { left: `${MARGIN + p.x * (widthOf(1, cols) + GAP)}px`, top: `${headBottom + p.y}px`, height: `${p.h}px` });
    });
    return { sheets: "one", z };
  }

  // 放不下：第一张留词头，卡片分栏接着排，跨页的卡片上下都留边
  const flow = document.createElement("div");
  flow.className = "wall-flow";
  flow.style.setProperty("--cols", String(Math.max(2, Math.round(inner / (COL.best * Z_FLOW)))));
  cards.forEach((c, i) => {
    c.removeAttribute("style");
    c.style.setProperty("--z", String(Z_FLOW));
    inside[i]?.setAttribute("data-cols", "1");
    flow.append(c);
  });
  sheet.style.height = `${headBottom}px`;
  wall.dataset.sheets = "many";
  sheet.after(flow);
  const foot = sheet.querySelector(".wall-foot");
  if (foot) flow.after(foot);
  return { sheets: "many", z: Z_FLOW };
}

/** 词头、音标、日期的大小和位置；返回卡片从哪里开始 */
function placeHead(sheet: HTMLElement, word: HTMLElement, inner: number, size: number, type: { spec: TypeSpec; head: string }): number {
  const ipa = sheet.querySelector<HTMLElement>(".wall-ipa");
  const date = sheet.querySelector<HTMLElement>(".wall-date");
  const ipaSize = Math.max(20, size * 0.22);
  if (ipa) ipa.style.fontSize = `${ipaSize}px`;
  const beside = (ipa ? ipa.getBoundingClientRect().width + 26 : 0) + (date ? date.getBoundingClientRect().width + 40 : 0);
  word.style.fontSize = "100px";
  const width = word.getBoundingClientRect().width;
  const fs = Math.min(size, (Math.max(inner * 0.4, inner - beside) / width) * 100);
  word.style.fontSize = `${fs}px`;

  // 字的实际高度：按笔画对齐，不按行高
  const pen = document.createElement("canvas").getContext("2d");
  if (!pen) return TOP + fs * 1.3;
  pen.font = `${type.spec.weight} 100px ${type.head}`;
  const m = pen.measureText(word.textContent ?? "");
  const em = fs / 100;
  const line = (fs - (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent) * em) / 2;
  const base = TOP + m.actualBoundingBoxAscent * em;
  word.style.left = `${MARGIN + m.actualBoundingBoxLeft * em}px`;
  word.style.top = `${base - line - m.fontBoundingBoxAscent * em}px`;
  if (ipa) {
    ipa.style.left = `${MARGIN + width * em + 24}px`;
    ipa.style.top = `${base - ipaSize * 0.8}px`;
  }
  if (date) date.style.top = `${base - 13}px`;
  return base + m.actualBoundingBoxDescent * em + 34;
}
