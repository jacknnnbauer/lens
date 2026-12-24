// 句子卡片窗口：一条划线做成图片。点卡片换纸色，点词条去掉它；复制、存成图片。
// 谁都能打开它：useQuoteCard.getState().show(…)（阅读页的批注卡片、摘录的右键菜单）。

import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { useModalFocus } from "../components/modalFocus";
import { copyCanvas, saveCanvas } from "../export/canvasImage";
import { safeFileName } from "../export-templates/template";
import { tr } from "../i18n";
import { savedWordsIn } from "../ipc/scan";
import { readPref, writePref } from "../routes/reader/prefs";
import { canvasMeasure } from "../weekly/drawCard";
import dialog from "../weekly/WeeklyDialog.module.css";
import { drawQuote, PAPERS, type Paper } from "./draw";
import { layoutQuote, W, wordAt, type CardWord, type QuoteLayout } from "./layout";
import styles from "./QuoteCardDialog.module.css";

export interface QuoteSource {
  quote: string;
  note: string | null;
  title: string;
  chapter: string;
}

const PAPER_KEY = "lens.quote.paper";

export const useQuoteCard = create<{ source: QuoteSource | null; show: (s: QuoteSource) => void; close: () => void }>((set) => ({
  source: null,
  show: (source) => set({ source }),
  close: () => set({ source: null }),
}));

export function QuoteCardDialog() {
  const source = useQuoteCard((s) => s.source);
  return source && <QuoteCard key={source.quote} source={source} onClose={useQuoteCard.getState().close} />;
}

function QuoteCard({ source, onClose }: { source: QuoteSource; onClose: () => void }) {
  const quote = source.quote.replace(/\s+/g, " ").trim();
  const [words, setWords] = useState<CardWord[] | null>(null);
  const [paper, setPaper] = useState<Paper>(() => readPref<Paper>(PAPER_KEY, "rice", (v) => PAPERS.includes(v as Paper)));
  const [ready, setReady] = useState(false);
  const [onWord, setOnWord] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layout = useRef<QuoteLayout | null>(null);

  useEffect(() => {
    let alive = true;
    savedWordsIn(quote).then(
      (w) => alive && setWords(w),
      () => alive && setWords([]),
    );
    return () => {
      alive = false;
    };
  }, [quote]);

  // 等字体加载好再画，免得第一次画出来是替代字体
  useEffect(() => {
    const el = canvas.current;
    if (!el || !words) return;
    let alive = true;
    void document.fonts.ready.then(() => {
      const ctx = el.getContext("2d");
      if (!alive || !ctx) return;
      const l = layoutQuote({ quote, note: source.note, source: [source.title, source.chapter].filter(Boolean).join(" · "), words }, canvasMeasure(ctx));
      layout.current = l;
      el.height = l.height;
      drawQuote(ctx, l, paper);
      setReady(true);
    });
    return () => {
      alive = false;
    };
  }, [quote, source, words, paper]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const box = useRef<HTMLDivElement>(null);
  useModalFocus(box, true, canvas);

  const nextPaper = () => {
    const next = PAPERS[(PAPERS.indexOf(paper) + 1) % PAPERS.length];
    setPaper(next);
    writePref(PAPER_KEY, next);
  };
  const at = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const l = layout.current;
    if (!l) return null;
    const r = e.currentTarget.getBoundingClientRect();
    const k = W / r.width;
    return wordAt(l, (e.clientX - r.left) * k, (e.clientY - r.top) * k);
  };

  return (
    <div className={dialog.backdrop} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} className={dialog.dialog} role="dialog" aria-modal="true" aria-label={tr("句子卡片")}>
        <div className={dialog.stage}>
          <canvas
            ref={canvas}
            width={W}
            height={W}
            role="button"
            tabIndex={0}
            aria-label={tr("点一下换纸色")}
            className={`${dialog.card} ${styles.card}`}
            data-ready={ready || undefined}
            title={onWord ? tr("点一下，卡片上不放这个词") : tr("点一下换纸色")}
            onMouseMove={(e) => setOnWord(at(e) !== null)}
            onClick={(e) => {
              const word = at(e);
              if (word === null) nextPaper();
              else setWords((w) => w?.filter((x) => x.lemma !== word) ?? null);
            }}
            onKeyDown={(e) => {
              if (e.key !== "Enter" && e.key !== " ") return;
              e.preventDefault();
              nextPaper();
            }}
          />
        </div>
        <footer className={dialog.foot}>
          <button type="button" className={dialog.ghost} onClick={onClose}>
            {tr("关闭")}
          </button>
          <span className={dialog.spacer} />
          <button type="button" className={dialog.ghost} disabled={!ready} onClick={() => canvas.current && void copyCanvas(canvas.current)}>
            {tr("复制图片")}
          </button>
          <button
            type="button"
            className={dialog.primary}
            disabled={!ready}
            onClick={() => canvas.current && void saveCanvas(canvas.current, `${safeFileName(quote.split(" ").slice(0, 6).join(" ")) || "lens"}.png`, tr("已保存图片"))}
          >
            {tr("存成图片")}
          </button>
        </footer>
      </div>
    </div>
  );
}
