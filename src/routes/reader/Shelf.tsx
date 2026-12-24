// 书库：顶上接着上次读，下面是书（封面或列表）和文章。
// 书多了能按读到哪筛、换排法；把一本拖到另一本上成一个书单；右键标读完、改书名、放进书单、删除。

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ContextMenu, menuPoint, type MenuAt, type MenuItem } from "../../components/ContextMenu";
import { PlusIcon, SearchIcon } from "../../components/icons";
import { getLang, tr } from "../../i18n";
import { deleteGroup, describeArticle, putInGroup, renameGroup, setFinished, takeOutOfGroup, type ArticleMeta } from "../../ipc/articles";
import { toast } from "../../stores/toast";
import { motionReduced } from "../../theme/motion";
import { WeeklyLine } from "../../weekly/WeeklyLine";
import { BookCover } from "./BookCover";
import { BookDetailsDialog } from "./BookDetailsDialog";
import { readPref, writePref } from "./prefs";
import type { Drop } from "./shelfDrop";
import { arrange, ARRANGE_FROM, cells, countBooks, FILTERS, groupName, progressLabel, quoteOf, shelve, SORTS, type ShelfCell, type ShelfFilter, type ShelfSort } from "./shelve";
import { ShelfHits, useShelfHits } from "./ShelfHits";
import { useShelfDrag } from "./useShelfDrag";
import styles from "./Shelf.module.css";

type View = "covers" | "list";
const VIEW_KEY = "lens.reader.shelfView";
const FILTER_KEY = "lens.reader.shelfFilter";
const SORT_KEY = "lens.reader.shelfSort";
const FILTER_NAMES: Record<ShelfFilter, string> = { all: "全部", reading: "在读", new: "未开始", done: "读完" };
const SORT_NAMES: Record<ShelfSort, string> = { recent: "最近打开", title: "书名", author: "作者", added: "刚加入" };

type Menu = { at: MenuAt } & ({ kind: "book" | "groups"; book: ArticleMeta } | { kind: "group"; id: number } | { kind: "sort" });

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
  /** 书名、书单、读完没有改过了，重新读一遍 */
  onChanged: () => void;
  /** 出错提示、粘贴框 */
  children?: ReactNode;
}

