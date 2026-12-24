// 书库：顶上接着上次读，下面是书（封面或列表）和文章。

import { useEffect, useState, type ReactNode } from "react";
import { PlusIcon, SearchIcon } from "../../components/icons";
import { getLang, tr } from "../../i18n";
import type { ArticleMeta } from "../../ipc/articles";
import { WeeklyLine } from "../../weekly/WeeklyLine";
import { BookCover } from "./BookCover";
import { readPref, writePref } from "./prefs";
import { progressLabel, quoteOf, shelve } from "./shelve";
import { ShelfHits, useShelfHits } from "./ShelfHits";
import styles from "./Shelf.module.css";

type View = "covers" | "list";
const VIEW_KEY = "lens.reader.shelfView";

function date(ms: number): string {
  const d = new Date(ms);
  if (getLang() === "en") return d.toLocaleDateString("en", { month: "short", day: "numeric", year: "numeric" });
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function progressText(a: ArticleMeta): string {
  const p = progressLabel(a);
  return p.kind === "new" ? tr("未开始") : p.kind === "done" ? tr("读完") : tr("读到 {p}%", { p: p.percent });
}

interface Props {
  /** null = 还没读出来 */
  list: ArticleMeta[] | null;
  onOpen: (id: number) => void;
  onRemove: (id: number) => Promise<void>;
  onPickFiles: () => void;
  onPaste: () => void;
  /** 出错提示、粘贴框 */
  children?: ReactNode;
}

export function Shelf({ list, onOpen, onRemove, onPickFiles, onPaste, children }: Props) {
  const [query, setQuery] = useState("");
  const [view, setView] = useState<View>(() => readPref<View>(VIEW_KEY, "covers", (v) => v === "covers" || v === "list"));
  const [confirming, setConfirming] = useState<number | null>(null);
  const pickView = (v: View) => {
    setView(v);
    writePref(VIEW_KEY, v);
  };
  const { current, books, articles } = shelve(list ?? [], query);
  const inText = useShelfHits(query);
  const empty = list !== null && list.length === 0;

  const remover = (a: ArticleMeta) =>
    confirming === a.id ? (
      <span className={styles.confirm}>
        <button type="button" className={styles.danger} autoFocus onClick={() => void onRemove(a.id).finally(() => setConfirming(null))}>
          {tr("确认删除")}
        </button>
        <button type="button" onClick={() => setConfirming(null)}>
          {tr("取消")}
        </button>
      </span>
    ) : (
      <button type="button" className={styles.remove} aria-label={tr("删除「{t}」", { t: a.title })} onClick={() => setConfirming(a.id)}>
        ×
      </button>
    );

  const row = (a: ArticleMeta) => (
    <li key={a.id} className={styles.row} data-confirming={confirming === a.id || undefined}>
      <button type="button" className={styles.rowMain} onClick={() => onOpen(a.id)}>
        {a.chapters > 0 && (
          <span className={styles.thumb}>
            <BookCover book={a} small />
          </span>
        )}
        <span className={styles.rowText}>
          <span className={styles.rowTitle}>{a.title}</span>
          {a.author && <span className={styles.rowSub}>{a.author}</span>}
        </span>
        <span className={styles.rowMeta}>
          {progressLabel(a).kind !== "new" && `${progressText(a)} · `}
          {tr("{n} 词", { n: a.words.toLocaleString() })}
          {` · ${date(a.openedAt ?? a.createdAt)}`}
        </span>
      </button>
      {remover(a)}
    </li>
  );

  return (
    <div className={styles.shelf}>
      <header className={styles.head}>
        <h1 data-ui="page-title" className={styles.title}>{tr("阅读")}</h1>
        {!empty && (
          <>
            <label className={styles.search}>
              <SearchIcon size={15} />
              <input
                type="search"
                value={query}
                placeholder={tr("找书名、作者、正文")}
                aria-label={tr("找书名、作者、正文")}
                spellCheck={false}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Escape" || !query) return;
                  e.stopPropagation();
                  setQuery("");
                }}
              />
            </label>
            <div role="group" aria-label={tr("书怎么排")} className={styles.views}>
              <button type="button" aria-pressed={view === "covers"} onClick={() => pickView("covers")}>
                {tr("封面")}
              </button>
              <button type="button" aria-pressed={view === "list"} onClick={() => pickView("list")}>
                {tr("列表")}
              </button>
            </div>
          </>
        )}
        <AddMenu onPickFiles={onPickFiles} onPaste={onPaste} />
      </header>
      <WeeklyLine />
      {children}

      {empty && (
        <div className={styles.empty}>
          <p>{tr("把英文文章和电子书存进 Lens 来读：点词就在旁边弹出释义，查过的词连同所在句子自动收进生词本；生词按词频标在正文上。")}</p>
          <p>{tr("还没有文章。粘贴一篇，或打开 .md / .txt / .epub / .mobi / .azw3 / .pdf 文件，直接拖进窗口也行。")}</p>
        </div>
      )}

      {current && (
        <button type="button" className={styles.current} onClick={() => onOpen(current.id)}>
          {current.chapters > 0 && (
            <span className={styles.currentCover}>
              <BookCover book={current} />
            </span>
          )}
          <span className={styles.currentText}>
            <span className={styles.eyebrow}>{tr("继续读")}</span>
            <span className={styles.currentTitle}>{current.title}</span>
            <span className={styles.currentMeta}>{[current.chapters > 0 && current.chapterTitle !== current.title ? current.chapterTitle : null, progressText(current)].filter(Boolean).join(" · ")}</span>
            {(current.lastText ?? current.excerpt) && <span className={styles.quote}>{current.lastText ? quoteOf(current.lastText) : current.excerpt}</span>}
          </span>
        </button>
      )}

      {books.length > 0 && (
        <section aria-labelledby="shelf-books">
          <h2 id="shelf-books" className={styles.group}>
            {tr("书")}
          </h2>
          {view === "list" ? (
            <ul className={styles.rows}>{books.map(row)}</ul>
          ) : (
            <ul className={styles.covers}>
              {books.map((a) => (
                <li key={a.id} className={styles.tile} data-confirming={confirming === a.id || undefined}>
                  <button type="button" className={styles.tileMain} title={a.title} onClick={() => onOpen(a.id)}>
                    <BookCover book={a} />
                    <span className={styles.tileTitle}>{a.title}</span>
                    {a.author && <span className={styles.tileAuthor}>{a.author}</span>}
                    <span className={styles.tileMeta}>{progressText(a)}</span>
                  </button>
                  {remover(a)}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {articles.length > 0 && (
        <section aria-labelledby="shelf-articles">
          <h2 id="shelf-articles" className={styles.group}>
            {tr("文章")}
          </h2>
          <ul className={styles.rows}>{articles.map(row)}</ul>
        </section>
      )}

      {inText.length > 0 && (
        <section aria-labelledby="shelf-text">
          <h2 id="shelf-text" className={styles.group}>
            {tr("正文里")}
          </h2>
          <ShelfHits hits={inText} />
        </section>
      )}

      {query.trim() && books.length + articles.length + inText.length === 0 && <p className={styles.none}>{tr("没找到「{q}」。", { q: query.trim() })}</p>}
    </div>
  );
}

function AddMenu({ onPickFiles, onPaste }: { onPickFiles: () => void; onPaste: () => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !(e.target as Element).closest?.("[data-add-menu]")) setOpen(false);
    };
    window.addEventListener("keydown", close);
    window.addEventListener("mousedown", close);
    return () => {
      window.removeEventListener("keydown", close);
      window.removeEventListener("mousedown", close);
    };
  }, [open]);
  const run = (go: () => void) => () => {
    setOpen(false);
    go();
  };
  return (
    <div className={styles.add} data-add-menu="">
      <button type="button" className={styles.addBtn} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <PlusIcon size={15} />
        {tr("添加")}
      </button>
      {open && (
        <div role="menu" className={styles.menu}>
          <button type="button" role="menuitem" autoFocus onClick={run(onPickFiles)}>
            {tr("打开文件…")}
          </button>
          <button type="button" role="menuitem" onClick={run(onPaste)}>
            {tr("粘贴文章…")}
          </button>
        </div>
      )}
    </div>
  );
}
