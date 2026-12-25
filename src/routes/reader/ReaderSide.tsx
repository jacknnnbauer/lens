// 阅读时的左栏：书名（点一下改名）、作者；下面是目录 / 批注 / 书签三选一。渲染在主窗口左侧栏里，回书库时让回给导航。

import { useEffect, useRef, useState } from "react";
import { tr } from "../../i18n";
import type { Annotation } from "../../ipc/annotations";
import type { Article, BookInfo } from "../../ipc/articles";
import { useKeyLabel } from "../../keys";
import { useAnnotations } from "../../stores/annotations";
import { AnnotationList } from "./Annotations";
import { BookCover } from "./BookCover";
import { readPref, writePref } from "./prefs";
import type { ReaderBookmarks } from "./readerBookmarks";
import { SearchLine, SearchResults } from "./BookSearchPanel";
import type { BookSearch } from "./useBookSearch";
import styles from "./ReaderSide.module.css";

type Tab = "toc" | "notes" | "marks";
const TAB_KEY = "lens.reader.sideTab";

interface Props {
  article: Article;
  book: BookInfo | null;
  /** 正在读第几章、目录里的哪一项 */
  chapter: number;
  tocAt: number;
  onRename: (title: string) => void;
  onGo: (chapter: number, anchor: string | null) => void;
  /** 原文改过、找不到位置的批注 */
  missing: Set<number>;
  onReveal: (a: Annotation) => void;
  onExportNotes: () => void;
  bookmarks: ReaderBookmarks;
  /** 这一页已经有书签；null = 现在不能加（PDF 原版视图、正在编辑） */
  marked: boolean | null;
  onJump: (chapter: number, pos: number) => void;
  search: BookSearch;
}

export function ReaderSide({ article, book, chapter, tocAt, onRename, onGo, missing, onReveal, onExportNotes, bookmarks, marked, onJump, search }: Props) {
  const [saved, setSaved] = useState<Tab>(() => readPref<Tab>(TAB_KEY, "toc", (v) => v === "toc" || v === "notes" || v === "marks"));
  const tab: Tab = saved === "toc" && !book ? "notes" : saved;
  const pick = (t: Tab) => {
    search.close();
    setSaved(t);
    writePref(TAB_KEY, t);
  };
  const notes = useAnnotations((s) => s.items.length);
  const [editing, setEditing] = useState(false);
  // 有结果（或确定没有）了才换掉目录；还在打第一个字时目录留着
  const finding = search.open && (search.result !== null || search.problem !== null);
  const titles = book ? book.chapters.map((c) => c.title) : null;

  // 没有目录的书按文件列出各章
  const toc = !book ? [] : book.toc.length > 0 ? book.toc : book.chapters.map((c) => ({ title: c.title, level: 0, chapter: c.idx, anchor: null }));
  const current = book && book.toc.length === 0 ? chapter : tocAt;
  const list = useRef<HTMLDivElement>(null);
  // 打开目录、读到下一节时，正在读的那一项都看得见（只滚列表自己）
  useEffect(() => {
    const box = list.current;
    const el = tab === "toc" ? box?.querySelector<HTMLElement>("[aria-current]") : null;
    if (!box || !el) return;
    const b = box.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.top < b.top || r.bottom > b.bottom) box.scrollTop += r.top - b.top - (b.height - r.height) / 2;
  }, [tab, current, finding]);

  const tabs: [Tab, string][] = [...(book ? ([["toc", tr("目录")]] as [Tab, string][]) : []), ["notes", `${tr("批注")} ${notes || ""}`], ["marks", `${tr("书签")} ${bookmarks.list.length || ""}`]];
  return (
    <div className={styles.side}>
      <header className={styles.head}>
        {book && (
          <span className={styles.cover}>
            <BookCover book={article} small />
          </span>
        )}
        <div className={styles.names}>
          {editing ? (
            <textarea
              className={styles.titleInput}
              defaultValue={article.title}
              autoFocus
              rows={2}
              aria-label={tr("文章标题")}
              onFocus={(e) => e.target.select()}
              onBlur={(e) => {
                setEditing(false);
                onRename(e.target.value.replace(/\s+/g, " "));
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.currentTarget.blur();
                } else if (e.key === "Escape") {
                  e.currentTarget.value = article.title;
                  e.currentTarget.blur();
                }
              }}
            />
          ) : (
            <button type="button" className={styles.title} title={tr("改标题")} onClick={() => setEditing(true)}>
              {article.title}
            </button>
          )}
          {article.author && <p className={styles.author}>{article.author}</p>}
        </div>
      </header>

      <SearchLine search={search} book={!!book} />

      <div ref={list} className={styles.list}>
        {finding ? (
          <SearchResults search={search} titles={titles} />
        ) : tab === "toc" ? (
          <nav className={styles.toc} aria-label={tr("目录")}>
            {toc.map((t, i) => (
              <button
                key={`${i}-${t.chapter}`}
                type="button"
                className={styles.tocItem}
                style={{ paddingLeft: 10 + t.level * 14 }}
                aria-current={i === current || undefined}
                onClick={() => onGo(t.chapter, t.anchor)}
              >
                {t.title}
              </button>
            ))}
          </nav>
        ) : tab === "notes" ? (
          <AnnotationList chapterTitles={titles} missing={missing} onReveal={onReveal} onExport={onExportNotes} />
        ) : (
          <BookmarkList bookmarks={bookmarks} titles={titles} marked={marked} onJump={onJump} />
        )}
      </div>

      <div role="tablist" aria-label={tr("左侧栏")} className={styles.tabs}>
        {tabs.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={!finding && tab === id} onClick={() => pick(id)}>
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

function BookmarkList({ bookmarks, titles, marked, onJump }: { bookmarks: ReaderBookmarks; titles: string[] | null; marked: boolean | null; onJump: (chapter: number, pos: number) => void }) {
  const key = useKeyLabel("bookmark");
  return (
    <>
      <button type="button" className={styles.add} disabled={marked === null} onClick={() => void bookmarks.toggle()}>
        {marked ? tr("取消这里的书签") : tr("＋ 在这里加书签")}
        <kbd>{key}</kbd>
      </button>
      {bookmarks.list.length === 0 ? (
        <p className={styles.empty}>{tr("还没有书签。读到想回头看的地方，加一个书签；读到哪里会自动记住，不用为这个加。")}</p>
      ) : (
        bookmarks.list.map((b) => (
          <div key={b.id} className={styles.mark}>
            <button type="button" className={styles.jump} onClick={() => onJump(b.chapter, b.pos)}>
              <span className={styles.where}>
                {titles ? `${titles[b.chapter] ?? tr("第 {n} 章", { n: b.chapter + 1 })} · ` : ""}
                {`${Math.round(b.pos * 100)}%`}
              </span>
              <span className={styles.label}>{b.label}</span>
            </button>
            <button type="button" className={styles.del} aria-label={tr("删除书签")} title={tr("删除书签")} onClick={() => void bookmarks.remove(b.id)}>
              ×
            </button>
          </div>
        ))
      )}
    </>
  );
}
