// 阅读页的词旁卡片：界面和取词小窗同一套（LookupCard），是浮在正文上的一层，不抢焦点，← → 仍能翻页。
// 收起：点别处、再点这个词、Esc、翻页、滚动；钉住后只有 Esc 和取消钉住才收，再点别的词在原处换词。
// 放上方还是下方在弹出时就定下，内容多了只在原处变高，不跳来跳去。

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type HTMLAttributes } from "react";
import { createPortal } from "react-dom";
import type { SentenceCtx } from "../../components/ContextSenseCard";
import { extend } from "../../components/ContextSentence";
import { setCardLookup } from "../../components/inAppLookup";
import { cardKey } from "../../components/lookupCard/cardKeys";
import { cycleDict, LookupCard, moreSentence, sourceClass, type Extra } from "../../components/lookupCard/LookupCard";
import { copyCard, DEFAULT_COPY } from "../../copy/copy";
import { tr } from "../../i18n";
import type { ContextSentence } from "../../ipc/capture";
import { extendContext } from "../../ipc/history";
import { setContextSense, wordId } from "../../ipc/words";
import { useContextSense } from "../../stores/contextSense";
import { useLookup } from "../../stores/lookup";
import { canSave } from "../../stores/save";
import { useSettings } from "../../stores/settings";
import { toast } from "../../stores/toast";
import { translatable } from "../../translate/detect";
import { placeCard, type Box } from "./placeCard";
import styles from "./WordCard.module.css";

/** 词典还没查完时先按这么高挑上方还是下方 */
const LIKELY_HEIGHT = 380;
const MARGIN = 8;

export interface CardPlace {
  side: "above" | "below";
  left: number;
  /** 卡片靠词的那条边 */
  edge: number;
  width: number;
  maxHeight: number;
}

/** 卡片放哪：大小用取词小窗的设置（旧默认值按新默认算，和小窗一致） */
export function cardPlace(word: Box, area: Box): CardPlace {
  const c = useSettings.getState().settings?.capture;
  const old = !c || (c.popupWidth === 480 && c.popupHeight === 560);
  const width = Math.min(old ? 420 : Math.max(320, c.popupWidth), area.right - area.left - 2 * MARGIN);
  const maxHeight = old ? 640 : Math.max(260, c.popupHeight);
  const p = placeCard(word, area, { width, maxHeight, height: Math.min(LIKELY_HEIGHT, maxHeight) });
  return { side: p.side, left: p.left, edge: p.side === "below" ? p.top : p.top + Math.min(LIKELY_HEIGHT, p.maxHeight), width, maxHeight: p.maxHeight };
}

/** 选中的文字占的地方；跨栏时只算第一栏里的，免得把两页都算进去 */
export function wordBox(range: Range): Box {
  const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0);
  const first = rects[0] ?? range.getBoundingClientRect();
  const box = { left: first.left, top: first.top, right: first.right, bottom: first.bottom };
  for (const r of rects.slice(1)) {
    if (r.bottom <= box.top) break;
    box.left = Math.min(box.left, r.left);
    box.right = Math.max(box.right, r.right);
    box.bottom = Math.max(box.bottom, r.bottom);
  }
  return box;
}

interface Props {
  /** 现在查的词（改过就是改后的） */
  word: string;
  place: CardPlace;
  /** 点的那个词所在的元素；滚动时判断卡片是不是跟词分开了 */
  target: Element | null;
  context: { id: number | null; sentence: ContextSentence | null };
  /** 书名 · 章节名 */
  source: string;
  pinned: boolean;
  onPin: (on: boolean) => void;
  /** 改了词再查：仍算同一处，收藏时带着原句 */
  onRequery: (w: string) => void;
  /** 在释义里点词、双击词：在卡片里换成那个词 */
  onLookup: (w: string) => void;
  /** 展开右栏看完整释义 */
  onExpand: () => void;
  /** by：点了哪里而收起 */
  onClose: (by?: Element | null) => void;
  saved: boolean;
  /** 这次点词已经连同这句收藏了：之后换意思要跟着改 */
  linked: boolean;
  onSave: () => void;
}

/** 滑块、勾选框里没有字可打，卡片的快捷键照样管用 */
const EDITABLE = "input:not([type='range'], [type='checkbox']), textarea, select, [contenteditable]:not([contenteditable='false'])";

