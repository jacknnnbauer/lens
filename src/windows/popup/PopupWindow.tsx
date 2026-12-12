// 迷你弹窗：常驻隐藏，取词后由 Rust 定位并显示。拖动边缘调大小，拖动搜索行空白处移动。
// 键盘：Enter 在主窗口打开 · Tab/Shift+Tab 切换词典 · Alt+←/→ 语境句多带一句 · Ctrl+P 钉住 · Esc 关闭
// （说明在设置 › 快捷键，小窗里不再显示提示栏）。
// 失焦 300ms 后自动隐藏（钉住时除外）。

import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { SentenceCtx } from "../../components/ContextSenseCard";
import { useInAppLookup } from "../../components/inAppLookup";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { extend } from "../../components/ContextSentence";
import { cardKey } from "../../components/lookupCard/cardKeys";
import { ContextBox, cycleDict, LookupCard, moreSentence, sourceClass } from "../../components/lookupCard/LookupCard";
import { copyCard, DEFAULT_COPY } from "../../copy/copy";
import { translatable } from "../../translate/detect";
import { hidePopup, onCapture, onCaptureUrl, openInMain, saveClipContext, type CaptureEvent } from "../../ipc/capture";
import { splitWords } from "../../components/sentence";
import { clipSentence } from "./clipSentence";
import { Toast } from "../../components/Toast";
import { SourceLink } from "../../components/SourceLink";
import { extendContext } from "../../ipc/history";
import { subscribeLookupEvents, useLookup } from "../../stores/lookup";
import { useSaveWord } from "../../stores/save";
import { useSettings } from "../../stores/settings";
import { useApplyTheme } from "../../theme/useApplyTheme";
import styles from "./PopupWindow.module.css";
import { tr } from "../../i18n";

const BLUR_HIDE_MS = 300;
const DRAG = { "data-tauri-drag-region": true } as React.HTMLAttributes<HTMLElement>;

/** 扩展后的语境句（多带了前后句）→ 「当前语境」要的格式 */
function sentenceOf(e: { text: string; hlStart: number; hlEnd: number }): SentenceCtx {
  return { sentence: e.text, hlStart: e.hlStart, hlEnd: e.hlEnd };
}

