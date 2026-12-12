// 阅读视图：中间是排好版的文章；「释义 / 生词」放在主窗口的右侧栏里（标题栏右上角开关）。
// 点一个词（或拖选一个短语）就在词旁弹出卡片（右栏开着时在右栏里查）；所在句子存为语境句，查到后自动收进生词本（可关）。
// 生词按词频标在正文上（可关），「生词」页列出全文的生词，可批量收藏、标记认识。
// 双击正文空白处进入编辑（所见即所得 / 源码，只改 Lens 里的这份），保存后重新排版、重新扫描。
// 「导出」把标注过的原文和词汇表导出成 PDF / HTML（ArticleExportDialog）。
// 电子书一次显示一章：生词、导出都按当前这一章；点工具栏上的章节名打开目录，正文下面翻上一章 / 下一章。书不能编辑。

import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DictCard } from "../../components/DictCard";
import { Hint, markHint } from "../../components/Hint";
import { acceptable, paragraphOf } from "../../components/inAppLookup";
import { bookChapter, openArticle, openBook, renameArticle, saveReadingContext, setArticleProgress, setBookPdfState, setBookProgress, updateArticleBody, type Article, type BookInfo, type TocItem } from "../../ipc/articles";
import { chapterFor } from "../../pdf/viewMap";
import { PdfPages, type PdfStart } from "./PdfPages";
import { AnnotationBar, AnnotationCard, AnnotationList } from "./Annotations";
import { useReaderAnnotations } from "./useReaderAnnotations";
import { htmlWithoutMarks, unpaint } from "../../annotations/paint";
import { exportNotesPdf } from "./notesExport";
import { SentencePanel } from "./SentencePanel";
import { TranslatePop } from "./TranslatePop";
import type { TranslateState } from "./useReaderAnnotations";
import { useSentences } from "../../stores/sentences";
import { useAnnotations } from "../../stores/annotations";
import { contextOf, type ContextSentence } from "../../ipc/capture";
import { contextSense, wordGlosses, type WordGloss } from "../../ipc/lookup";
import { getContext } from "../../ipc/history";
import { clearKnownWords, importKnownWords, saveScannedWords, scanText, setKnownWords, type ScanResult, type ScanStatus, type ScanWord } from "../../ipc/scan";
import { saveWord, wordId } from "../../ipc/words";
import { copyCard, DEFAULT_COPY, FORMAT_NAME } from "../../copy/copy";
import type { CopyFormat } from "../../copy/convert";
import { useLookup, type Card } from "../../stores/lookup";
import { useReader } from "../../stores/reader";
import { useRoute } from "../../stores/route";
import { briefOf } from "../../stores/save";
import { briefFor, useContextSense } from "../../stores/contextSense";
import { useSettings } from "../../stores/settings";
import { toast } from "../../stores/toast";
import { scrollRoot } from "../../windows/main/scroll";
import { ArticleExportDialog } from "./ArticleExportDialog";
import { BookStudyDialog } from "./BookStudyDialog";
import { cardPlace, WordCard, wordBox, type CardPlace } from "./WordCard";
import { Bookmarks } from "./Bookmarks";
import { WysiwygEditor, type WysiwygApi } from "./WysiwygEditor";
import { renderBookChapter, renderMarkdown, resolveBookPath, WORD_CLASS, wrapWords, type WordIndex } from "./markdown";
import styles from "./ReaderPage.module.css";
import { ChapterCache } from "./chapterCache";
import { pageKey } from "./pageInput";
import { bookAt, bookFraction } from "./pageMath";
import { PageStage } from "./PageStage";
import { pagedView } from "./pagedView";
import { currentTocIndex } from "./position";
import { scrollView, type ReadView } from "./readView";
import { ReadWords } from "./readWords";
import { findText } from "./findText";
import { useReadingTimer } from "../../weekly/useReadingTimer";
import { tr } from "../../i18n";
import { syncVocab } from "../../stores/vocabSync";
import { chooseLevel, effectiveLevel, migrateLevel } from "./levelPrefs";

const LEVELS = [2000, 3000, 5000, 8000, 12000, 20000];
const GLOSS_BATCH = 80;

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