export function WordCard({ word, place, target, context, source, pinned, onPin, onRequery, onLookup, onExpand, onClose, saved, linked, onSave }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const look = useLookup();
  // 刚点了新词、结果还没来：不显示上一个词的释义
  const ready = look.handle?.query.trim() === word;
  const cards = useMemo(() => (ready ? look.cards : []), [ready, look.cards]);
  const hits = cards.filter((c) => c.status === "hit");
  const [value, setValue] = useState(word);
  useEffect(() => setValue(word), [word]);
  const [tab, setTab] = useState<string | null>(null);
  const active = hits.find((c) => c.id === tab) ?? hits[0];
  const copyCfg = useSettings((s) => s.settings?.copy) ?? DEFAULT_COPY;
  const saveUnmatched = useSettings((s) => s.settings?.wordbook?.saveUnmatched) ?? true;
  const showSense = useSettings((s) => s.settings?.capture?.popupContextSense ?? s.settings?.layout.showContextSense) ?? true;
  const enabled = ready && look.done && canSave(cards, saveUnmatched);

  // ── 语境句 ──
  const ctx = context.sentence;
  const [extra, setExtra] = useState<Extra>({ before: 0, after: 0 });
  useEffect(() => setExtra({ before: 0, after: 0 }), [ctx]);
  const ext = useMemo(() => (ctx ? extend(ctx, extra.before, extra.after) : null), [ctx, extra]);
  // 卡片里换查别的词以后，这句就不再是它的语境
  const own = !!ctx && ctx.sentence.slice(ctx.hlStart, ctx.hlEnd).replace(/\s+/g, " ").trim().toLowerCase() === word.toLowerCase();
  // 多带了前后句：写回已存的语境句，历史和生词本里看到的就是扩展后的句子
  const ctxId = context.id;
  useEffect(() => {
    if (!ext || ctxId === null || (extra.before === 0 && extra.after === 0)) return;
    const t = setTimeout(() => void extendContext(ctxId, ext.text, ext.hlStart, ext.hlEnd).catch((e) => console.warn("更新语境句失败", e)), 300);
    return () => clearTimeout(t);
  }, [ext, ctxId, extra]);
  const [pasted, setPasted] = useState<(SentenceCtx & { query: string }) | null>(null);
  const usePasted = pasted && pasted.query === word ? pasted : null;
  const translation =
    own && ctx && ext && translatable(ext.text)
      ? { top: false, sentence: ext.text, before: ctx.before[ctx.before.length - 1 - extra.before] ?? null, after: ctx.after[extra.after] ?? null, auto: false }
      : null;

  // 收藏后换了意思（点备选、让 AI 判断）：存下的这句跟着改
  const sense = useContextSense((s) => s.sense);
  const senseBy = useContextSense((s) => s.source);
  useEffect(() => {
    if (!linked || !own || ctxId === null || !sense || !senseBy || senseBy === "auto") return;
    void wordId(word)
      .then(async (id) => {
        if (id === null) return;
        await setContextSense(id, ctxId, sense);
        toast(tr("这句里的意思改为：{sense}", { sense }));
      })
      .catch(() => undefined);
    // 只在意思变了时同步
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sense, senseBy]);

  // 在卡片的释义里查词：就在卡片里换
  const lookupRef = useRef(onLookup);
  lookupRef.current = onLookup;
  const lookup = useCallback((w: string) => lookupRef.current(w), []);
  useEffect(() => {
    setCardLookup(lookup);
    return () => setCardLookup(null);
  }, [lookup]);

  const submit = () => {
    const q = value.trim();
    if (!q) return;
    if (q === word) onExpand();
    else onRequery(q);
  };

  // ── 快捷键 ── 赶在主窗口前面处理：Alt+←/→ 在主窗口里是后退、前进
  const onKey = useRef<(e: KeyboardEvent) => void>(() => undefined);
  onKey.current = (e) => {
    const at = e.target instanceof Element ? e.target : null;
    const inside = !!at && !!box.current?.contains(at);
    // 正在别处打字（写笔记、改标题）、开着对话框时不管
    if (document.querySelector("dialog[open]") || (!inside && at?.closest(EDITABLE))) return;
    const take = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.key === "Enter" && !e.isComposing && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
      if (at?.closest(`${EDITABLE}, button, a, summary`)) return;
      take();
      return onExpand();
    }
    const k = cardKey(e);
    if (!k) return;
    if (k === "nextDict" || k === "prevDict") {
      if (!inside) return;
      take();
      const next = cycleDict(cards, active?.id ?? null, k === "nextDict" ? 1 : -1, "rcard");
      if (next) setTab(next);
      return;
    }
    take();
    if (k === "close") onClose();
    else if (k === "pin") onPin(!pinned);
    else if (k === "save") {
      if (enabled) onSave();
    } else if (k === "copy") {
      if (active)
        void copyCard(
          active,
          copyCfg.defaultFormat,
          copyCfg,
          own && ext ? { sentence: ext.text, hlStart: ext.hlStart, hlEnd: ext.hlEnd, title: source, url: null, app: null, date: new Date() } : null,
        );
    } else if (ctx) setExtra((x) => moreSentence(ctx, x, k === "moreBefore" ? "before" : "after"));
  };

  // ── 收起 ──
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const key = (e: KeyboardEvent) => onKey.current(e);
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);
  useEffect(() => {
    if (pinned) return;
    const down = (e: MouseEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      // 双击的第二下不算：第一下刚把卡片点出来
      if (e.detail > 1 || (t && box.current?.contains(t))) return;
      close.current(t);
    };
    const scroll = (e: Event) => {
      if (target && e.target instanceof Node && e.target.contains(target)) close.current();
    };
    const resize = () => close.current();
    window.addEventListener("mousedown", down, true);
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("mousedown", down, true);
      window.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", resize);
    };
  }, [pinned, target]);

  // ── 拖动 ── 按住搜索行、语境句标题的空白处
  const [moved, setMoved] = useState<{ left: number; top: number } | null>(null);
  const dragged = useRef(false);
  const onPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    const el = box.current;
    if (e.button !== 0 || !el || (e.target as Element).closest("input, button, a")) return;
    e.stopPropagation();
    const r = el.getBoundingClientRect();
    const from = { x: e.clientX, y: e.clientY };
    dragged.current = false;
    const move = (m: PointerEvent) => {
      const dx = m.clientX - from.x;
      const dy = m.clientY - from.y;
      if (!dragged.current && Math.abs(dx) + Math.abs(dy) < 4) return;
      dragged.current = true;
      m.preventDefault();
      setMoved({
        left: Math.max(MARGIN, Math.min(r.left + dx, window.innerWidth - r.width - MARGIN)),
        top: Math.max(MARGIN, Math.min(r.top + dy, window.innerHeight - 80)),
      });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  const drag: HTMLAttributes<HTMLElement> = { onPointerDown };

  const style: CSSProperties = moved
    ? { left: moved.left, top: moved.top, width: place.width, maxHeight: Math.min(Math.max(place.maxHeight, 320), window.innerHeight - moved.top - MARGIN) }
    : { left: place.left, width: place.width, maxHeight: place.maxHeight, ...(place.side === "below" ? { top: place.edge } : { bottom: window.innerHeight - place.edge }) };

  return createPortal(
    <div
      ref={box}
      className={styles.card}
      style={style}
      role="dialog"
      aria-label={tr("查词卡片")}
      data-word-card=""
      data-pinned={pinned || undefined}
      // 拖完松手不算点了搜索行，别把光标放进输入框
      onClickCapture={(e) => {
        if (!dragged.current) return;
        dragged.current = false;
        e.preventDefault();
      }}
    >
      <LookupCard
        input={{ value, onChange: setValue, onSubmit: submit }}
        save={{ saved, enabled, run: onSave }}
        pin={{ on: pinned, toggle: () => onPin(!pinned) }}
        result={{ query: word, cards, done: ready && look.done, suggestions: ready ? look.suggestions : [], activeId: active?.id ?? null }}
        onLookup={lookup}
        sense={
          showSense
            ? {
                ctx: usePasted ?? (own && ext ? { sentence: ext.text, hlStart: ext.hlStart, hlEnd: ext.hlEnd } : null),
                hideSentence: !usePasted,
                onPick: (w, c) => {
                  setPasted({ ...c, query: w });
                  lookup(w);
                },
              }
            : null
        }
        translation={translation}
        sentence={ctx && { ctx, extra, setExtra }}
        source={source && <span className={sourceClass}>{source}</span>}
        idPrefix="rcard"
        dragProps={drag}
      />
    </div>,
    document.body,
  );
}