export function Shelf({ list, onOpen, onRemove, onPickFiles, onPaste, onChanged, children }: Props) {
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

  const searching = !!query.trim();
  const arranging = !searching && books.length >= ARRANGE_FROM;
  const counts = countBooks(books);
  const [picked, setFilter] = useState<ShelfFilter>(() => readPref<ShelfFilter>(FILTER_KEY, "all", (v) => FILTERS.includes(v as ShelfFilter)));
  const [sort, setSort] = useState<ShelfSort>(() => readPref<ShelfSort>(SORT_KEY, "recent", (v) => SORTS.includes(v as ShelfSort)));
  // 上次选的那类已经一本都没有了，就回到全部
  const filter = arranging && counts[picked] > 0 ? picked : "all";
  const arranged = arranging ? arrange(books, filter, sort) : books;
  // 筛选、搜索时要的是具体哪本书，书单里的也摊开
  const grid: ShelfCell[] = searching || filter !== "all" ? arranged.map((book) => ({ kind: "book", book })) : cells(arranged);
  const groups = cells(list ?? []).flatMap((c) => (c.kind === "group" ? [c] : []));

  const [opened, setOpened] = useState<number | null>(null);
  const [naming, setNaming] = useState<number | null>(null);
  // 刚点开的书单有一截在窗口外面时滚进来；切换筛选、排序让它重新出现时不滚
  const fresh = useRef(false);
  const openGroup = (id: number | null) => {
    fresh.current = id !== null;
    setOpened(id);
  };
  const intoView = useCallback((el: HTMLElement | null) => {
    if (!el || !fresh.current) return;
    fresh.current = false;
    el.scrollIntoView({ block: "nearest", behavior: motionReduced() ? "auto" : "smooth" });
  }, []);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [editing, setEditing] = useState<ArticleMeta | null>(null);

  const change = (work: Promise<unknown>) => void work.then(onChanged, (e) => toast(String(e)));
  /** 新建一个书单，就地展开，等着起名 */
  const newGroup = (ids: number[], name: string) =>
    change(
      putInGroup(ids, null, name).then((id) => {
        openGroup(id);
        setNaming(id);
      }),
    );
  const drop = (book: ArticleMeta, d: Drop) => {
    if (d.kind === "out") return change(takeOutOfGroup(book.id));
    if (d.kind === "group") return change(putInGroup([book.id], d.id));
    const other = books.find((b) => b.id === d.id);
    if (!other) return;
    if (other.groupId === null) newGroup([other.id, book.id], groupName(other, book));
    else if (other.groupId !== book.groupId) change(putInGroup([book.id], other.groupId));
  };
  const { drag, start } = useShelfDrag(drop);

  const openMenu = (e: React.MouseEvent, book: ArticleMeta) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ kind: "book", book, at: menuPoint(e) });
  };

  const menuItems = (m: Menu): MenuItem[] => {
    if (m.kind === "sort")
      return SORTS.map((k) => ({
        key: k,
        label: `${k === sort ? "✓ " : ""}${tr(SORT_NAMES[k])}`,
        run: () => {
          setSort(k);
          writePref(SORT_KEY, k);
        },
      }));
    if (m.kind === "group")
      return [
        {
          key: "name",
          label: tr("改书单名…"),
          run: () => {
            openGroup(m.id);
            setNaming(m.id);
          },
        },
        { key: "split", label: tr("拆开书单"), run: () => change(deleteGroup(m.id)) },
      ];
    const { book } = m;
    if (m.kind === "groups")
      return [
        ...groups.filter((g) => g.id !== book.groupId).map((g) => ({ key: String(g.id), label: g.name, run: () => change(putInGroup([book.id], g.id)) })),
        { key: "new", label: tr("新书单…"), rule: groups.some((g) => g.id !== book.groupId), run: () => newGroup([book.id], book.author ?? tr("新书单")) },
      ];
    const done = progressLabel(book).kind === "done";
    const items: MenuItem[] = [
      { key: "done", label: done ? tr("标为没读完") : tr("标为读完"), run: () => change(setFinished(book.id, !done)) },
      { key: "edit", label: book.chapters > 0 ? tr("改书名和作者…") : tr("改标题和作者…"), run: () => setEditing(book) },
    ];
    if (book.chapters > 0) items.push({ key: "put", label: tr("放进书单 ›"), run: () => setMenu({ kind: "groups", book, at: m.at }) });
    if (book.groupId !== null) items.push({ key: "out", label: tr("从书单里拿出来"), run: () => change(takeOutOfGroup(book.id)) });
    items.push({ key: "delete", label: tr("删除"), danger: true, rule: true, run: () => setConfirming(book.id) });
    return items;
  };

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
    <li key={a.id} className={styles.row} data-confirming={confirming === a.id || undefined} onContextMenu={(e) => openMenu(e, a)}>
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

  const tile = (a: ArticleMeta) => {
    const onto = drag?.drop?.kind === "book" && drag.target === `book:${a.id}`;
    return (
      <li
        key={a.id}
        className={styles.tile}
        data-drop={`book:${a.id}`}
        data-onto={onto || undefined}
        data-lifted={drag?.book.id === a.id || undefined}
        data-confirming={confirming === a.id || undefined}
        onPointerDown={start(a)}
        onContextMenu={(e) => openMenu(e, a)}
      >
        <button type="button" className={styles.tileMain} title={a.title} onClick={() => onOpen(a.id)}>
          <BookCover book={a} />
          <span className={styles.tileTitle}>{a.title}</span>
          {a.author && <span className={styles.tileAuthor}>{a.author}</span>}
          <span className={styles.tileMeta}>{onto ? tr(a.groupId === null ? "松手成书单" : "松手放进书单") : progressText(a)}</span>
        </button>
        {remover(a)}
      </li>
    );
  };

  const groupMeta = (inside: ArticleMeta[]) => {
    const done = countBooks(inside).done;
    return [tr("{n} 本", { n: inside.length }), done > 0 && tr("读完 {n}", { n: done })].filter(Boolean).join(" · ");
  };

  const groupTile = (g: Extract<ShelfCell, { kind: "group" }>) => {
    const open = opened === g.id;
    const onto = drag?.drop?.kind === "group" && drag.drop.id === g.id;
    const toggle = () => {
      setNaming(null);
      openGroup(open ? null : g.id);
    };
    const menuHere = (e: React.MouseEvent) => {
      e.preventDefault();
      setMenu({ kind: "group", id: g.id, at: menuPoint(e) });
    };
    const name = (
      <GroupName
        key={g.name}
        name={g.name}
        editing={naming === g.id}
        onEdit={() => setNaming(g.id)}
        onDone={(text) => {
          setNaming(null);
          if (text !== null && text !== g.name) change(renameGroup(g.id, text));
        }}
      />
    );
    if (view === "list")
      return [
        <li key={`g${g.id}`} className={styles.row} onContextMenu={menuHere}>
          <button type="button" className={styles.rowMain} aria-expanded={open} onClick={toggle}>
            <span className={styles.thumb}>
              <GroupCover books={g.books} />
            </span>
            <span className={styles.rowText}>
              <span className={styles.rowTitle}>{g.name}</span>
            </span>
            <span className={styles.rowMeta}>{groupMeta(g.books)}</span>
          </button>
        </li>,
        open && (
          <li key={`p${g.id}`} className={styles.rowPanel}>
            {naming === g.id && name}
            <ul className={styles.rows}>{g.books.map(row)}</ul>
          </li>
        ),
      ];
    return [
      <li key={`g${g.id}`} className={styles.tile} data-drop={`group:${g.id}`} data-onto={onto || undefined} onContextMenu={menuHere}>
        <button type="button" className={styles.tileMain} aria-expanded={open} title={g.name} onClick={toggle}>
          <GroupCover books={g.books} />
          <span className={styles.tileTitle}>{g.name}</span>
          <span className={styles.tileMeta}>{onto ? tr("松手放进书单") : groupMeta(g.books)}</span>
        </button>
      </li>,
      open && (
        <li key={`p${g.id}`} ref={intoView} className={styles.panel} data-drop={`panel:${g.id}`} data-onto={onto || undefined}>
          <header className={styles.panelHead} onContextMenu={menuHere}>
            {name}
            <span className={styles.tileMeta}>{groupMeta(g.books)}</span>
          </header>
          <ul className={styles.covers}>{g.books.map(tile)}</ul>
        </li>
      ),
    ];
  };

  return (
    <div className={styles.shelf} data-dragging={drag ? "" : undefined}>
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
        <button type="button" className={styles.current} onClick={() => onOpen(current.id)} onContextMenu={(e) => openMenu(e, current)}>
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
          <div className={styles.booksHead}>
            <h2 id="shelf-books" className={styles.group}>
              {tr("书")}
            </h2>
            {arranging && (
              <>
                <div role="group" aria-label={tr("看哪些书")} className={styles.filters}>
                  {FILTERS.filter((f) => counts[f] > 0).map((f) => (
                    <button
                      key={f}
                      type="button"
                      aria-pressed={filter === f}
                      onClick={() => {
                        setFilter(f);
                        writePref(FILTER_KEY, f);
                      }}
                    >
                      {tr(FILTER_NAMES[f])} <small>{counts[f]}</small>
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className={styles.sort}
                  aria-haspopup="menu"
                  aria-label={tr("排序：{by}", { by: tr(SORT_NAMES[sort]) })}
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    setMenu({ kind: "sort", at: { x: r.right - 160, y: r.bottom + 4 } });
                  }}
                >
                  {tr(SORT_NAMES[sort])} ▾
                </button>
              </>
            )}
          </div>
          <ul className={view === "list" ? styles.rows : styles.covers}>{grid.map((c) => (c.kind === "group" ? groupTile(c) : view === "list" ? row(c.book) : tile(c.book)))}</ul>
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

      {menu && <ContextMenu key={menu.kind} at={menu.at} label={menu.kind === "sort" ? tr("怎么排") : tr("书")} items={menuItems(menu)} onClose={() => setMenu(null)} />}
      {editing && (
        <BookDetailsDialog
          book={editing}
          onClose={() => setEditing(null)}
          onSave={(title, author) => {
            change(describeArticle(editing.id, title, author));
            setEditing(null);
          }}
        />
      )}
      {drag &&
        createPortal(
          <div className={styles.ghost} style={{ left: drag.x, top: drag.y, width: drag.width }} aria-hidden="true">
            <BookCover book={drag.book} />
            {drag.drop?.kind === "out" && <span>{tr("松手拿出书单")}</span>}
          </div>,
          document.body,
        )}

      {query.trim() && books.length + articles.length + inText.length === 0 && <p className={styles.none}>{tr("没找到「{q}」。", { q: query.trim() })}</p>}
    </div>
  );
}

/** 书单的封面：里面前四本 */
function GroupCover({ books }: { books: ArticleMeta[] }) {
  return (
    <span className={styles.groupCover}>
      {books.slice(0, 4).map((b) => (
        <BookCover key={b.id} book={b} small />
      ))}
    </span>
  );
}

/** 书单名：双击改；回车或点别处存下，Esc 放弃 */
function GroupName({ name, editing, onEdit, onDone }: { name: string; editing: boolean; onEdit: () => void; onDone: (name: string | null) => void }) {
  const [text, setText] = useState(name);
  if (!editing)
    return (
      <h3 className={styles.panelName} title={tr("双击改名")} onDoubleClick={onEdit}>
        {name}
      </h3>
    );
  return (
    <input
      autoFocus
      className={styles.nameInput}
      value={text}
      maxLength={40}
      aria-label={tr("书单名")}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => onDone(text.trim() || null)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur();
        else if (e.key === "Escape") {
          e.stopPropagation();
          onDone(null);
        }
      }}
    />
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