function readPref<T>(key: string, fallback: T, valid: (v: unknown) => boolean): T {
  try {
    const raw = localStorage.getItem(key);
    const v = raw == null ? null : JSON.parse(raw);
    return valid(v) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}

function writePref(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    // 记不住只是下次回到默认值
  }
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

interface Picked {
  word: string;
  contextId: number | null;
  /** 点到的词在扫描里的原形（depleted → deplete）；拖选的短语、手动改过的词没有 */
  lemma?: string | null;
  at: number;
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
  const [customOpen, setCustomOpen] = useState(false);
  // 旧版的门槛存在 localStorage：搬进设置，保留用户选过的值
  useEffect(() => {
    if (!vocab) return;
    const moved = migrateLevel(vocab, readPref<unknown>("lens.scan.level", null, () => true));
    if (moved) updateSettings({ vocab: moved });
  }, [vocab, updateSettings]);
  const pickLevel = (choice: "me" | number) => updateSettings({ vocab: chooseLevel(choice, vocab?.estimate ?? 0) });
  const [marks, setMarks] = useState<boolean>(() => readPref("lens.reader.marks", true, (v) => typeof v === "boolean"));
  const [autoSave, setAutoSave] = useState<boolean>(() => readPref("lens.reader.autoSave", true, (v) => typeof v === "boolean"));
  const [tab, setTab] = useState<"dict" | "words" | "notes" | "sentence">("words");
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  // 正在编辑的原文；null 表示在阅读
  const [draft, setDraft] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [savingBody, setSavingBody] = useState(false);
  // 编辑方式：所见即所得 / Markdown 源码
  const [editMode, setEditMode] = useState<"rich" | "source">(() => readPref("lens.reader.editMode", "rich", (v) => v === "rich" || v === "source"));
  const richApi = useRef<WysiwygApi | null>(null);
  const [exporting, setExporting] = useState(false);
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
  const pdfAt = useRef<{ page: number; total: number } | null>(null);
  const pdfSave = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [tocOpen, setTocOpen] = useState(false);
  const [tocAt, setTocAt] = useState(-1);
  const tocRef = useRef<HTMLElement>(null);
  // 每排好一次版加一：接着扫描生词
  const [rendered, setRendered] = useState(0);
  const articleId = article?.id;

  // 书库例句跳过来：这篇排好版后找到那一句，滚到视野上部并闪一下；没找到（还没排到那一章）就等下一次排版
  const flash = useReader((s) => s.flash);
  useEffect(() => {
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
  }, [rendered, flash, articleId]);

  // 读文章、排版、包词，然后恢复上次读到的位置
  useEffect(() => {
    let alive = true;
    setArticle(null);
    setScan(null);
    setBook(null);
    setAt(null);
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

  useEffect(() => {
    const el = bodyRef.current;
    if (!article || !el || article.chapters > 0) return;
    el.innerHTML = renderMarkdown(article.body, imageLabel);
    index.current = wrapWords(el);
    setRendered((n) => n + 1);
    const v = view.current;
    if (v) settle(v, () => v.goPos(article.progress));
  }, [article]);

  const chapters = useMemo(() => (articleId !== undefined && book ? new ChapterCache((i) => bookChapter(articleId, i), book.chapters.length) : null), [articleId, book]);
  // 正在换章：新的一章排好之前不再翻
  const turning = useRef(false);

  // 电子书：换章时读这一章、排版，到目录指的位置或上次读到的位置
  useEffect(() => {
    const el = bodyRef.current;
    if (articleId === undefined || !el || !book || !at || !chapters) return;
    let alive = true;
    setScan(null);
    const href = book.chapters[at.idx].href;
    chapters.get(at.idx).then(
      (raw) => {
        if (!alive) return;
        el.innerHTML = renderBookChapter(raw, href, articleId, imageLabel);
        index.current = wrapWords(el);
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
        turning.current = false;
        if (alive) setError(String(e));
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

  // 换章：先把新的位置存下来，上一章没来得及存的就不要了
  const toChapter = (next: { idx: number; pos: number; anchor?: string | null; edge?: "start" | "end" }) => {
    if (articleId === undefined) return;
    clearTimeout(saveTimer.current);
    unsaved.current = null;
    void setBookProgress(articleId, next.idx, next.pos).catch(() => undefined);
    setAt(next);
  };

  // 跳到书签：同一章直接滚过去，别的章先换章再滚到位置
  const jumpTo = (chapter: number, pos: number) => {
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
  const ann = useReaderAnnotations({ body: bodyRef, view, articleId, chapter: book ? (at?.idx ?? 0) : 0, rendered, enabled: !!article && draft === null && pdfView === "reflow" });
  const annCount = useAnnotations((s) => s.items.length);
  // 长难句拆解：换文章清空；开始拆就打开右栏、切到「拆解」页
  const sentenceCount = useSentences((s) => s.items.length);
  // 选中文字点「翻译」：卡片浮在选区下方；换文章、换章时收起
  const [translating, setTranslating] = useState<TranslateState | null>(null);
  const closeTranslate = useCallback(() => setTranslating(null), []);
  useEffect(() => useSentences.getState().reset(articleId ?? null), [articleId]);
  useEffect(() => setTranslating(null), [articleId, at?.idx]);
  const showSentence = () => {
    setTab("sentence");
    if (!useReader.getState().sideHost) useSettings.getState().updateLayout({ showContext: true });
  };

  const onPdfPage = (page: number, total: number) => {
    pdfAt.current = { page, total };
    clearTimeout(pdfSave.current);
    if (articleId !== undefined) pdfSave.current = setTimeout(() => void setBookPdfState(articleId, "pages", page).catch(() => undefined), 600);
  };

  const goChapter = (idx: number, anchor?: string | null) => {
    setTocOpen(false);
    if (!book || articleId === undefined || idx < 0 || idx >= book.chapters.length) return;
    if (idx === at?.idx) {
      if (!goAnchor(view.current, bodyRef.current, anchor)) view.current?.goEdge("start");
      return;
    }
    toChapter({ idx, pos: 0, anchor });
  };

  useEffect(() => {
    if (!tocOpen) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !(e.target as HTMLElement).closest?.("[data-toc]")) setTocOpen(false);
    };
    // 打开时把当前项滚到中间（只滚目录自己，不动正文）
    const nav = tocRef.current;
    const current = nav?.querySelector<HTMLElement>("[aria-current]");
    if (nav && current) nav.scrollTop = current.offsetTop - nav.clientHeight / 2;
    window.addEventListener("keydown", close);
    window.addEventListener("mousedown", close);
    return () => {
      window.removeEventListener("keydown", close);
      window.removeEventListener("mousedown", close);
    };
  }, [tocOpen]);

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

  // 往下读时收起工具栏，让出版面；往上滑、回到顶部或鼠标移到最上面时再出来（编辑时一直显示）
  const [barHidden, setBarHidden] = useState(false);
  useEffect(() => {
    if (!article || draft !== null) {
      setBarHidden(false);
      return;
    }
    const root = scrollRoot();
    let last = root.scrollTop;
    const onScroll = () => {
      const top = root.scrollTop;
      const d = top - last;
      if (top < 60) setBarHidden(false);
      else if (d > 6) setBarHidden(true);
      else if (d < -6) setBarHidden(false);
      if (Math.abs(d) > 6) last = top;
    };
    const onMove = (e: MouseEvent) => {
      if (e.clientY - root.getBoundingClientRect().top < 48) setBarHidden(false);
    };
    root.addEventListener("scroll", onScroll, { passive: true });
    root.addEventListener("mousemove", onMove, { passive: true });
    return () => {
      root.removeEventListener("scroll", onScroll);
      root.removeEventListener("mousemove", onMove);
    };
  }, [article, draft]);

  // 阅读计时（周报用）；往前读的位置换算成读过的词数（只算往前，回翻和刚打开时跳到上次的位置不算）
  const readingTimer = useReadingTimer(articleId, !!article && draft === null);
  const readWords = useRef(new ReadWords());

  // 记下读到哪里
  const [pages, setPages] = useState<{ left: number; percent: number } | null>(null);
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
      setPages(p && index.current ? { left: p.total - p.shown, percent: at === 1 && last ? 100 : Math.min(99, Math.round(bookFraction(words, chapterIdx ?? 0, at) * 100)) } : null);
    };
    showPages();
    const offLayout = v.onLayout?.(showPages);
    const off = v.subscribe((why) => {
      showPages();
      const pos = here();
      const n = readWords.current.at(`${article.id}:${chapterIdx ?? 0}`, pos, index.current?.spans.length ?? 0, why);
      if (n > 0) readingTimer.current?.addWords(n);
      const el = bodyRef.current;
      if (book && chapterIdx !== undefined && el) setTocAt(tocIndexAt(book.toc, chapterIdx, el, v));
      const save = () => {
        unsaved.current = null;
        void (chapterIdx === undefined ? setArticleProgress(article.id, pos) : setBookProgress(article.id, chapterIdx, pos)).catch(() => undefined);
      };
      clearTimeout(saveTimer.current);
      // 滚动视图停下来才通知，当场存；翻页每翻一下都通知，等停下来再存
      if (!v.relayout) return save();
      unsaved.current = save;
      saveTimer.current = setTimeout(save, 600);
    });
    return () => {
      off();
      offLayout?.();
    };
  }, [article, book, chapterIdx, mode]);

  // ── 翻页 ──
  const paged = mode === "page" && draft === null && pdfView === "reflow";
  // 点词时右栏关着就在词旁弹卡片；钉住的卡片留在原处，翻页、换章都不收
  const [card, setCard] = useState<WordCardState | null>(null);
  const cardNow = useRef(card);
  cardNow.current = card;
  const closeCard = useCallback((force = false) => setCard((c) => (c?.pinned && !force ? c : null)), []);
  /** 刚因为又点了这个词而收起：接着到的 click 不再弹出 */
  const closedBy = useRef<Element | null>(null);
  const closeFloats = () => {
    ann.setBar(null);
    ann.setCard(null);
    setTranslating(null);
    closeCard();
  };
  const turn = (dir: 1 | -1) => {
    const v = view.current;
    if (!article || !v || turning.current) return;
    closeFloats();
    if (v.turn(dir) === "moved") return;
    // 往后翻过本章最后一页：剩下的也算读过了
    if (dir > 0) readingTimer.current?.addWords(readWords.current.finish(index.current?.spans.length ?? 0));
    const idx = (at?.idx ?? 0) + dir;
    if (!book || !at || idx < 0 || idx >= book.chapters.length) return;
    turning.current = true;
    toChapter({ idx, pos: dir > 0 ? 0 : 1, edge: dir > 0 ? "start" : "end" });
  };
  const seek = (fraction: number) => {
    closeFloats();
    if (!book) return view.current?.goPos(fraction);
    const to = bookAt(
      book.chapters.map((c) => c.words),
      fraction,
    );
    jumpTo(to.chapter, to.pos);
  };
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
            saveReadingContext(word, para.paragraph, para.sel16, article.title).catch(() => null),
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

  const onClick = (e: React.MouseEvent) => {
    const t = e.target as HTMLElement;
    const again = closedBy.current;
    closedBy.current = null;
    const a = t.closest("a");
    if (a) {
      e.preventDefault();
      const href = a.getAttribute("href") ?? "";
      if (/^https?:\/\//i.test(href)) void openUrl(href);
      else if (book && at && !/^[a-z][a-z0-9+.-]*:/i.test(href)) {
        // 书里的链接（脚注、目录页）：跳到那一章的那个位置
        const [path, anchor] = resolveBookPath(book.chapters[at.idx].href, href);
        const idx = book.chapters.findIndex((c) => c.href === path);
        if (idx >= 0) goChapter(idx, anchor);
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
  const onMouseUp = (e: React.MouseEvent) => {
    if (e.button !== 0 || e.detail > 1) return;
    setTimeout(() => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
      const text = sel.toString().trim();
      if (acceptable(text, true)) void pick(text.replace(/\s+/g, " "), sel.getRangeAt(0));
    }, 0);
  };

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
    void doSave(picked, true);
  }, [picked, autoSave, done, handle, cards, doSave]);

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
    if (!useReader.getState().sideHost) useSettings.getState().updateLayout({ showContext: true });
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
    useSettings.getState().updateLayout({ showContext: true });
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
    setEditingTitle(false);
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
  // 开关右栏、换章：词的位置变了，卡片收起（钉住的留着）
  useEffect(() => closeCard(), [sideHost, at?.idx, pdfView, closeCard]);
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

  const toggle = (key: string, v: boolean, set: (v: boolean) => void) => {
    set(v);
    writePref(key, v);
  };

  return (
    <div className={styles.fit} data-reader-paged={paged || undefined}>
      <div className={styles.wide}>
        <header className={styles.readerBar} data-hidden={(barHidden && !tocOpen) || undefined} onFocus={() => setBarHidden(false)}>
          <button type="button" className={styles.ghost} onClick={onBack} disabled={draft !== null}>
            {tr("← 文章库")}
          </button>
          {editingTitle && article ? (
            <input
              className={styles.titleInput}
              defaultValue={article.title}
              autoFocus
              aria-label={tr("文章标题")}
              onBlur={(e) => void saveTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void saveTitle(e.currentTarget.value);
                if (e.key === "Escape") setEditingTitle(false);
              }}
            />
          ) : (
            <button type="button" className={styles.titleBtn} data-book={book ? "" : undefined} title={tr("改标题")} onClick={() => setEditingTitle(true)} disabled={!article}>
              {article?.title ?? "…"}
            </button>
          )}
          {chapterInfo && book && at && (
            <span className={styles.tocWrap} data-toc="">
              <button
                type="button"
                className={styles.chapterBtn}
                data-hint="toc"
                aria-expanded={tocOpen}
                title={tr("目录")}
                onClick={() => {
                  markHint("toc");
                  setTocOpen((o) => !o);
                }}
              >
                {tocItem?.title ?? chapterInfo.title}
              </button>
              <Hint id="toc" anchor="toc" show={!tocOpen && book.toc.length > 1}>
                {tr("点章节名打开目录，可以跳到任意一章。")}
              </Hint>
              {tocOpen && (
                <nav ref={tocRef} className={styles.toc} aria-label={tr("目录")}>
                  {book.toc.map((t, i) => (
                    <button
                      key={`${i}-${t.chapter}`}
                      type="button"
                      className={styles.tocItem}
                      style={{ paddingLeft: 10 + t.level * 16 }}
                      aria-current={i === tocAt || undefined}
                      onClick={() => goChapter(t.chapter, t.anchor)}
                    >
                      {t.title}
                    </button>
                  ))}
                </nav>
              )}
            </span>
          )}
          <span className={styles.barSpacer} />
          {draft !== null ? (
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
          ) : (
            <>
              {/* 书签记的是重排正文里的位置：原版视图时不显示 */}
              {article && pdfView === "reflow" && (
                <Bookmarks
                  view={view}
                  articleId={article.id}
                  chapter={at?.idx ?? 0}
                  chapterTitles={book ? book.chapters.map((c) => c.title) : null}
                  onJump={jumpTo}
                />
              )}
              {book?.pdfPages && (
                <div role="group" aria-label={tr("PDF 显示方式")} className={styles.segmentedSmall}>
                  <button type="button" aria-pressed={pdfView === "reflow"} onClick={() => switchPdfView("reflow")} title={tr("按 Lens 的排版阅读，标出生词")}>
                    {tr("重排")}
                  </button>
                  <button type="button" aria-pressed={pdfView === "pages"} onClick={() => switchPdfView("pages")} title={tr("照原样一页页显示，图表公式都在")}>
                    {tr("原版")}
                  </button>
                </div>
              )}
              <button type="button" className={styles.ghost} onClick={() => setExporting(true)} disabled={!article || !scan} title={tr("导出 PDF / HTML：标注过的原文 + 词汇表")}>
                {tr("导出")}
              </button>
              <label className={styles.inline}>
                {tr("词汇量")}
                <select
                  value={vocab?.follow && vocab.estimate > 0 ? "me" : customOpen ? "custom" : String(level)}
                  onChange={(e) => {
                    const v = e.target.value;
                    setCustomOpen(v === "custom");
                    if (v === "me") pickLevel("me");
                    else if (v !== "custom") pickLevel(Number(v));
                  }}
                >
                  {!!vocab?.estimate && <option value="me">{tr("我的词汇量（{n}）", { n: vocab.estimate.toLocaleString() })}</option>}
                  {LEVELS.map((l) => (
                    <option key={l} value={l}>
                      {tr("最常用的 {n} 词", { n: l })}
                    </option>
                  ))}
                  {!LEVELS.includes(level) && !(vocab?.follow && vocab.estimate > 0) && <option value={level}>{tr("最常用的 {n} 词", { n: level })}</option>}
                  <option value="custom">{tr("自定义…")}</option>
                </select>
                {customOpen && (
                  <input
                    type="number"
                    min={1}
                    max={40000}
                    defaultValue={level}
                    aria-label={tr("自定义词汇量")}
                    autoFocus
                    style={{ width: 84 }}
                    onBlur={(e) => {
                      if (Number(e.target.value) > 0) pickLevel(Number(e.target.value));
                      setCustomOpen(false);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.currentTarget.blur();
                      if (e.key === "Escape") setCustomOpen(false);
                    }}
                  />
                )}
              </label>
              <label className={styles.inline}>
                <input type="checkbox" checked={marks} onChange={(e) => toggle("lens.reader.marks", e.target.checked, setMarks)} />
                {tr("标出生词")}
              </label>
              <label className={styles.inline} title={tr("点词查到后，连同所在句子收进生词本")}>
                <input type="checkbox" checked={autoSave} onChange={(e) => toggle("lens.reader.autoSave", e.target.checked, setAutoSave)} />
                {tr("查词自动收藏")}
              </label>
            </>
          )}
        </header>

        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}

        <div className={styles.paper} data-paged={paged || undefined} onDoubleClick={onBlankDoubleClick}>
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
            <PdfPages articleId={article.id} pdfPages={book.pdfPages} start={pdfStart} onPage={onPdfPage} onPick={(w, r) => void pick(w, r)} />
          )}
          <PageStage
            stage={stageRef}
            paged={paged}
            whole={!book}
            left={pages?.left ?? null}
            percent={pages?.percent ?? 0}
            onTurn={turn}
            onSeek={seek}
            bookmarked={false}
            onUnbookmark={() => undefined}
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
          {article && !paged && draft === null && <p className={styles.faint}>{tr("点一个词查词，拖选可以查短语。")}</p>}
        </div>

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

        {sideHost &&
          createPortal(
            draft !== null ? (
              // 编辑时生词表对不上正文，保存后重新统计
              <p className={styles.sideEmpty}>{tr("正在编辑正文，保存后重新统计生词。")}</p>
            ) : (
              <section className={styles.panel} aria-label={tr("释义与生词")}>
                <div role="tablist" aria-label={tr("右侧栏")} className={styles.segmented}>
                  <button type="button" role="tab" aria-selected={tab === "dict"} aria-pressed={tab === "dict"} onClick={() => setTab("dict")}>
                    {tr("释义")}
                  </button>
                  <button type="button" role="tab" aria-selected={tab === "words"} aria-pressed={tab === "words"} onClick={() => setTab("words")}>
                    {tr("生词")} {scan ? scan.words.filter((w) => w.status === "new").length : ""}
                  </button>
                  <button type="button" role="tab" aria-selected={tab === "notes"} aria-pressed={tab === "notes"} onClick={() => setTab("notes")}>
                    {tr("批注")} {annCount || ""}
                  </button>
                  <button type="button" role="tab" aria-selected={tab === "sentence"} aria-pressed={tab === "sentence"} onClick={() => setTab("sentence")}>
                    {tr("拆解")} {sentenceCount || ""}
                  </button>
                </div>
                {tab === "sentence" ? (
                  <SentencePanel />
                ) : tab === "notes" ? (
                  <AnnotationList
                    chapterTitles={book ? book.chapters.map((c) => c.title) : null}
                    missing={ann.missing}
                    onReveal={(a) => {
                      if (pdfView === "pages") switchPdfView("reflow");
                      ann.reveal(a, (idx) => goChapter(idx));
                    }}
                    onExport={() =>
                      void exportNotesPdf({
                        title: article?.title ?? "",
                        author: article?.author ?? null,
                        chapterTitles: book ? book.chapters.map((c) => c.title) : null,
                        items: useAnnotations.getState().items,
                        missing: ann.missing,
                      })
                    }
                  />
                ) : tab === "dict" ? (
                  <DictPanel
                    picked={picked}
                    autoSave={autoSave}
                    savedWords={savedWords}
                    onSave={(p) => void doSave(p, false)}
                    onLookup={lookupInPanel}
                    onRequery={requery}
                  />
                ) : (
                  <WordsPanel
                    scan={scan}
                    title={article?.title ?? ""}
                    onLocate={locate}
                    onLookup={lookupInPanel}
                    onChanged={() => void rescan()}
                    onError={setError}
                  />
                )}
              </section>
            ),
            sideHost,
          )}
      </div>
    </div>
  );
}

