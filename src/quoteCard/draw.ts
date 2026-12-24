// 在 Canvas 上画句子卡片。三种纸色和软件主题无关：图片是要发给别人看的。

import { tr } from "../i18n";
import { BRIEF_FONT, FOOT_FONT, LEMMA_FONT, NOTE_FONT, PAD, W, type QuoteLayout } from "./layout";

export type Paper = "rice" | "white" | "night";
export const PAPERS: Paper[] = ["rice", "white", "night"];

const COLORS: Record<Paper, { bg: string; ink: string; sub: string; faint: string; accent: string; rule: string }> = {
  rice: { bg: "#f6f1e7", ink: "#2b2620", sub: "#6b6255", faint: "#a99d8c", accent: "#b9562f", rule: "#ddd3c2" },
  white: { bg: "#ffffff", ink: "#1d1d1f", sub: "#5f6168", faint: "#a3a5ab", accent: "#2f5fc4", rule: "#e6e7ea" },
  night: { bg: "#1d2026", ink: "#ebe7de", sub: "#aaa79e", faint: "#73757c", accent: "#e3a45c", rule: "#363a42" },
};

export function drawQuote(ctx: CanvasRenderingContext2D, l: QuoteLayout, paper: Paper) {
  const c = COLORS[paper];
  const put = (s: string, x: number, y: number, font: string, color: string) => {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.fillText(s, x, y);
    return ctx.measureText(s).width;
  };
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.fillStyle = c.bg;
  ctx.fillRect(0, 0, W, l.height);
  for (const line of l.lines) {
    let x = PAD;
    for (const r of line.runs) x += put(r.text, x, line.y, l.font, r.word ? c.accent : c.ink);
  }
  for (const n of l.note) put(n.text, PAD, n.y, NOTE_FONT, c.sub);
  if (l.rule !== null) {
    ctx.fillStyle = c.rule;
    ctx.fillRect(PAD, l.rule, 72, 3);
  }
  for (const w of l.words) {
    put(w.lemma, PAD, w.y, LEMMA_FONT, c.accent);
    if (w.brief) put(w.brief, w.briefX, w.y, BRIEF_FONT, c.sub);
  }
  if (l.source) put(l.source, PAD, l.footY, FOOT_FONT, c.faint);
  ctx.textAlign = "right";
  put(tr("词镜 Lens"), W - PAD, l.footY, FOOT_FONT, c.faint);
  ctx.textAlign = "left";
}
