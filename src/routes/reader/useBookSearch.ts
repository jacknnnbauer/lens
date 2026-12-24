// 书内搜索的状态：输入、结果、现在看的是第几处，以及正文里的标色。
// 结果由 Rust 逐章找出来；跳到一处时先换章，正文排好以后再对准那个词。

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { searchBook, type SearchHit, type SearchResults } from "../../ipc/articles";
import { useAnnotations } from "../../stores/annotations";
import { findHits, nearest } from "./findHits";
import type { ReadView } from "./readView";

const TYPING_MS = 180;
/** 滚动读法换章后要等它自己对准几帧，再去找那个词 */
const SETTLE_MS = 160;
const ALL = "lens-find";
const NOW = "lens-find-now";

export interface BookSearch {
  open: boolean;
  query: string;
  setQuery: (q: string) => void;
  result: SearchResults | null;
  /** 现在看的是第几条；-1 = 还没挑 */
  at: number;
  show: (i: number) => void;
  step: (dir: 1 | -1) => void;
  /** 打开并把光标放进输入框；已经开着就全选 */
  begin: () => void;
  close: () => void;
  /** 每次 begin 加一：输入框据此取得焦点 */
  focus: number;
}

interface Options {
  articleId: number | undefined;
  body: RefObject<HTMLDivElement | null>;
  view: RefObject<ReadView | null>;
  /** 正文每重新排一次加一；shown 是排出来的是第几章 */
  rendered: number;
  shown: RefObject<number>;
  /** 正文藏着（PDF 原版页面）：标色由 PdfPages 画；here = 正在看哪里 */
  original: boolean;
  here: () => { chapter: number; pos: number };
  /** 去这一处所在的章；已经在这一章时返回 false */
  goChapter: (hit: SearchHit) => boolean;
}

/** 一两个拉丁字母什么都找得到：等多打一个再找 */
const worth = (q: string) => /[^\x00-\x7f]/.test(q) || q.length > 1;

export function useBookSearch({ articleId, body, view, rendered, shown, original, here, goChapter }: Options): BookSearch {
  const [open, setOpen] = useState(false);
  const [focus, setFocus] = useState(0);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<SearchResults | null>(null);
  const [at, setAt] = useState(-1);
  // 要翻到现在这一处（换了一条、或刚换好章）；只是重画标色时不翻
  const pending = useRef(false);
  const [tick, setTick] = useState(0);
  const items = useAnnotations((s) => s.items);

  const begin = useCallback(() => {
    setOpen(true);
    setFocus((n) => n + 1);
  }, []);
  const close = useCallback(() => {
    setOpen(false);
    setAt(-1);
  }, []);
  useEffect(() => {
    setOpen(false);
    setQuery("");
    setResult(null);
    setAt(-1);
  }, [articleId]);

  const q = query.trim();
  useEffect(() => {
    setAt(-1);
    if (!open || articleId === undefined || !worth(q)) return setResult(null);
    let alive = true;
    const t = setTimeout(() => {
      searchBook(articleId, q).then(
        (r) => alive && setResult(r),
        () => alive && setResult(null),
      );
    }, TYPING_MS);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [open, articleId, q]);

  const hits = result?.hits ?? [];
  const show = (i: number) => {
    const hit = hits[i];
    if (!hit) return;
    setAt(i);
    pending.current = true;
    if (!goChapter(hit)) setTick((n) => n + 1);
  };
  const step = (dir: 1 | -1) => {
    if (!hits.length) return;
    if (at >= 0) return show((at + dir + hits.length) % hits.length);
    // 第一次：从正在读的地方往后（往前）找
    const from = here();
    const later = hits.findIndex((h) => h.chapter > from.chapter || (h.chapter === from.chapter && h.pos >= from.pos));
    if (dir > 0) show(Math.max(0, later));
    else show(((later < 0 ? hits.length : later) - 1 + hits.length) % hits.length);
  };

  // 标色：正文重排、批注重画都会换掉文字节点，跟着重来
  useEffect(() => {
    if (!("highlights" in CSS)) return;
    const el = body.current;
    const clear = () => {
      CSS.highlights.delete(ALL);
      CSS.highlights.delete(NOW);
    };
    if (!el || original || !open || !result?.hits.length || rendered === 0) return clear();
    const run = () => {
      clear();
      const found = findHits(el, result);
      if (!found.length) return;
      CSS.highlights.set(ALL, new Highlight(...found.map((h) => h.range)));
      const want = result.hits[at];
      const now = want?.chapter === shown.current ? found[nearest(found, want)] : undefined;
      if (!now) return;
      const mark = new Highlight(now.range);
      mark.priority = 1;
      CSS.highlights.set(NOW, mark);
      if (!pending.current) return;
      pending.current = false;
      view.current?.goEl(now.range, { middle: true });
    };
    if (view.current?.relayout) run();
    const t = view.current?.relayout ? undefined : setTimeout(run, pending.current ? SETTLE_MS : 0);
    return () => clearTimeout(t);
  }, [open, result, at, tick, rendered, items, body, view, shown, original]);
  useEffect(
    () => () => {
      if (!("highlights" in CSS)) return;
      CSS.highlights.delete(ALL);
      CSS.highlights.delete(NOW);
    },
    [],
  );

  return { open, query, setQuery, result, at, show, step, begin, close, focus };
}