// ── 右侧栏：释义 ──

function DictPanel({
  picked,
  autoSave,
  savedWords,
  onSave,
  onLookup,
  onRequery,
}: {
  picked: Picked | null;
  autoSave: boolean;
  savedWords: Set<string>;
  onSave: (p: Picked) => void;
  onLookup: (w: string) => void;
  onRequery: (w: string) => void;
}) {
  const { handle, cards, done } = useLookup();
  const copyCfg = useSettings((s) => s.settings?.copy) ?? DEFAULT_COPY;
  const updateSettings = useSettings((s) => s.update);
  const [gloss, setGloss] = useState<WordGloss | null>(null);
  const [inBook, setInBook] = useState(false);
  const word = handle?.query.trim() ?? "";
  // 词头可以直接改：改完回车重新查
  const [q, setQ] = useState(word);
  useEffect(() => setQ(word), [word]);
  const submitQuery = () => {
    const t = q.trim();
    if (t && t !== word) onRequery(t);
  };

  useEffect(() => {
    setGloss(null);
    setInBook(false);
    if (!word) return;
    let alive = true;
    wordGlosses([word]).then((g) => alive && setGloss(g[0] ?? null), () => undefined);
    wordId(word).then((id) => alive && setInBook(id !== null), () => undefined);
    return () => {
      alive = false;
    };
  }, [word, savedWords]);

  if (!picked || !handle) {
    return <p className={styles.empty}>{tr("点文章里的词，释义显示在这里。")}</p>;
  }
  // 词典的内容和顺序跟查词页一样，按当前场景配置组（设置 › 词典里调）
  const hits = cards.filter((c) => c.status === "hit" || c.status === "pending");
  const isPicked = picked.word === word;

  return (
    <div className={styles.dictPanel}>
      <div className={styles.dictHead}>
        <form
          className={styles.queryForm}
          onSubmit={(e) => {
            e.preventDefault();
            submitQuery();
          }}
        >
          <input
            className={styles.queryInput}
            value={q}
            size={Math.max(4, q.length + 1)}
            spellCheck={false}
            aria-label={tr("查的词（可以改，回车重新查）")}
            title={tr("可以改，回车重新查")}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              // 回车直接在这里处理：不依赖表单的隐式提交（别处的全局按键处理可能先拦下）
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submitQuery();
              } else if (e.key === "Escape") setQ(word);
            }}
          />
        </form>
        {gloss?.pos && <span className={styles.pos}>{gloss.pos}</span>}
        {picked.lemma && isPicked && picked.lemma !== word.toLowerCase() && (
          <button type="button" className={styles.lemmaBtn} onClick={() => onRequery(picked.lemma ?? word)} title={tr("查这个词的原形")}>
            {tr("查原形 {w}", { w: picked.lemma })}
          </button>
        )}
        <span className={styles.barSpacer} />
        {inBook ? (
          <span className={styles.savedTag}>{tr("已在生词本")}</span>
        ) : (
          <button type="button" className={styles.primarySmall} disabled={!done || hits.length === 0} onClick={() => onSave(isPicked ? picked : { word, contextId: null, at: Date.now() })}>
            {tr("收藏")}
          </button>
        )}
        <button type="button" className={styles.link} onClick={() => useRoute.getState().go("lookup")}>
          {tr("在查词页打开")}
        </button>
      </div>
      {gloss?.gloss && <p className={styles.glossLine}>{gloss.gloss}</p>}
      {!autoSave && isPicked && picked.contextId !== null && !inBook && <p className={styles.faint}>{tr("收藏时会带上这句原文。")}</p>}
      {done && hits.length === 0 && <p className={styles.empty}>{tr("本地词典里没有「{q}」", { q: word })}</p>}
      <div className={styles.cards}>
        {hits.map((c) => (
          <DictCard
            key={c.id}
            card={c}
            onEntry={onLookup}
            onToggleKeyDown={() => undefined}
            copyFormat={copyCfg.defaultFormat}
            onCopy={(f) => void copyCard(c, f, copyCfg)}
            onSetDefaultFormat={(f: CopyFormat) => {
              updateSettings({ copy: { defaultFormat: f } });
              toast(tr("默认复制格式：{format}", { format: tr(FORMAT_NAME[f]) }));
            }}
            onQueryOnline={() => void useLookup.getState().queryOnline(c.id)}
          />
        ))}
      </div>
    </div>
  );
}