export function PopupWindow() {
  useInAppLookup(null);
  const loadSettings = useSettings((s) => s.load);
  const { handle, cards, done, suggestions, search } = useLookup();
  useApplyTheme();

  const [capture, setCapture] = useState<CaptureEvent | null>(null);
  const [value, setValue] = useState("");
  const [tab, setTab] = useState<string | null>(null);
  const [extra, setExtra] = useState({ before: 0, after: 0 });
  const [pinned, setPinned] = useState(false);
  const pinnedRef = useRef(false);
  pinnedRef.current = pinned;
  // 告诉 Rust：钉住时再查词，小窗留在原处、不跟着光标走
  useEffect(() => {
    void invoke("set_popup_pinned", { pinned }).catch(() => undefined);
  }, [pinned]);
  const input = useRef<HTMLInputElement>(null);
  // 收藏时带上本次划词的语境句；改词重查后就不再是那句的语境了
  const captureMatches = capture != null && handle != null && handle.query === capture.text;
  // 剪贴板里是一整句（程序不对外提供文字时）：铺开成可点的词，点了的词用这句当语境
  const clip = clipSentence(capture);
  const [picked, setPicked] = useState<{ start: number; end: number; word: string; contextId: number | null } | null>(null);
  const pickedMatches = clip != null && picked != null && handle != null && handle.query === picked.word;
  const copyCfg = useSettings((s) => s.settings?.copy) ?? DEFAULT_COPY;
  const { saved, save, enabled: canSave } = useSaveWord(
    handle?.normalized || handle?.query,
    cards,
    captureMatches ? capture.contextId : pickedMatches ? picked.contextId : null,
  );
  const autoSave = useSettings((s) => s.settings?.capture.autoSave) ?? false;
  /** 已自动收藏过的那次划词（每次划词只自动收一次；整句里点的词各收一次） */
  const autoSaved = useRef<string | null>(null);

  const lookupWord = useCallback(
    (q: string) => {
      setValue(q);
      setTab(null);
      void search(q, { commit: true });
    },
    [search],
  );

  // 订阅：查询结果、取词、补发的 URL、窗口失焦
  useEffect(() => {
    let hideTimer: ReturnType<typeof setTimeout> | undefined;
    const subs = [
      subscribeLookupEvents(),
      onCapture((e) => {
        // 每次弹出都重读设置，主窗口里改的主题在这里也生效
        void loadSettings();
        setCapture(e);
        setPicked(null);
        setExtra({ before: 0, after: 0 });
        setTab(null);
        setValue(e.text);
        // 划词是明确的查询：有命中就连同语境句记入历史
        if (e.text) void useLookup.getState().search(e.text, { commit: true, contextId: e.contextId });
        else useLookup.getState().clear();
        requestAnimationFrame(() => {
          input.current?.focus();
          input.current?.select();
        });
      }),
      onCaptureUrl(({ id, url }) => {
        setCapture((c) => (c && c.id === id ? { ...c, source: { ...c.source, url } } : c));
      }),
      getCurrentWindow().onFocusChanged(({ payload: focused }) => {
        clearTimeout(hideTimer);
        if (!focused && !pinnedRef.current) hideTimer = setTimeout(() => void hidePopup(), BLUR_HIDE_MS);
      }),
    ];
    void loadSettings();
    return () => {
      clearTimeout(hideTimer);
      for (const s of subs) void s.then((off) => off());
    };
  }, [loadSettings]);

  const hits = cards.filter((c) => c.status === "hit");

  // 设置为「自动加入生词本」：这次划词能收藏（有命中；或开了「查不到也收藏」且已查完）就收藏一次（连同语境句）。
  // 剪贴板整句本身不收，收的是在句中点的词（语境句存好之后）
  const autoKey = !capture
    ? null
    : clip
      ? pickedMatches && picked.contextId != null
        ? `${capture.id}:${picked.start}`
        : null
      : captureMatches
        ? `${capture.id}`
        : null;
  useEffect(() => {
    if (!autoSave || autoKey == null || !canSave || autoSaved.current === autoKey) return;
    autoSaved.current = autoKey;
    void save();
  }, [autoSave, autoKey, canSave, save]);

  // 点剪贴板整句里的词：先把这句存成它的语境（来源是取词时的程序），再带着语境查
  const pickWord = async (start: number, end: number) => {
    if (!clip || !capture) return;
    const word = clip.slice(start, end);
    setPicked({ start, end, word, contextId: null });
    setValue(word);
    setTab(null);
    const id = await saveClipContext(word, clip, [start, end], capture.source.app, capture.source.windowTitle).catch(() => null);
    setPicked((p) => (p && p.start === start && p.end === end ? { ...p, contextId: id } : p));
    void search(word, { commit: true, contextId: id });
  };

  // 多带了前后句：写回已存的语境句，历史和生词本里看到的就是扩展后的句子
  useEffect(() => {
    const c = capture?.sentence;
    const id = capture?.contextId;
    if (!c || id == null || (extra.before === 0 && extra.after === 0)) return;
    const ext = extend(c, extra.before, extra.after);
    const t = setTimeout(() => void extendContext(id, ext.text, ext.hlStart, ext.hlEnd).catch((e) => console.warn("更新语境句失败", e)), 300);
    return () => clearTimeout(t);
  }, [capture, extra]);
  const active = hits.find((c) => c.id === tab) ?? hits[0];
  const ctx = capture?.sentence ?? null;
  // 小窗单独的开关（设置 › 取词）；没设过跟随布局里的「当前语境」
  const showContextSense = useSettings((s) => s.settings?.capture?.popupContextSense ?? s.settings?.layout.showContextSense) ?? true;
  const [pasted, setPasted] = useState<(SentenceCtx & { query: string }) | null>(null);

  // 整句翻译：划的就是一整句 → 翻这句（放最上面）；划的是词 → 翻它所在的句子，连同 Alt+←/→ 多带的前后句（放释义后面）
  const translation = (() => {
    if (!capture || !captureMatches) return null;
    if (translatable(capture.text)) return { top: true, sentence: capture.text, before: ctx?.before[ctx.before.length - 1] ?? null, after: ctx?.after[0] ?? null };
    if (!ctx) return null;
    const ext = extend(ctx, extra.before, extra.after);
    if (!translatable(ext.text)) return null;
    return { top: false, sentence: ext.text, before: ctx.before[ctx.before.length - 1 - extra.before] ?? null, after: ctx.after[extra.after] ?? null };
  })();

  const onKeyDown = (e: React.KeyboardEvent) => {
    const k = cardKey(e);
    if (!k) return;
    if (k === "copy" && !active) return;
    if ((k === "moreBefore" || k === "moreAfter") && !ctx) return;
    e.preventDefault();
    if (k === "close") void hidePopup();
    else if (k === "nextDict" || k === "prevDict") {
      // 滚到下一本 / 上一本词典的卡片（复制等操作针对这本）
      const next = cycleDict(cards, active?.id ?? null, k === "nextDict" ? 1 : -1, "pcard");
      if (next) setTab(next);
    } else if (k === "pin") setPinned((p) => !p);
    else if (k === "save") void save();
    else if (k === "copy") {
      // 复制当前词典；Markdown 末尾附上语境句
      const ext = ctx && captureMatches ? extend(ctx, extra.before, extra.after) : null;
      void copyCard(
        active,
        copyCfg.defaultFormat,
        copyCfg,
        ext && capture
          ? {
              sentence: ext.text,
              hlStart: ext.hlStart,
              hlEnd: ext.hlEnd,
              title: capture.source.windowTitle,
              url: capture.source.url,
              app: capture.source.app,
              date: new Date(),
            }
          : null,
      );
    } else if (ctx) setExtra((x) => moreSentence(ctx, x, k === "moreBefore" ? "before" : "after"));
  };

  const submit = () => {
    const q = value.trim();
    if (!q) return;
    // 改过词就在弹窗里查；没改就展开到主窗口
    if (q !== handle?.query.trim()) lookupWord(q);
    else void openInMain(q);
  };

  const source = capture?.source;

  const usePasted = pasted && pasted.query === handle?.query ? pasted : null;
  const senseCtx = usePasted ?? (pickedMatches ? { sentence: clip, hlStart: picked.start, hlEnd: picked.end } : ctx && captureMatches ? sentenceOf(extend(ctx, extra.before, extra.after)) : null);
  const sourceLine = source && <SourceLink src={source} className={sourceClass} />;

  return (
    <div className={styles.popup} role="dialog" aria-label={tr("查词弹窗")} onKeyDown={onKeyDown}>
      <LookupCard
        input={{ value, onChange: setValue, onSubmit: submit, ref: input }}
        save={{ saved, enabled: canSave, run: () => void save() }}
        pin={{ on: pinned, toggle: () => setPinned((p) => !p) }}
        result={{ query: handle ? handle.normalized || handle.query : null, cards, done, suggestions, activeId: active?.id ?? null }}
        onLookup={lookupWord}
        sense={
          showContextSense
            ? {
                ctx: senseCtx,
                hideSentence: !usePasted,
                onPick: (w, c) => {
                  setPasted({ ...c, query: w });
                  lookupWord(w);
                },
              }
            : null
        }
        translation={translation}
        sentence={ctx && { ctx, extra, setExtra }}
        source={sourceLine}
        emptyNote={clip && captureMatches ? tr("复制来的是一整句，点下面句子里的词查。") : null}
        idPrefix="pcard"
        dragProps={DRAG}
        clip={
          clip &&
          !ctx && (
            <ContextBox title={tr("复制来的整句 · 点词查")} dragProps={DRAG}>
              <p className={styles.clipSentence}>
                {splitWords(clip).map((w, i, all) => (
                  <Fragment key={w.start}>
                    {clip.slice(i === 0 ? 0 : all[i - 1].end, w.start)}
                    <button
                      type="button"
                      className={styles.clipWord}
                      data-on={(pickedMatches && picked.start === w.start) || undefined}
                      onClick={() => void pickWord(w.start, w.end)}
                    >
                      {w.text}
                    </button>
                  </Fragment>
                ))}
                {clip.slice(splitWords(clip).slice(-1)[0]?.end ?? 0)}
              </p>
              {sourceLine}
            </ContextBox>
          )
        }
      />

      <Toast />
    </div>
  );
}
