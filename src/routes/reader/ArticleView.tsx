// 阅读视图：中间是排好版的文章；「释义 / 生词」放在主窗口的右侧栏里（标题栏右上角开关）。
// 点一个词（或拖选一个短语）就在词旁弹出卡片（右栏开着时在右栏里查）；所在句子存为语境句，查到后自动收进生词本（可关）。
// 生词按词频标在正文上（可关），「生词」页列出全文的生词，可批量收藏、标记认识。
// 双击正文空白处进入编辑（所见即所得 / 源码，只改 Lens 里的这份），保存后重新排版、重新扫描。
// 「导出」把标注过的原文和词汇表导出成 PDF / HTML（ArticleExportDialog）。
// 电子书一次排一章：生词、导出都按当前这一章；目录在左栏，翻过章末自动接下一章。书不能编辑。

import { openUrl } from "@tauri-apps/plugin-opener";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { acceptable, paragraphOf } from "../../components/inAppLookup";
import { bookChapter, openArticle, openBook, renameArticle, saveReadingContext, setArticleProgress, setBookPdfState, setBookProgress, updateArticleBody, type Article, type BookInfo, type TocItem } from "../../ipc/articles";
import { chapterFor } from "../../pdf/viewMap";
import { anchorFor, chaptersOn, type PageSelection } from "../../pdf/pageAnchor";
import type { PdfGoal } from "./pdfMarks";
import { useQuoteCard } from "../../quoteCard/QuoteCardDialog";
import { shownChapterTitle } from "../wordbook/excerpts";
import { PdfPages, type PdfStart } from "./PdfPages";
import { AnnotationBar, AnnotationCard } from "./Annotations";
import { useReaderAnnotations } from "./useReaderAnnotations";
import { htmlWithoutMarks, plainText, unpaint } from "../../annotations/paint";
import { exportNotesPdf } from "./notesExport";
import { TranslatePop } from "./TranslatePop";
import type { TranslateState } from "./useReaderAnnotations";
import { useSentences } from "../../stores/sentences";
import { useAnnotations } from "../../stores/annotations";
import { contextOf, type ContextSentence } from "../../ipc/capture";
import { contextSense, wordGlosses } from "../../ipc/lookup";
import { getContext } from "../../ipc/history";
import { scanText, type ScanResult } from "../../ipc/scan";
import { saveWord, wordId } from "../../ipc/words";
import { useLookup, type Card } from "../../stores/lookup";
import { useReader } from "../../stores/reader";
import { briefOf } from "../../stores/save";
import { briefFor, useContextSense } from "../../stores/contextSense";
import { useSettings } from "../../stores/settings";
import { useRoute } from "../../stores/route";
import { toast } from "../../stores/toast";
import { scrollRoot } from "../../windows/main/scroll";
import { ArticleExportDialog } from "./ArticleExportDialog";
import { BookStudyDialog } from "./BookStudyDialog";
import { cardPlace, WordCard, wordBox, type CardPlace } from "./WordCard";
import { ReaderPanel, type PanelTab, type Picked } from "./ReaderPanel";
import { ReaderSide } from "./ReaderSide";
import { ReaderBar } from "./ReaderBar";
import { ReaderAa } from "./ReaderAa";
import { floats, setSide } from "./sides";
import { QUOTE_CHARS } from "./shelve";
import { bookmarksHere, useBookmarks } from "./readerBookmarks";
import { readPref, writePref } from "./prefs";
import { WysiwygEditor, type WysiwygApi } from "./WysiwygEditor";
import { renderBookChapter, renderMarkdown, resolveBookPath, WORD_CLASS, wrapWords, type WordIndex } from "./markdown";
import styles from "./ReaderPage.module.css";
import { ChapterCache } from "./chapterCache";
import { sheetLoader } from "./bookSheets";
import { pageKey, releaseButton } from "./pageInput";
import { bookAt, bookFraction } from "./pageMath";
import { BackTo, PageStage } from "./PageStage";
import { ImageZoom, zoomable, type ZoomedImage } from "./ImageZoom";
import { NotePop, type NoteState } from "./NotePop";
import { findNote, noteLink } from "./footnote";
import { useBookSearch } from "./useBookSearch";
import { inSight, ReturnTo, type Place } from "./returnTo";
import { pagedView } from "./pagedView";
import { currentTocIndex } from "./position";
import { scrollView, type ReadView } from "./readView";
import { ReadWords } from "./readWords";
import { shouldRecap } from "./recap";
import { RecapCard } from "./RecapCard";
import { findText } from "./findText";
import { readingPace, readingPaceAdd } from "../../ipc/weekly";
import { useReadingTimer } from "../../weekly/useReadingTimer";
import { minutesLeft, PageClock } from "./pace";
import { mendDrag } from "./dragSelect";
import { onReleaseOutside } from "./releaseOutside";
import { tr } from "../../i18n";
import { pressed } from "../../keys";
import { worthSaving } from "./autoSave";
import { effectiveLevel, migrateLevel } from "./levelPrefs";



const imageLabel = (alt: string) => (alt ? tr("［图片：{alt}］", { alt }) : tr("［图片］"));

function anchorTarget(el: HTMLElement, anchor: string): Element | null {
  const quoted = CSS.escape(anchor);
  return el.querySelector(`[id="${quoted}"], [name="${quoted}"]`);
}

/** 到正文里的锚点；没有这个锚点时返回 false */
function goAnchor(view: ReadView | null, el: HTMLElement | null, anchor: string | null | undefined): boolean {
  const target = el && anchor ? anchorTarget(el, anchor) : null;
  if (target) view?.goEl(target);
  return !!target;
}

/** 目录里正在读的那一项（见 currentTocIndex） */
function tocIndexAt(toc: TocItem[], chapter: number, el: HTMLElement, view: ReadView): number {
  const top = (a: string) => {
    const target = anchorTarget(el, a);
    return target ? (view.passed(target) ? 0 : Infinity) : null;
  };
  return currentTocIndex(toc, chapter, top, 0, 0);
}

/** 正文换好后再定位：翻页视图当场重新分页（免得先闪一下第一页），滚动视图等下一帧排好 */
function settle(v: ReadView, go: () => void) {
  if (v.relayout) {
    v.relayout();
    go();
  } else requestAnimationFrame(go);
}

/** 比这高（px）的图不算句子里的小图；真书里的行内公式、符号多在 13–66 px */
const INLINE_IMG_MAX = 72;

/** 章节原文连同它引用的样式表 */
function loadChapters(articleId: number, book: BookInfo) {
  const sheets = sheetLoader(articleId);
  return new ChapterCache(async (i) => {
    const raw = await bookChapter(articleId, i);
    return { raw, sheets: await sheets(raw, book.chapters[i].href) };
  }, book.chapters.length);
}

interface Props {
  id: number;
  onBack: () => void;
}

/** 这句里这个词是哪个意思（本地判断，有把握才用）：收藏时记在语境句下面，免得都用词典第一个义项 */
async function senseInContext(word: string, contextId: number, cards: Card[]): Promise<string | null> {
  try {
    const ctx = await getContext(contextId);
    const hits = cards.filter((c) => c.status === "hit");
    if (!ctx || hits.length === 0 || !/[A-Za-z]/.test(word)) return null;
    const r = await contextSense({
      word,
      sentence: ctx.sentence,
      hlStart: ctx.hlStart,
      hlEnd: ctx.hlEnd,
      dicts: hits.map((c) => ({ id: c.id, name: c.name, entries: c.entries.map((e) => e.html) })),
    });
    return r.best && r.confident ? r.best.label : null;
  } catch {
    return null;
  }
}