// ── 右侧栏：生词 ──

function WordsPanel({
  scan,
  title,
  onLocate,
  onLookup,
  onChanged,
  onError,
}: {
  scan: ScanResult | null;
  title: string;
  onLocate: (lemma: string) => void;
  onLookup: (w: string) => void;
  onChanged: () => void;
  onError: (e: string) => void;
}) {
  const [group, setGroup] = useState<ScanStatus>("new");
  const [sort, setSort] = useState<"order" | "rank">("order");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [glosses, setGlosses] = useState<Map<string, WordGloss>>(new Map());

  useEffect(() => {
    setPicked(new Set((scan?.words ?? []).filter((w) => w.status === "new").map((w) => w.lemma)));
  }, [scan]);

  useEffect(() => {
    if (!scan) return;
    let alive = true;
    const need = scan.words.map((w) => w.lemma).filter((l) => !glosses.has(l));
    void (async () => {
      for (let i = 0; i < need.length; i += GLOSS_BATCH) {
        const batch = await wordGlosses(need.slice(i, i + GLOSS_BATCH)).catch(() => []);
        if (!alive) return;
        setGlosses((prev) => {
          const next = new Map(prev);
          for (const g of batch) next.set(g.word, g);
          return next;
        });
      }
    })();
    return () => {
      alive = false;
    };
    // glosses 不进依赖：只在扫描结果变化时补取
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scan]);

  const counts = useMemo(() => {
    const c = { new: 0, saved: 0, known: 0 };
    for (const w of scan?.words ?? []) c[w.status] += 1;
    return c;
  }, [scan]);

  const shown = useMemo(() => {
    const list = (scan?.words ?? []).filter((w) => w.status === group);
    return sort === "rank" ? [...list].sort((a, b) => (b.rank ?? 1e9) - (a.rank ?? 1e9)) : list;
  }, [scan, group, sort]);

  // hook 都要写在这个提前 return 之前：扫描中→扫描完多出一个 hook，React 报 #310「界面出错」
  const [confirmClear, setConfirmClear] = useState(false);

  if (!scan) return <p className={styles.empty}>{tr("扫描中…")}</p>;

  const pickedNew = shown.filter((w) => picked.has(w.lemma));

  const markKnown = async (lemmas: string[], known: boolean) => {
    try {
      await setKnownWords(lemmas, known);
      void syncVocab();
      onChanged();
    } catch (e) {
      onError(String(e));
    }
  };

  // 导入用户认识的词表：都标成「认识」，生词标得更准
  const importKnown = async () => {
    const path = await openDialog({
      multiple: false,
      title: tr("选择认识的词表"),
      filters: [{ name: tr("词表"), extensions: ["txt", "csv", "tsv", "md"] }],
    });
    if (typeof path !== "string") return;
    try {
      const r = await importKnownWords(path);
      toast(tr("认出 {found} 个词，新增 {added} 个「认识」（共 {total} 个）", { found: r.found, added: r.added, total: r.total }));
      onChanged();
    } catch (e) {
      onError(String(e));
    }
  };
  const clearKnown = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setConfirmClear(false);
    try {
      await clearKnownWords();
      toast(tr("已清空「认识」的词"));
      onChanged();
    } catch (e) {
      onError(String(e));
    }
  };

  const savePicked = async (words: ScanWord[]) => {
    try {
      const n = await saveScannedWords(
        words.map((w) => ({
          lemma: w.lemma,
          surface: w.forms[0] ?? w.lemma,
          sentence: w.sentence,
          hlStart: w.hlStart,
          hlEnd: w.hlEnd,
          brief: glosses.get(w.lemma)?.gloss ?? null,
        })),
        title,
      );
      toast(tr("已加入生词本：{n} 个词", { n }));
      onChanged();
    } catch (e) {
      onError(String(e));
    }
  };

  return (
    <div className={styles.wordsPanel}>
      <p className={styles.stats}>
        {tr("{total} 词 · {unique} 个不同的词 · 生词 {n} 个 · 认识 {pct}%", {
          total: scan.total,
          unique: scan.unique,
          n: counts.new,
          pct: Math.round(scan.coverage * 100),
        })}
      </p>
      <div className={styles.panelHead}>
        <div role="group" aria-label={tr("分组")} className={styles.segmentedSmall}>
          {(["new", "saved", "known"] as const).map((s) => (
            <button key={s} type="button" aria-pressed={group === s} onClick={() => setGroup(s)}>
              {s === "new" ? tr("生词") : s === "saved" ? tr("已收藏") : tr("认识")} {counts[s]}
            </button>
          ))}
        </div>
        <button type="button" className={styles.link} onClick={() => setSort(sort === "order" ? "rank" : "order")}>
          {sort === "order" ? tr("按出现顺序") : tr("难的在前")}
        </button>
      </div>
      <div className={styles.knownBar}>
        <button
          type="button"
          className={styles.link}
          onClick={() => void importKnown()}
          title={tr("txt / csv，每行一个词（后面带释义、序号也行）；词表里的词都标成「认识」，不再算生词")}
        >
          {tr("导入认识的词表…")}
        </button>
        {group === "known" && counts.known > 0 && (
          <button type="button" className={confirmClear ? styles.danger : styles.link} onClick={() => void clearKnown()} onBlur={() => setConfirmClear(false)}>
            {confirmClear ? tr("确定清空全部「认识」？") : tr("清空「认识」")}
          </button>
        )}
      </div>

      {group === "new" && shown.length > 0 && (
        <div className={styles.bulk}>
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={pickedNew.length === shown.length}
              ref={(el) => {
                if (el) el.indeterminate = pickedNew.length > 0 && pickedNew.length < shown.length;
              }}
              onChange={(e) => setPicked(e.target.checked ? new Set(shown.map((w) => w.lemma)) : new Set())}
            />
            {tr("全选")}
          </label>
          <button type="button" className={styles.primarySmall} disabled={pickedNew.length === 0} onClick={() => void savePicked(pickedNew)}>
            {tr("加入生词本（{n}）", { n: pickedNew.length })}
          </button>
          <button type="button" className={styles.ghost} disabled={pickedNew.length === 0} onClick={() => void markKnown(pickedNew.map((w) => w.lemma), true)}>
            {tr("标为认识")}
          </button>
        </div>
      )}

      {shown.length === 0 ? (
        <p className={styles.empty}>{group === "new" ? tr("没有超过词汇量的生词。") : tr("这一组是空的。")}</p>
      ) : (
        <ul className={styles.list}>
          {shown.map((w) => {
            const g = glosses.get(w.lemma);
            return (
              <li key={w.lemma} className={styles.row}>
                {group === "new" && (
                  <input
                    type="checkbox"
                    aria-label={tr("选中 {w}", { w: w.lemma })}
                    checked={picked.has(w.lemma)}
                    onChange={(e) =>
                      setPicked((prev) => {
                        const next = new Set(prev);
                        if (e.target.checked) next.add(w.lemma);
                        else next.delete(w.lemma);
                        return next;
                      })
                    }
                  />
                )}
                <div className={styles.rowMain}>
                  <div className={styles.rowLine}>
                    <button type="button" className={styles.word} title={tr("在文中找到它")} onClick={() => onLocate(w.lemma)}>
                      {w.lemma}
                    </button>
                    {g?.pos && <span className={styles.pos}>{g.pos}</span>}
                    {w.count > 1 && <span className={styles.faint}>×{w.count}</span>}
                  </div>
                  <div className={styles.gloss} title={g?.dict ? tr("中文释义取自《{d}》", { d: g.dict }) : g ? tr("当前配置组的本地词典里没有中文释义") : undefined}>
                    {g ? (g.gloss ?? "—") : "…"}
                  </div>
                </div>
                <span className={styles.rank} title={scan.source === "coca" ? tr("COCA 词频排名（数字越大越少见）") : tr("内置词频表排名（数字越大越少见；导入 COCA 后改用 COCA）")}>
                  {w.rank ? `#${w.rank}` : tr("罕见")}
                </span>
                <button type="button" className={styles.link} onClick={() => onLookup(w.lemma)}>
                  {tr("查")}
                </button>
                {w.status === "new" && (
                  <button type="button" className={styles.link} onClick={() => void markKnown([w.lemma], true)}>
                    {tr("认识")}
                  </button>
                )}
                {w.status === "known" && (
                  <button type="button" className={styles.link} onClick={() => void markKnown([w.lemma], false)}>
                    {tr("撤销")}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