/** 词旁卡片：点了哪里、放在哪、那里的原句 */
interface WordCardState {
  el: Element | null;
  place: CardPlace;
  context: { id: number | null; sentence: ContextSentence | null };
  pinned: boolean;
}

/** 这个点是不是落在某个字上（双击空白处才进入编辑，双击文字不算） */
function onText(x: number, y: number): boolean {
  const r = document.caretRangeFromPoint?.(x, y);
  const node = r?.startContainer;
  if (!r || !node || node.nodeType !== Node.TEXT_NODE) return false;
  const text = node.textContent ?? "";
  for (const off of [r.startOffset - 1, r.startOffset]) {
    if (off < 0 || off >= text.length || !text[off].trim()) continue;
    const c = document.createRange();
    c.setStart(node, off);
    c.setEnd(node, off + 1);
    for (const b of Array.from(c.getClientRects())) {
      if (x >= b.left - 2 && x <= b.right + 2 && y >= b.top - 2 && y <= b.bottom + 2) return true;
    }
  }
  return false;
}

export function ArticleView({ id, onBack }: Props) {
  const [article, setArticle] = useState<Article | null>(null);
  const [error, setError] = useState<string | null>(null);
  const vocab = useSettings((s) => s.settings?.vocab);
  const updateSettings = useSettings((s) => s.update);
  const level = effectiveLevel(vocab?.level ?? 0);
  // 旧版的门槛存在 localStorage：搬进设置，保留用户选过的值
  useEffect(() => {
    if (!vocab) return;
    const moved = migrateLevel(vocab, readPref<unknown>("lens.scan.level", null, () => true));
    if (moved) updateSettings({ vocab: moved });
  }, [vocab, updateSettings]);
  const [marks, setMarks] = useState<boolean>(() => readPref("lens.reader.marks", true, (v) => typeof v === "boolean"));
  const [autoSave, setAutoSave] = useState<boolean>(() => readPref("lens.reader.autoSave", true, (v) => typeof v === "boolean"));
  const [tab, setTab] = useState<PanelTab>("words");
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  // 正在编辑的原文；null 表示在阅读
  const [draft, setDraft] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [savingBody, setSavingBody] = useState(false);
  // 编辑方式：所见即所得 / Markdown 源码
  const [editMode, setEditMode] = useState<"rich" | "source">(() => readPref("lens.reader.editMode", "rich", (v) => v === "rich" || v === "source"));
  const richApi = useRef<WysiwygApi | null>(null);
  const [exporting, setExporting] = useState(false);
  const [aaOpen, setAaOpen] = useState(false);
  const closeAa = useCallback(() => setAaOpen(false), []);
  const [studying, setStudying] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const index = useRef<WordIndex | null>(null);
  // 读到哪、跳到哪都走它（要在排版的 effect 之前建好）
  const view = useRef<ReadView | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  // 读法：翻页 / 滚动。换读法前先记下读到哪，换好后回到那里
  const wantMode = useSettings((s) => s.settings?.appearance.readerMode) ?? "page";
  const [mode, setMode] = useState(wantMode);
  const keepPos = useRef<number | null>(null);
  useEffect(() => {
    if (wantMode === mode) return;
    keepPos.current = view.current?.pos() ?? null;
    setMode(wantMode);
  }, [wantMode, mode]);
  useLayoutEffect(() => {
    const el = bodyRef.current;
    const stage = stageRef.current;
    if (!el || !stage) return;
    const v = mode === "page" ? pagedView(stage, el, () => index.current) : scrollView(el, () => index.current);
    view.current = v;
    const pos = keepPos.current;
    keepPos.current = null;
    if (pos !== null) settle(v, () => v.goPos(pos));
    return () => v.destroy();
  }, [mode]);
  // 电子书：章节和目录，以及正在读的章节（anchor 是从目录或脚注跳过来要到的位置，否则回到 pos）
  const [book, setBook] = useState<BookInfo | null>(null);
  const [at, setAt] = useState<{ idx: number; pos: number; anchor?: string | null; edge?: "start" | "end" } | null>(null);
  // PDF 书：重排（默认）还是原版页面；原版打开时停在哪；原版看到第几页（共几页）
  const [pdfView, setPdfView] = useState<"reflow" | "pages">("reflow");
  const [pdfStart, setPdfStart] = useState<PdfStart | null>(null);
  const [pdfGoal, setPdfGoal] = useState<PdfGoal | null>(null);
  /** 原版页面翻到某一页，或到某一处文字 */
  const pdfGo = (to: PdfStart | PdfGoal) => {
    if ("quote" in to) return setPdfGoal(to);
    setPdfGoal(null);
    setPdfStart(to);
  };
  const pdfAt = useRef<{ page: number; total: number } | null>(null);
  const [pdfPage, setPdfPage] = useState(0);
  const pdfSave = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [tocAt, setTocAt] = useState(-1);
  // 正在换章：新的一章排好之前不再翻
  const turning = useRef(false);
  // 排出来的是第几章：换章时 at 先变，正文后到
  const shown = useRef(0);
  // 每排好一次版加一：接着扫描生词
  const [rendered, setRendered] = useState(0);
  const articleId = article?.id;

  // 书库例句跳过来：这篇排好版后找到那一句，滚到视野上部并闪一下；没找到（还没排到那一章）就等下一次排版
  const flash = useReader((s) => s.flash);
  useEffect(() => {
    if (flash && pdfView === "pages" && book && articleId === flash.articleId) {
      useReader.getState().setFlash(null);
      setPdfGoal({ kind: "flash", chapter: flash.chapter ?? 0, pos: flash.pos ?? 0, page: flash.page ?? null, quote: flash.text, prefix: flash.prefix ?? "", suffix: flash.suffix ?? "" });
      return;
    }
    const el = bodyRef.current;
    if (!flash || rendered === 0 || articleId !== flash.articleId || !el) return;
    // 等恢复阅读位置的那一帧滚完
    const t = setTimeout(() => {
      const r = findText(el, flash.text);
      if (!r) return;
      useReader.getState().setFlash(null);
      const at = r.startContainer.parentElement;
      if (at) view.current?.goEl(at, { middle: true });
      if ("highlights" in CSS) {
        CSS.highlights.set("lens-flash", new Highlight(r));
        setTimeout(() => CSS.highlights.delete("lens-flash"), 2600);
      }
    }, 120);
    return () => clearTimeout(t);
  }, [rendered, flash, articleId, pdfView, book]);

  // 读文章、排版、包词，然后恢复上次读到的位置
  useEffect(() => {
    let alive = true;
    turning.current = false;
    setArticle(null);
    setScan(null);
    setBook(null);
    setAt(null);
    setPdfGoal(null);
    setPdfView("reflow");
    pdfAt.current = null;
    // 每次打开都重新判断要不要前情提要（同一本书再打开一次也算）
    recapChecked.current = null;
    openArticle(id).then(
      (a) => {
        if (!alive) return;
        if (!a) setError(tr("这篇文章已被删除"));
        setArticle(a);
        if (a && a.chapters > 0) {
          openBook(id).then(
            (b) => {
              if (!alive || !b) return;
              setBook(b);
              setAt({ idx: Math.min(b.chapter, b.chapters.length - 1), pos: b.chapterPos });
              if (b.pdfPages && b.pdfView === "pages") {
                setPdfStart(b.pdfPage > 0 ? { page: b.pdfPage } : { chapter: b.chapter, pos: b.chapterPos });
                setPdfView("pages");
              } else setPdfView("reflow");
            },
            (e) => alive && setError(String(e)),
          );
        }
      },
      (e) => alive && setError(String(e)),
    );
    return () => {
      alive = false;
    };
  }, [id]);

  // 夹在字里的图载入后才知道多高：高的是插图，单独成行
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const onLoad = (e: Event) => {
      const img = e.target;
      if (img instanceof HTMLImageElement && img.naturalHeight > INLINE_IMG_MAX) delete img.dataset.inline;
    };
    el.addEventListener("load", onLoad, true);
    return () => el.removeEventListener("load", onLoad, true);
  }, []);

  useEffect(() => {
    const el = bodyRef.current;
    if (!article || !el || article.chapters > 0) return;
    el.innerHTML = renderMarkdown(article.body, imageLabel);
    index.current = wrapWords(el);
    shown.current = 0;
    setRendered((n) => n + 1);
    const v = view.current;
    if (v) settle(v, () => v.goPos(article.progress));
  }, [article]);

  // 前情提要：隔 3 天以上再打开一本书时，每次打开只判断一次
  const [recap, setRecap] = useState<{ articleId: number; chapter: number; pos: number; previousOpen: number } | null>(null);
  const recapChecked = useRef<number | null>(null);
  useEffect(() => {
    if (!article || !book || recapChecked.current === article.id) return;
    recapChecked.current = article.id;
    const show = shouldRecap({ previousOpen: article.previousOpen, now: Date.now(), isBook: true, chapter: book.chapter, pos: book.chapterPos });
    setRecap(show && article.previousOpen !== null ? { articleId: article.id, chapter: book.chapter, pos: book.chapterPos, previousOpen: article.previousOpen } : null);
  }, [article, book]);
  useEffect(() => {
    if (articleId !== recap?.articleId) setRecap(null);
  }, [articleId, recap]);
  // 自己动手往下读了（滚轮、触摸、翻页键、点正文翻页）就收起；恢复位置时排版抖动引起的滚动不算
  useEffect(() => {
    if (!recap) return;
    const close = () => setRecap(null);
    const onKey = (e: KeyboardEvent) => {
      if (!["Shift", "Control", "Alt", "Meta"].includes(e.key)) close();
    };
    const opts = { passive: true, capture: true } as const;
    window.addEventListener("wheel", close, opts);
    window.addEventListener("touchmove", close, opts);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", close, true);
    return () => {
      window.removeEventListener("wheel", close, opts);
      window.removeEventListener("touchmove", close, opts);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", close, true);
    };
  }, [recap]);
  const closeRecap = useCallback(() => setRecap(null), []);

  const atNow = useRef(at);
  atNow.current = at;
  const chapters = useMemo(() => (articleId !== undefined && book ? loadChapters(articleId, book) : null), [articleId, book]);
  // 电子书：换章时读这一章、排版，到目录指的位置或上次读到的位置
  useEffect(() => {
    const el = bodyRef.current;
    if (articleId === undefined || !el || !book || !at || !chapters) return;
    let alive = true;
    setScan(null);
    const href = book.chapters[at.idx].href;
    chapters.get(at.idx).then(
      ({ raw, sheets }) => {
        if (!alive) return;
        el.innerHTML = renderBookChapter(raw, href, articleId, imageLabel, sheets);
        index.current = wrapWords(el);
        shown.current = at.idx;
        setRendered((n) => n + 1);
        turning.current = false;
        chapters.warm(at.idx + 1);
        chapters.warm(at.idx - 1);
        const v = view.current;
        if (!v) return;
        settle(v, () => {
          if (at.edge) v.goEdge(at.edge);
          else if (!goAnchor(v, el, at.anchor)) v.goPos(at.pos);
          setTocAt(tocIndexAt(book.toc, at.idx, el, v));
        });
      },
      (e) => {
        if (!alive) return;
        turning.current = false;
        setError(String(e));
        // 这一章读不出来：上一章的正文也撤掉，免得接着翻时把它的位置记到这一章名下
        el.innerHTML = "";
        index.current = null;
        view.current?.relayout?.();
      },
    );
    return () => {
      alive = false;
    };
  }, [articleId, book, at, chapters]);

  // 翻页时停下来才存位置；刚翻完就离开的话，离开时补上
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const unsaved = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      clearTimeout(saveTimer.current);
      unsaved.current?.();
    },
    [],
  );

  // 跳走之前记下读到哪，页脚给一个回去的入口；自己接着读过几页就收起
  const returnTo = useRef(new ReturnTo());
  const [backTo, setBackTo] = useState<Place | null>(null);
  useEffect(() => {
    returnTo.current.clear();
    setBackTo(null);
  }, [articleId]);
  const leave = (why?: "jump" | "find") => {
    const v = view.current;
    if (pdfView === "pages") {
      const here = pdfAt.current;
      if (!here || !book?.pdfPages) return;
      returnTo.current.leave({ ...chapterFor(book.pdfPages, here.page, here.total), title: book.toc[tocAt]?.title ?? "", page: here.page }, why);
      return setBackTo(returnTo.current.top);
    }
    if (!v || turning.current) return;
    returnTo.current.leave({ chapter: at?.idx ?? 0, pos: v.pos(), title: tocItem?.title ?? chapterInfo?.title ?? "" }, why);
    setBackTo(returnTo.current.top);
  };
  const readOn = () => {
    returnTo.current.read();
    setBackTo(returnTo.current.top);
  };
  const goBack = () => {
    const to = returnTo.current.back();
    setBackTo(returnTo.current.top);
    if (!to) return;
    closeFloats();
    if (pdfView === "pages" && to.page) pdfGo({ page: to.page });
    else jumpTo(to.chapter, to.pos);
  };

  // 换章：先把新的位置存下来，上一章没来得及存的就不要了
  const toChapter = (next: { idx: number; pos: number; anchor?: string | null; edge?: "start" | "end" }) => {
    if (articleId === undefined) return;
    clearTimeout(saveTimer.current);
    unsaved.current = null;
    turning.current = true;
    void setBookProgress(articleId, next.idx, next.pos).catch(() => undefined);
    setAt(next);
  };

  // 跳到书签：同一章直接滚过去，别的章先换章再滚到位置
  const jumpTo = (chapter: number, pos: number) => {
    if (pdfView === "pages") return pdfGo({ chapter, pos });
    if (book && articleId !== undefined) {
      const idx = Math.min(Math.max(0, chapter), book.chapters.length - 1);
      if (idx !== at?.idx) {
        toChapter({ idx, pos });
        return;
      }
    }
    view.current?.goPos(pos);
  };

  // PDF 书切换视图：位置按页码换算过去，并记住这次用的是哪种
  const switchPdfView = (to: "reflow" | "pages") => {
    if (!book?.pdfPages || articleId === undefined || to === pdfView) return;
    setPdfGoal(null);
    if (to === "pages") {
      const pos = view.current?.pos() ?? 0;
      setPdfStart({ chapter: at?.idx ?? 0, pos });
      void setBookPdfState(articleId, "pages", pdfAt.current?.page ?? 0).catch(() => undefined);
    } else {
      const here = pdfAt.current;
      if (here) {
        const { chapter, pos } = chapterFor(book.pdfPages, here.page, here.total);
        toChapter({ idx: chapter, pos });
      }
      void setBookPdfState(articleId, "reflow", here?.page ?? 0).catch(() => undefined);
    }
    setPdfView(to);
  };

  // 阅读批注：正文排好后画上本章标注；选中文字给颜色条，点标注给卡片
  const ann = useReaderAnnotations({
    body: bodyRef,
    view,
    articleId,
    chapter: book ? (at?.idx ?? 0) : 0,
    rendered,
    enabled: !!article && draft === null,
    original: pdfView === "pages",
    pageAnchor: (sel: PageSelection) =>
      anchorFor(sel, chaptersOn(book?.pdfPages ?? [], sel.page, pdfAt.current?.total ?? sel.page), async (idx) => {
        const root = await chapterRoot(idx);
        return root ? plainText(root) : "";
      }),
  });
  // 长难句拆解：换文章清空；开始拆就打开右栏、切到「拆解」页
  // 选中文字点「翻译」：卡片浮在选区下方；换文章、换章时收起
  const [translating, setTranslating] = useState<TranslateState | null>(null);
  const closeTranslate = useCallback(() => setTranslating(null), []);
  useEffect(() => useSentences.getState().reset(articleId ?? null), [articleId]);
  useEffect(() => setTranslating(null), [articleId, at?.idx]);
  const showSentence = () => {
    setTab("sentence");
    if (!useReader.getState().sideHost) setSide("context", true);
  };

  const onPdfPage = (page: number, total: number, read: boolean) => {
    pdfAt.current = { page, total };
    setPdfPage(page);
    if (read) readOn();
    if (book?.pdfPages) setTocAt(currentTocIndex(book.toc, chapterFor(book.pdfPages, page, total).chapter, () => null, 0, 0));
    clearTimeout(pdfSave.current);
    if (articleId === undefined || !book?.pdfPages) return;
    const { chapter, pos } = chapterFor(book.pdfPages, page, total);
    pdfSave.current = setTimeout(() => {
      void setBookPdfState(articleId, "pages", page).catch(() => undefined);
      // 书架上的进度也跟着走；翻到最后一页就是读完
      if (read) void setBookProgress(articleId, chapter, page === total ? 1 : pos).catch(() => undefined);
    }, 600);
  };

  /** 左栏浮在正文上时，跳过去就收起 */
  const foldNav = () => {
    if (floats("nav")) setSide("nav", false);
  };
  const goChapter = (idx: number, anchor?: string | null) => {
    if (!book || articleId === undefined || idx < 0 || idx >= book.chapters.length) return;
    if (pdfView === "pages") return pdfGo({ chapter: idx, pos: 0 });
    if (idx === at?.idx) {
      if (!goAnchor(view.current, bodyRef.current, anchor)) view.current?.goEdge("start");
      return;
    }
    toChapter({ idx, pos: 0, anchor });
  };

  const rescan = useCallback(async () => {
    const ix = index.current;
    if (!ix) return;
    try {
      const r = await scanText(ix.plain, level);
      // 扫描期间换了章：这份结果对不上现在的正文
      if (index.current === ix) setScan(r);
    } catch (e) {
      setError(String(e));
    }
  }, [level]);

  useEffect(() => {
    if (rendered > 0) void rescan();
  }, [rendered, rescan]);

  // 扫描结果标到正文的词上
  useEffect(() => {
    const el = bodyRef.current;
    const ix = index.current;
    if (!el || !ix || !scan) return;
    for (const s of Array.from(el.querySelectorAll<HTMLElement>("[data-status]"))) {
      delete s.dataset.status;
      delete s.dataset.lemma;
    }
    for (const t of scan.tokens) {
      const span = ix.byStart.get(t.start);
      const w = scan.words[t.word];
      if (span && w) {
        span.dataset.status = w.status;
        span.dataset.lemma = w.lemma;
      }
    }
  }, [scan]);

  // 阅读计时（周报用）；往前读的位置换算成读过的词数（只算往前，回翻和刚打开时跳到上次的位置不算）
  const readingTimer = useReadingTimer(articleId, !!article && draft === null);
  const readWords = useRef(new ReadWords());

  // 记下读到哪里
  const [pages, setPages] = useState<{ left: number; percent: number; span: [number, number]; words: number } | null>(null);

  // 自己读得多快：一页一页往后翻时量，页脚拿来估这一章还要多久
  const clock = useRef(new PageClock());
  const [wpm, setWpm] = useState<number | null>(null);
  useEffect(() => {
    readingPace().then(setWpm, () => undefined);
    const away = () => clock.current.away();
    window.addEventListener("blur", away);
    document.addEventListener("visibilitychange", away);
    return () => {
      window.removeEventListener("blur", away);
      document.removeEventListener("visibilitychange", away);
    };
  }, []);
  const chapterIdx = at?.idx;
  useEffect(() => {
    if (!article) return;
    const v = view.current;
    if (!v) return;
    const words = book ? book.chapters.map((c) => c.words) : [1];
    const last = !book || chapterIdx === words.length - 1;
    // 翻到全书最后一页就算读完
    const here = () => (last && v.atEnd?.() ? 1 : v.pos());
    const showPages = () => {
      const p = v.pages();
      const at = here();
      setPages(
        index.current && {
          left: p ? p.total - p.shown : 0,
          percent: at === 1 && last ? 100 : Math.min(99, Math.round(bookFraction(words, chapterIdx ?? 0, at) * 100)),
          span: v.span(),
          words: index.current.spans.length,
        },
      );
      if (v.relayout) clock.current.open(`${article.id}:${chapterIdx ?? 0}`, v.span(), Date.now());
    };
    showPages();
    const offLayout = v.onLayout?.(() => {
      showPages();
      clock.current.away();
    });
    const note = (why: "read" | "jump") => {
      showPages();
      if (why === "read") readOn();
      const pos = here();
      const n = readWords.current.at(`${article.id}:${chapterIdx ?? 0}`, pos, index.current?.spans.length ?? 0, why);
      if (n > 0) readingTimer.current?.addWords(n);
      const el = bodyRef.current;
      if (book && chapterIdx !== undefined && el) setTocAt(tocIndexAt(book.toc, chapterIdx, el, v));
      // 现在就取：离开时才存的话，那时正文已经不在了
      const text = v.visibleText().slice(0, QUOTE_CHARS);
      const save = () => {
        unsaved.current = null;
        void (chapterIdx === undefined ? setArticleProgress(article.id, pos, text) : setBookProgress(article.id, chapterIdx, pos, text)).catch(() => undefined);
      };
      clearTimeout(saveTimer.current);
      // 滚动视图停下来才通知，当场存；翻页每翻一下都通知，等停下来再存
      if (!v.relayout) return save();
      unsaved.current = save;
      saveTimer.current = setTimeout(save, 600);
    };
    // 文章在这之前就排好、翻到上次的位置了：从那里起算；一屏就放得下的也从这里记下「读完」
    if (article.chapters === 0 && v.relayout) note("jump");
    const off = v.subscribe(note);
    // 整篇（或整章）一屏就放得下：没法往前滚，也没有下一页。停下来看了够久（按每分钟 300 词，至少 5 秒）就算读完
    const dwell = setTimeout(
      () => {
        const [from, to] = v.span();
        if (from > 0 || to < 1) return;
        const n = readWords.current.whole(`${article.id}:${chapterIdx ?? 0}`, index.current?.spans.length ?? 0);
        if (n > 0) readingTimer.current?.addWords(n);
      },
      Math.max(5_000, ((index.current?.spans.length ?? 0) / 300) * 60_000),
    );
    return () => {
      off();
      offLayout?.();
      clearTimeout(dwell);
    };
  }, [article, book, chapterIdx, mode]);

  // ── 书签 ──
  const markable = !!article && draft === null && pdfView === "reflow";
  const bookmarks = useBookmarks({ articleId, chapter: chapterIdx ?? 0, view, enabled: markable });
  const marked = markable && pages !== null && bookmarksHere(bookmarks.list, chapterIdx ?? 0, ...pages.span).length > 0;

  // ── 翻页 ──
  const paged = mode === "page" && draft === null && pdfView === "reflow";
  // 点词时右栏关着就在词旁弹卡片；钉住的卡片留在原处，翻页、换章都不收
  const [card, setCard] = useState<WordCardState | null>(null);
  const cardNow = useRef(card);
  cardNow.current = card;
  const closeCard = useCallback((force = false) => setCard((c) => (c?.pinned && !force ? c : null)), []);
  /** 刚因为又点了这个词而收起：接着到的 click 不再弹出 */
  const closedBy = useRef<Element | null>(null);
  const [zoomed, setZoomed] = useState<ZoomedImage | null>(null);
  const closeZoom = useCallback(() => setZoomed(null), []);
  // 注号旁边弹出的注释
  const [note, setNote] = useState<NoteState | null>(null);
  const closeFloats = () => {
    setNote(null);
    ann.setBar(null);
    ann.setCard(null);
    setTranslating(null);
    closeCard();
  };
  const turn = (dir: 1 | -1) => {
    const v = view.current;
    if (!article || !v || turning.current) return;
    closeFloats();
    const read = dir > 0 && v.relayout ? clock.current.turned(`${article.id}:${at?.idx ?? 0}`, v.span(), index.current?.spans.length ?? 0, Date.now()) : null;
    const timed = () => {
      if (read) void readingPaceAdd(read.words, read.seconds).then(setWpm, () => undefined);
    };
    if (v.turn(dir) === "moved") return timed();
    // 往后翻过本章最后一页：剩下的也算读过了
    if (dir > 0) readingTimer.current?.addWords(readWords.current.finish(`${article.id}:${at?.idx ?? 0}`, index.current?.spans.length ?? 0));
    const idx = (at?.idx ?? 0) + dir;
    if (!book || !at || idx < 0 || idx >= book.chapters.length) return;
    timed();
    readOn();
    toChapter({ idx, pos: dir > 0 ? 0 : 1, edge: dir > 0 ? "start" : "end" });
  };
  const seek = (fraction: number) => {
    closeFloats();
    leave();
    if (!book) return view.current?.goPos(fraction);
    const to = bookAt(
      book.chapters.map((c) => c.words),
      fraction,
    );
    jumpTo(to.chapter, to.pos);
  };
  // ── 在书里找 ──
  const search = useBookSearch({
    articleId,
    body: bodyRef,
    view,
    rendered,
    shown,
    original: pdfView === "pages",
    here: () => {
      const p = pdfAt.current;
      return pdfView === "pages" && p && book?.pdfPages ? chapterFor(book.pdfPages, p.page, p.total) : { chapter: shown.current, pos: view.current?.pos() ?? 0 };
    },
    goChapter: (hit) => {
      closeFloats();
      leave("find");
      if (pdfView === "pages") {
        pdfGo({ kind: "find", chapter: hit.chapter, pos: hit.pos, page: null, quote: hit.text, prefix: hit.before, suffix: hit.after });
        return true;
      }
      if (!book || hit.chapter === at?.idx) return false;
      toChapter({ idx: hit.chapter, pos: hit.pos });
      return true;
    },
  });
  const onFindKey = useRef<(e: KeyboardEvent) => void>(() => undefined);
  onFindKey.current = (e) => {
    if (!pressed(e, "findInBook") || !article || draft !== null || useRoute.getState().page !== "reader" || document.querySelector("dialog[open]")) return;
    e.preventDefault();
    if (!useReader.getState().navHost) setSide("nav", true);
    search.begin();
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => onFindKey.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const onKey = useRef<(e: KeyboardEvent) => void>(() => undefined);
  onKey.current = (e) => {
    if (!paged || e.defaultPrevented) return;
    const action = pageKey(e);
    if (!action) return;
    e.preventDefault();
    if (action === "next") turn(1);
    else if (action === "prev") turn(-1);
    else {
      closeFloats();
      view.current?.goEdge(action);
    }
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => onKey.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
  // 搜到的词就在眼前这一页：没离开过，不用给回去的入口
  const canGoBack = !!backTo && !(pdfView === "pages" ? backTo.page === pdfPage : pages && inSight(backTo, at?.idx ?? 0, pages.span));
  // Alt+← 先回到跳走前的地方，没有可回的才轮到主窗口的后退：赶在它前面处理
  const onBackKey = useRef<(e: KeyboardEvent) => void>(() => undefined);
  onBackKey.current = (e) => {
    if (!canGoBack || !e.altKey || e.key !== "ArrowLeft" || e.ctrlKey || e.shiftKey || e.metaKey) return;
    const el = e.target instanceof Element ? e.target : null;
    if (useRoute.getState().page !== "reader" || draft !== null || document.querySelector("dialog[open]") || el?.closest("textarea, [data-word-card]")) return;
    e.preventDefault();
    e.stopPropagation();
    goBack();
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => onBackKey.current(e);
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, []);
  useEffect(() => {
    if (!paged) return;
    window.addEventListener("click", releaseButton);
    return () => window.removeEventListener("click", releaseButton);
  }, [paged]);
  // 从滚动换到翻页、编辑完回来：外面的滚动区回到顶上
  useLayoutEffect(() => {
    if (paged) scrollRoot().scrollTop = 0;
  }, [paged]);

  // ── 点词查词 ──
  const lastPick = useRef<{ word: string; at: number } | null>(null);
  const pick = useCallback(
    async (word: string, range: Range, lemma: string | null = null) => {
      if (!article) return;
      const now = Date.now();
      // 双击时 click 和 mouseup 都会到，同一个词只查一次
      if (lastPick.current && lastPick.current.word === word && now - lastPick.current.at < 800) return;
      lastPick.current = { word, at: now };
      const para = paragraphOf(range);
      setTab("dict");
      const pinned = cardNow.current?.pinned ? cardNow.current : null;
      const show = !useReader.getState().sideHost || pinned !== null;
      if (show) {
        const from = range.startContainer;
        const el = from instanceof Element ? from : from.parentElement;
        // 先弹出来，原句随后补上
        setPicked({ word, contextId: null, lemma, at: 0 });
        setCard({ el, place: pinned?.place ?? cardPlace(wordBox(range), scrollRoot().getBoundingClientRect()), context: { id: null, sentence: null }, pinned: pinned !== null });
      }
      const [contextId, sentence] = para
        ? await Promise.all([
            saveReadingContext(word, para.paragraph, para.sel16, article.title, article.id).catch(() => null),
            show ? contextOf(para.paragraph, para.sel16).catch(() => null) : null,
          ])
        : [null, null];
      // 等的时候又点了别的词
      if (lastPick.current?.at !== now) return;
      setPicked({ word, contextId, lemma, at: now });
      if (show) setCard((c) => c && { ...c, context: { id: contextId, sentence } });
      void useLookup.getState().search(word, { commit: true, contextId, scope: "reader" });
    },
    [article],
  );

  /** 书里的链接指向哪一章的哪个锚点；from 是链接所在的章 */
  const linkTarget = (href: string, from: number): { idx: number; anchor: string | null } | null => {
    if (!book || /^[a-z][a-z0-9+.-]*:/i.test(href)) return null;
    const [path, anchor] = resolveBookPath(book.chapters[from].href, href);
    const idx = book.chapters.findIndex((c) => c.href === path);
    return idx < 0 ? null : { idx, anchor };
  };
  /** 注释所在的那一章（单独排一份，不动正文）：同一章里接着点别的注号时不用再排 */
  const noteRoot = useRef<{ key: string; root: HTMLElement } | null>(null);
  const chapterRoot = async (idx: number): Promise<HTMLElement | null> => {
    if (!book || !chapters || articleId === undefined) return null;
    const key = `${articleId}:${idx}`;
    if (noteRoot.current?.key === key) return noteRoot.current.root;
    const { raw, sheets } = await chapters.peek(idx);
    // 放在单独的文档里：图片等真的弹出来才载入
    const root = document.implementation.createHTMLDocument("").createElement("div");
    root.innerHTML = renderBookChapter(raw, book.chapters[idx].href, articleId, imageLabel, sheets);
    noteRoot.current = { key, root };
    return root;
  };
  const followLink = async (a: HTMLAnchorElement, from: number) => {
    const href = a.getAttribute("href") ?? "";
    if (/^https?:\/\//i.test(href)) return void openUrl(href);
    const to = linkTarget(href, from);
    if (!to) return;
    const jump = () => {
      closeFloats();
      leave();
      goChapter(to.idx, to.anchor);
    };
    const el = bodyRef.current;
    const link = el?.contains(a) && to.anchor ? noteLink(a, el) : null;
    if (!link || !to.anchor) return jump();
    const seenAt = at;
    const root = await chapterRoot(to.idx).catch(() => null);
    // 取注释的时候已经翻走了
    if (atNow.current !== seenAt || !a.isConnected) return;
    const html =
      root &&
      findNote(root, to.anchor, link, (h) => {
        const back = linkTarget(h, to.idx);
        return back?.idx === from && back.anchor !== null && link.ids.includes(back.anchor);
      });
    if (!html) return jump();
    closeFloats();
    const range = document.createRange();
    range.selectNodeContents(a);
    setNote({
      html,
      at: wordBox(range),
      area: scrollRoot().getBoundingClientRect(),
      from: a,
      onLink: (inner) => {
        const back = linkTarget(inner.getAttribute("href") ?? "", to.idx);
        // 注释里的「返回」：书页本来就停在注号那里，收起就行
        if (back?.idx === from && back.anchor !== null && link.ids.includes(back.anchor)) setNote(null);
        else void followLink(inner, to.idx);
      },
    });
  };

  const onClick = (e: React.MouseEvent) => {
    const t = e.target as HTMLElement;
    const again = closedBy.current;
    closedBy.current = null;
    const a = t.closest("a");
    if (a) {
      e.preventDefault();
      if (a !== again) void followLink(a, at?.idx ?? 0);
      return;
    }
    if (t instanceof HTMLImageElement) {
      const image = zoomable(t);
      if (image) {
        closeFloats();
        setZoomed(image);
      }
      return;
    }
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) return;
    const w = t.closest<HTMLElement>(`.${WORD_CLASS}`);
    if (!w?.textContent || w === again) return;
    const r = document.createRange();
    r.selectNodeContents(w);
    void pick(w.textContent, r, w.dataset.lemma ?? null);
  };

  // 拖选一个词或短语
  const onMouseUp = (e: { button: number; detail: number }) => {
    if (e.button !== 0 || e.detail > 1) return;
    setTimeout(() => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
      const text = sel.toString().trim();
      if (acceptable(text, true)) void pick(text.replace(/\s+/g, " "), sel.getRangeAt(0));
    }, 0);
  };

  const release = useRef<(e: MouseEvent) => void>(() => undefined);
  release.current = (e) => {
    onMouseUp(e);
    ann.onMouseUp();
  };
  const selectable = !!article && draft === null && pdfView === "reflow";
  useEffect(() => {
    const el = bodyRef.current;
    const area = stageRef.current;
    if (!selectable || !el || !area) return;
    // 先把选区改对，再弹颜色条
    const offs = [mendDrag(el, area, (x, y) => view.current?.wordNear?.(x, y) ?? null), onReleaseOutside(el, (e) => release.current(e))];
    return () => offs.forEach((off) => off());
  }, [selectable]);

  // 查到后自动收藏（带原句）
  const { handle, cards, done } = useLookup();
  const savedFor = useRef<number | null>(null);
  const [savedWords, setSavedWords] = useState<Set<string>>(new Set());
  /** 最近一次收藏带的是哪条语境句 */
  const [linked, setLinked] = useState<number | null>(null);
  const doSave = useCallback(
    async (p: Picked, quiet: boolean) => {
      try {
        // 简释优先用双解词典的中文（和生词扫描一致），没有再用首部词典的摘要
        const zh = await wordGlosses([p.word]).then((g) => g[0]?.gloss ?? null, () => null);
        const cards = useLookup.getState().cards;
        // 在卡片的「当前语境」里点选过意思（或让 AI 判断过）就用它
        const chosen = useContextSense.getState();
        const own = !quiet && chosen.source !== null && chosen.source !== "auto" ? chosen.sense : null;
        const sense = own ?? (p.contextId !== null ? await senseInContext(p.lemma || p.word, p.contextId, cards) : null);
        await saveWord(p.word, { brief: briefFor(sense, zh ?? briefOf(cards, p.word)), contextId: p.contextId, sense, sensePicked: own !== null });
        setLinked(p.contextId);
        setSavedWords((prev) => new Set(prev).add(p.word.toLowerCase()));
        toast(quiet ? tr("已收进生词本：{w}（带原句）", { w: p.word }) : tr("已收藏「{q}」", { q: p.word }));
        void rescan();
      } catch (e) {
        toast(tr("收藏失败：{error}", { error: String(e) }));
      }
    },
    [rescan],
  );
  useEffect(() => {
    // at 为 0：原句还在取，等它到了再收
    if (!picked || picked.at === 0 || !autoSave || savedFor.current === picked.at) return;
    if (!done || !handle || handle.query.trim() !== picked.word) return;
    if (!cards.some((c) => c.status === "hit")) return;
    savedFor.current = picked.at;
    // 取不到词频也照收：宁可多收，别漏
    void scanText(picked.word.toLowerCase(), level).then(
      (s) => (worthSaving(picked.word, s) ? doSave(picked, true) : undefined),
      () => doSave(picked, true),
    );
  }, [picked, autoSave, done, handle, cards, doSave, level]);

  // 在右栏改查别的词（改输入框、点「查原形」）：仍算同一处，收藏时带着原句
  const requery = (w: string) => {
    const word = w.trim();
    if (!word) return;
    const contextId = picked?.contextId ?? null;
    setPicked({ word, contextId, lemma: null, at: Date.now() });
    savedFor.current = null;
    void useLookup.getState().search(word, { commit: true, contextId, scope: "reader" });
  };

  /** 查一个不在正文里点的词（释义里的词、生词表里的词）：没有原句 */
  const lookupLoose = (w: string) => {
    setPicked({ word: w, contextId: null, at: Date.now() });
    savedFor.current = null;
    void useLookup.getState().search(w, { commit: true, scope: "reader" });
  };
  const lookupInPanel = (w: string) => {
    setTab("dict");
    if (!useReader.getState().sideHost) setSide("context", true);
    lookupLoose(w);
  };

  // 卡片里按 Enter：展开右栏看完整释义，书页停在这个词上
  const expandCard = () => {
    const el = cardNow.current?.el;
    const r = el?.isConnected ? el.getClientRects()[0] : undefined;
    const seen = scrollRoot().getBoundingClientRect();
    // 钉住以后翻过页的话，词已经不在这一页了，留在现在这页
    if (el && r && r.left >= seen.left && r.right <= seen.right && r.bottom > seen.top && r.top < seen.bottom) view.current?.hold?.(el);
    setTab("dict");
    setSide("context", true);
    closeCard(true);
  };

  const locate = (lemma: string) => {
    const el = bodyRef.current?.querySelector<HTMLElement>(`[data-lemma="${CSS.escape(lemma)}"]`);
    if (!el) return;
    view.current?.goEl(el, { animate: true, middle: true });
    el.dataset.flash = "";
    setTimeout(() => delete el.dataset.flash, 1600);
  };

  const saveTitle = async (t: string) => {
    if (!article || !t.trim() || t.trim() === article.title) return;
    try {
      await renameArticle(article.id, t);
      setArticle({ ...article, title: t.trim() });
    } catch (e) {
      setError(String(e));
    }
  };

  // ── 编辑正文 ──
  const editAt = useRef(0);
  const startEdit = () => {
    if (!article) return;
    editAt.current = view.current?.pos() ?? 0;
    setConfirmDiscard(false);
    setDraft(article.body);
    setAaOpen(false);
    closeCard(true);
    requestAnimationFrame(() => scrollRoot().scrollTo({ top: 0 }));
  };
  // 当前编辑的内容：所见即所得模式下直接从编辑器取（它的回传有防抖）
  const currentText = () => (draft === null ? null : editMode === "rich" ? (richApi.current?.markdown() ?? draft) : draft);
  const isDirty = () => {
    const t = currentText();
    return t !== null && article !== null && t !== article.body;
  };
  const switchEditMode = (m: "rich" | "source") => {
    if (m === editMode) return;
    if (editMode === "rich") setDraft(currentText());
    setEditMode(m);
    writePref("lens.reader.editMode", m);
  };
  // 双击正文的空白处进入编辑（不放「编辑」按钮）：双击在词、链接、控件上，或双击选中了文字时不算
  const onBlankDoubleClick = (e: React.MouseEvent) => {
    if (draft !== null || !article || article.chapters > 0) return;
    const t = e.target as HTMLElement;
    if (t.closest(`header, button, input, select, textarea, a, label, .${WORD_CLASS}`)) return;
    if (onText(e.clientX, e.clientY)) return;
    window.getSelection()?.removeAllRanges();
    startEdit();
  };
  const cancelEdit = () => {
    if (isDirty() && !confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    setDraft(null);
    setConfirmDiscard(false);
    // 正文没变，回到进编辑前的位置
    requestAnimationFrame(() => view.current?.goPos(editAt.current));
  };
  const saveBody = async () => {
    const text = currentText();
    if (!article || text === null || savingBody) return;
    if (text === article.body) {
      cancelEdit();
      return;
    }
    if (!text.trim()) {
      toast(tr("保存失败：{error}", { error: tr("文章是空的") }));
      return;
    }
    setSavingBody(true);
    try {
      const words = await updateArticleBody(article.id, text);
      // 换了 article 对象就会重新排版、重新扫描，并滚回进编辑前的位置
      setArticle({ ...article, body: text, words, progress: editAt.current });
      setDraft(null);
      setConfirmDiscard(false);
      toast(tr("已保存"));
    } catch (e) {
      toast(tr("保存失败：{error}", { error: String(e) }));
    } finally {
      setSavingBody(false);
    }
  };

  const sideHost = useReader((s) => s.sideHost);
  const navHost = useReader((s) => s.navHost);
  // 开关右栏、换章：词的位置变了，卡片收起（钉住的留着）
  useEffect(() => {
    closeCard();
    setNote(null);
  }, [sideHost, at?.idx, pdfView, closeCard]);
  const [cardSaved, setCardSaved] = useState(false);
  const cardWord = card ? (picked?.word ?? null) : null;
  useEffect(() => {
    setCardSaved(false);
    if (!cardWord) return;
    let alive = true;
    wordId(cardWord).then((id) => alive && setCardSaved(id !== null), () => undefined);
    return () => {
      alive = false;
    };
  }, [cardWord, savedWords]);
  const chapterInfo = book && at ? book.chapters[at.idx] : null;
  // 工具栏显示正在读的那一节（一个文件可能分成好几节，切到别的章时 tocAt 还没更新就先用章节名）
  const tocItem = book && at && book.toc[tocAt]?.chapter === at.idx ? book.toc[tocAt] : null;
  // 导出的正文：图片换成说明，离开 Lens 就打不开
  const exportHtml = () => {
    const el = bodyRef.current;
    if (!el) return "";
    // 阅读批注的底色不进导出文件
    if (!book) return htmlWithoutMarks(el);
    const copy = el.cloneNode(true) as HTMLElement;
    unpaint(copy);
    for (const img of Array.from(copy.querySelectorAll("img"))) {
      const span = document.createElement("span");
      span.className = "lens-img";
      span.textContent = imageLabel(img.getAttribute("alt") ?? "");
      img.replaceWith(span);
    }
    return copy.innerHTML;
  };

  const back = backTo && canGoBack && draft === null ? { label: [backTo.title, pdfView === "pages" && backTo.page ? tr("第 {n} 页", { n: backTo.page }) : `${Math.round(backTo.pos * 100)}%`].filter(Boolean).join(" · "), go: goBack } : null;

  const toggle = (key: string, v: boolean, set: (v: boolean) => void) => {
    set(v);
    writePref(key, v);
  };

  return (
    <div className={styles.fit} data-reader-paged={paged || undefined}>
      <div className={styles.wide}>
        <ReaderBar
          openKey={articleId}
          onBack={onBack}
          pdf={book?.pdfPages ? { view: pdfView, onChange: switchPdfView } : null}
          onExport={article && scan ? () => setExporting(true) : null}
          aaOpen={aaOpen}
          onAa={setAaOpen}
          aa={
            <ReaderAa
              original={pdfView === "pages"}
              marks={marks}
              onMarks={(v) => toggle("lens.reader.marks", v, setMarks)}
              autoSave={autoSave}
              onAutoSave={(v) => toggle("lens.reader.autoSave", v, setAutoSave)}
              onClose={closeAa}
            />
          }
          editing={
            draft === null ? null : (
              <>
                <div role="group" aria-label={tr("编辑方式")} className={styles.segmentedSmall}>
                  <button type="button" aria-pressed={editMode === "rich"} onClick={() => switchEditMode("rich")} title={tr("在排好版的正文上直接改")}>
                    {tr("所见即所得")}
                  </button>
                  <button type="button" aria-pressed={editMode === "source"} onClick={() => switchEditMode("source")} title={tr("改 Markdown 原文")}>
                    {tr("源码")}
                  </button>
                </div>
                <span className={styles.faint}>{tr("Ctrl+S 保存")}</span>
                <button type="button" className={confirmDiscard ? styles.danger : styles.ghost} onClick={cancelEdit}>
                  {confirmDiscard ? tr("放弃修改？") : tr("取消")}
                </button>
                <button type="button" className={styles.primarySmall} onClick={() => void saveBody()} disabled={savingBody}>
                  {tr("保存")}
                </button>
              </>
            )
          }
        />

        {recap && article && (
          <RecapCard
            articleId={recap.articleId}
            chapter={recap.chapter}
            pos={recap.pos}
            previousOpen={recap.previousOpen}
            title={tocItem?.title ?? chapterInfo?.title ?? ""}
            lastText={article.lastText}
            onClose={closeRecap}
          />
        )}

        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}

        <div className={styles.paper} data-paged={paged || undefined} data-flush={(draft === null && pdfView === "reflow") || undefined} onDoubleClick={onBlankDoubleClick}>
          {draft !== null && (
            <>
              {article?.sourcePath && <p className={styles.faint}>{tr("只改 Lens 里的这份，不会改动原文件。")}</p>}
              {editMode === "rich" ? (
                <WysiwygEditor
                  initial={draft}
                  api={richApi}
                  onChange={(md) => {
                    setDraft(md);
                    setConfirmDiscard(false);
                  }}
                  onSave={() => void saveBody()}
                />
              ) : (
                <textarea
                  className={styles.editor}
                  value={draft}
                  autoFocus
                  spellCheck={false}
                  aria-label={tr("Markdown 原文")}
                  onChange={(e) => {
                    setDraft(e.target.value);
                    setConfirmDiscard(false);
                  }}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
                      e.preventDefault();
                      e.stopPropagation();
                      void saveBody();
                    }
                  }}
                />
              )}
            </>
          )}
          {book?.pdfPages && pdfView === "pages" && pdfStart && article && (
            <PdfPages
              articleId={article.id}
              pdfPages={book.pdfPages}
              start={pdfStart}
              goal={pdfGoal}
              onPage={onPdfPage}
              items={ann.items}
              find={search.open && search.result?.hits.length ? search.result : null}
              onSelect={ann.selectOnPage}
              onMark={(id, x, y) => ann.setCard(id === null ? null : { id, x, y, editing: false })}
              onPick={(w, r) => void pick(w, r)}
            />
          )}
          <PageStage
            stage={stageRef}
            paged={paged}
            whole={!book}
            left={pages?.left ?? null}
            minutes={pages && minutesLeft(pages.words, pages.span[1], wpm)}
            percent={pages?.percent ?? 0}
            onTurn={turn}
            onSeek={seek}
            bookmarked={marked}
            onUnbookmark={() => void bookmarks.toggle()}
            back={back}
          >
            <div
              lang="en"
              data-paged={paged || undefined}
              hidden={draft !== null || pdfView === "pages"}
              ref={bodyRef}
              className={styles.prose}
              data-reader=""
              data-marks={marks || undefined}
              onClick={(e) => {
                // 点在标注上：只打开批注卡片，不查词（开着「查词自动收藏」时不想顺手收进生词本）
                if (!(e.target as HTMLElement).closest("mark.lens-hl")) onClick(e);
                ann.onClick(e);
              }}
              onMouseUp={(e) => {
                onMouseUp(e);
                ann.onMouseUp();
              }}
            />
          </PageStage>
          {book && at && !paged && draft === null && pdfView === "reflow" && (
            <nav className={styles.chapterNav} aria-label={tr("翻章")}>
              <button type="button" className={styles.ghost} disabled={at.idx === 0} onClick={() => goChapter(at.idx - 1)}>
                {tr("← 上一章")}
              </button>
              <span className={styles.faint}>{`${at.idx + 1} / ${book.chapters.length}`}</span>
              <button type="button" className={styles.ghost} disabled={at.idx >= book.chapters.length - 1} onClick={() => goChapter(at.idx + 1)}>
                {tr("下一章 →")}
              </button>
            </nav>
          )}
          {back && !paged && <BackTo {...back} className={styles.backTo} />}
          {article && !paged && draft === null && <p className={styles.faint}>{tr("点一个词查词，拖选可以查短语。")}</p>}
        </div>

        {zoomed && <ImageZoom image={zoomed} onClose={closeZoom} />}
        {note && (
          <NotePop
            note={note}
            onPick={(w, r) => void pick(w, r)}
            onClose={(by) => {
              closedBy.current = by?.closest("a") === note.from ? note.from : null;
              setNote(null);
            }}
          />
        )}
        {card && picked && article && (
          <WordCard
            word={picked.word}
            place={card.place}
            target={card.el}
            context={card.context}
            source={[article.title, tocItem?.title ?? chapterInfo?.title].filter(Boolean).join(" · ")}
            pinned={card.pinned}
            onPin={(pinned) => setCard((c) => c && { ...c, pinned })}
            onRequery={requery}
            onLookup={lookupLoose}
            onExpand={expandCard}
            onClose={(by) => {
              const el = cardNow.current?.el;
              closedBy.current = by && el && by.closest(`.${WORD_CLASS}`) === el ? el : null;
              if (by === undefined) ann.setBar(null);
              closeCard(true);
            }}
            saved={cardSaved}
            linked={linked !== null && linked === card.context.id}
            onSave={() => void doSave(picked, false)}
          />
        )}
        {ann.bar && (
          <AnnotationBar
            bar={ann.bar}
            side={card && !card.pinned && card.place.side === "above" ? "below" : "above"}
            onCreate={(c, note) => void ann.create(c, note)}
            onClose={() => ann.setBar(null)}
            onBreakdown={() => {
              if (ann.breakdown()) showSentence();
            }}
            onTranslate={() => setTranslating(ann.translate())}
          />
        )}
        {translating && <TranslatePop state={translating} onClose={closeTranslate} />}
        {ann.card && (
          <AnnotationCard
            key={ann.card.id}
            card={ann.card}
            onClose={() => ann.setCard(null)}
            onImage={(a) =>
              useQuoteCard.getState().show({ quote: a.quote, note: a.note, title: article?.title ?? "", chapter: book ? shownChapterTitle(article?.title ?? "", book.chapters[a.chapter]?.title ?? null) : "" })
            }
            onBreakdown={(s, before, after) => {
              void useSentences.getState().run(s, before, after);
              showSentence();
            }}
          />
        )}

        <ArticleExportDialog
          open={exporting}
          onClose={() => setExporting(false)}
          title={chapterInfo ? `${article?.title ?? ""} · ${chapterInfo.title}` : (article?.title ?? "")}
          scan={scan}
          getHtml={exportHtml}
          onStudy={
            book && article
              ? () => {
                  setExporting(false);
                  setStudying(true);
                }
              : undefined
          }
        />
        {book && article && <BookStudyDialog open={studying} onClose={() => setStudying(false)} bookId={article.id} level={level} />}

        {navHost &&
          article &&
          createPortal(
            <ReaderSide
              article={article}
              book={book}
              chapter={at?.idx ?? 0}
              tocAt={tocAt}
              onRename={(t) => void saveTitle(t)}
              onGo={(idx, anchor) => {
                foldNav();
                closeFloats();
                leave();
                goChapter(idx, anchor);
              }}
              missing={ann.missing}
              onReveal={(a) => {
                foldNav();
                leave();
                // 只在原版页面上的：正文里没有，换到原版页面去看
                if (book?.pdfPages && (pdfView === "pages" || a.page !== null)) {
                  switchPdfView("pages");
                  return pdfGo({ kind: "flash", id: a.id, chapter: a.chapter, pos: 0, page: a.page, quote: a.quote, prefix: a.prefix, suffix: a.suffix });
                }
                ann.reveal(a, (idx) => toChapter({ idx, pos: 0 }));
              }}
              onExportNotes={() =>
                void exportNotesPdf({
                  title: article.title,
                  author: article.author,
                  chapterTitles: book ? book.chapters.map((c) => c.title) : null,
                  items: useAnnotations.getState().items,
                  missing: ann.missing,
                })
              }
              bookmarks={bookmarks}
              search={search}
              marked={markable ? marked : null}
              onJump={(chapter, pos) => {
                foldNav();
                closeFloats();
                leave();
                jumpTo(chapter, pos);
              }}
            />,
            navHost,
          )}

        {sideHost &&
          createPortal(
            draft !== null ? (
              // 编辑时生词表对不上正文，保存后重新统计
              <p className={styles.sideEmpty}>{tr("正在编辑正文，保存后重新统计生词。")}</p>
            ) : (
              <ReaderPanel
                tab={tab}
                onTab={setTab}
                scan={scan}
                title={article?.title ?? ""}
                articleId={articleId}
                picked={picked}
                autoSave={autoSave}
                savedWords={savedWords}
                onSave={(p) => void doSave(p, false)}
                onLookup={lookupInPanel}
                onRequery={requery}
                onLocate={locate}
                onChanged={() => void rescan()}
                onError={setError}
              />
            ),
            sideHost,
          )}
      </div>
    </div>
  );
}
