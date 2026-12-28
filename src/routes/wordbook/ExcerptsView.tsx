// 生词本 › 摘录：所有书的划线和批注集中在这里回顾。
// 单击一条跳回书里那一句（闪一下）；双击就地改批注（Ctrl+Enter 或点别处保存，Esc 放弃）；右键可以做成图片。
// 双击一个颜色给它起名字。

import { useEffect, useMemo, useRef, useState } from "react";
import { colorName, renameColor, useColorNames, type ColorNames } from "../../annotations/colorNames";
import { ContextMenu, menuPoint, type MenuAt } from "../../components/ContextMenu";
import { tr } from "../../i18n";
import { ANNOTATION_COLORS, deleteAnnotation, listAllAnnotations, setAnnotationNote, type AnnotationColor, type Excerpt } from "../../ipc/annotations";
import { openBook, setBookPdfState, setBookProgress } from "../../ipc/articles";
import { isoDate } from "../../export-templates/template";
import { useQuoteCard } from "../../quoteCard/QuoteCardDialog";
import { useReader } from "../../stores/reader";
import { useRoute } from "../../stores/route";
import { useSettings } from "../../stores/settings";
import { toast } from "../../stores/toast";
import { chapterTitle, dailyPicks, filterExcerpts, groupExcerpts } from "./excerpts";
import styles from "./ExcerptsView.module.css";

/** 单击要等这么久，确认不是双击的第一下 */
const CLICK_MS = 240;

/** 跳回书里：书先换到那一章，排好版后找到这一句闪一下。PDF 书用上次用的视图；只在原版页面上的那种总是开原版页面 */
async function openAt(e: Excerpt) {
  // 从 Kindle 导入的，那本书还不在书架上
  if (e.id < 0) return toast(tr("书架上没有这本书，或者里面找不到这一句。导入这本书后会自动对上。"));
  const info = await openBook(e.articleId).catch(() => null);
  if (info) {
    await setBookProgress(e.articleId, e.chapter, 0);
    if (info.pdfPages && e.page !== null) await setBookPdfState(e.articleId, "pages", e.page);
  }
  const reader = useReader.getState();
  reader.setFlash({ articleId: e.articleId, text: e.quote, chapter: e.chapter, page: e.page, prefix: e.prefix, suffix: e.suffix });
  reader.open(e.articleId);
  useRoute.getState().go("reader");
}

export function ExcerptsView({ active, search, onItems }: { active: boolean; search: string; onItems: (shown: Excerpt[]) => void }) {
  const [items, setItems] = useState<Excerpt[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [color, setColor] = useState<AnnotationColor | null>(null);
  const [notesOnly, setNotesOnly] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const [naming, setNaming] = useState<AnnotationColor | null>(null);
  const [menu, setMenu] = useState<{ e: Excerpt; at: MenuAt } | null>(null);
  const names = useColorNames();
  const pick = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(pick.current), []);

  useEffect(() => {
    if (!active) return;
    let alive = true;
    listAllAnnotations().then(
      (list) => alive && (setItems(list), setError(null)),
      (e) => alive && setError(String(e)),
    );
    return () => {
      alive = false;
    };
  }, [active]);

  const shown = useMemo(() => filterExcerpts(items ?? [], { color, notesOnly, search }), [items, color, notesOnly, search]);
  useEffect(() => onItems(shown), [shown, onItems]);
  const filtering = !!color || notesOnly || !!search.trim();
  const picks = useMemo(() => (items && items.length > 5 ? dailyPicks(items, isoDate(new Date())) : []), [items]);
  const books = useMemo(() => groupExcerpts(shown), [shown]);

  const saveNote = async (e: Excerpt, text: string) => {
    setEditing(null);
    const note = text.trim() || null;
    if (note === (e.note?.trim() || null)) return;
    try {
      const row = await setAnnotationNote(e.id, note);
      setItems((list) => list?.map((x) => (x.id === e.id ? { ...x, note: row.note, updatedAt: row.updatedAt } : x)) ?? null);
    } catch (err) {
      setError(String(err));
    }
  };

  const remove = async (id: number) => {
    try {
      await deleteAnnotation(id);
      setItems((list) => list?.filter((x) => x.id !== id) ?? null);
    } catch (err) {
      setError(String(err));
    }
  };

  if (error) return <p className={styles.empty}>{error}</p>;
  if (!items) return null;
  if (items.length === 0) return <p className={styles.empty}>{tr("还没有划线。在阅读页选中一段文字，就能划线、写批注；所有书的摘录都会汇总到这里。")}</p>;

  const row = (e: Excerpt, withBook = false) => (
    <ExcerptRow key={e.id} e={e} withBook={withBook} editing={editing === e.id} onMenu={(at) => setMenu({ e, at })} onEdit={() => setEditing(e.id)} onSave={(t) => void saveNote(e, t)} onCancel={() => setEditing(null)} />
  );

  return (
    <div className={styles.view}>
      {!filtering && picks.length > 0 && (
        <section className={styles.today} aria-label={tr("今日回顾")}>
          <h2>{tr("今日回顾")}</h2>
          <ul>{picks.map((e) => row(e, true))}</ul>
        </section>
      )}

      <div className={styles.filters}>
        <div role="group" aria-label={tr("颜色")} className={styles.colors}>
          <button type="button" aria-pressed={color === null} onClick={() => setColor(null)}>
            {tr("全部")} <small>{items.length}</small>
          </button>
          {ANNOTATION_COLORS.map((c) => {
            const n = items.filter((x) => x.color === c).length;
            if (n === 0) return null;
            return naming === c ? (
              <span key={c} data-color={c} className={styles.naming}>
                <i />
                <ColorNameInput color={c} names={names} onDone={() => setNaming(null)} />
              </span>
            ) : (
              <button
                key={c}
                type="button"
                data-color={c}
                aria-pressed={color === c}
                aria-label={colorName(c, names)}
                title={tr("双击给这个颜色起名字")}
                // 筛选会让「今日回顾」收起、整行往上跳，双击的第二下就落空了，所以确认不是双击再筛
                onClick={() => {
                  clearTimeout(pick.current);
                  pick.current = setTimeout(() => setColor(color === c ? null : c), CLICK_MS);
                }}
                onDoubleClick={() => {
                  clearTimeout(pick.current);
                  setNaming(c);
                }}
                onKeyDown={(k) => k.key === "F2" && setNaming(c)}
              >
                <i /> {names?.[c]} <small>{n}</small>
              </button>
            );
          })}
        </div>
        <label className={styles.check}>
          <input type="checkbox" checked={notesOnly} onChange={(e) => setNotesOnly(e.target.checked)} />
          {tr("只看写了批注的")}
        </label>
        <span className={styles.count}>{tr("{n} 条", { n: shown.length })}</span>
      </div>

      {shown.length === 0 && <p className={styles.empty}>{tr("没有符合条件的摘录")}</p>}
      {books.map((b) => (
        <section key={b.articleId} className={styles.book}>
          <h2>
            {b.title}
            {b.author && <span>{b.author}</span>}
          </h2>
          {b.chapters.map((c) => (
            <div key={c.chapter}>
              {c.title.trim() && <h3>{c.title}</h3>}
              <ul>{c.items.map((e) => row(e))}</ul>
            </div>
          ))}
        </section>
      ))}
      {menu && (
        <ContextMenu
          at={menu.at}
          label={tr("摘录")}
          onClose={() => setMenu(null)}
          items={[
            {
              key: "image",
              label: tr("做成图片"),
              run: () => useQuoteCard.getState().show({ quote: menu.e.quote, note: menu.e.note, title: menu.e.title, chapter: chapterTitle(menu.e) }),
            },
            { key: "note", label: tr("改批注"), run: () => setEditing(menu.e.id) },
            // 在书里的到书里删；还没对上书的只能在这里删
            ...(menu.e.id < 0 ? [{ key: "delete", label: tr("删除"), run: () => void remove(menu.e.id) }] : []),
          ]}
        />
      )}
    </div>
  );
}

/** 给颜色起名：回车或点别处存下，Esc 放弃，清空就恢复成颜色本名 */
function ColorNameInput({ color, names, onDone }: { color: AnnotationColor; names: ColorNames | undefined; onDone: () => void }) {
  const [text, setText] = useState(names?.[color] ?? "");
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    if (save) useSettings.getState().updateAppearance({ markNames: renameColor(names, color, text) });
    onDone();
  };
  return (
    <input
      autoFocus
      size={10}
      maxLength={16}
      value={text}
      placeholder={colorName(color, undefined)}
      aria-label={tr("这个颜色的名字")}
      onFocus={(k) => k.target.select()}
      onChange={(k) => setText(k.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(k) => {
        k.stopPropagation();
        if (k.key === "Enter" && !k.nativeEvent.isComposing) finish(true);
        else if (k.key === "Escape") finish(false);
      }}
    />
  );
}

function ExcerptRow({
  e,
  withBook,
  editing,
  onMenu,
  onEdit,
  onSave,
  onCancel,
}: {
  e: Excerpt;
  withBook: boolean;
  editing: boolean;
  onMenu: (at: MenuAt) => void;
  onEdit: () => void;
  onSave: (text: string) => void;
  onCancel: () => void;
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const where = [e.title, chapterTitle(e)].filter(Boolean).join(" · ");
  return (
    <li className={styles.item} data-color={e.color}>
      <div
        role="button"
        tabIndex={0}
        className={styles.body}
        title={tr("单击回到原文，双击改批注")}
        onClick={() => {
          if (editing) return;
          clearTimeout(timer.current);
          timer.current = setTimeout(() => void openAt(e), CLICK_MS);
        }}
        onDoubleClick={() => {
          clearTimeout(timer.current);
          onEdit();
        }}
        onContextMenu={(k) => {
          if (editing) return;
          k.preventDefault();
          onMenu(menuPoint(k));
        }}
        onKeyDown={(k) => {
          if (editing) return;
          if (k.key === "Enter") void openAt(e);
          else if (k.key === "F2") onEdit();
        }}
      >
        <p className={styles.quote}>{e.quote}</p>
        {editing ? (
          <NoteEditor initial={e.note ?? ""} onSave={onSave} onCancel={onCancel} />
        ) : (
          e.note?.trim() && <p className={styles.note}>{e.note}</p>
        )}
        {withBook && <p className={styles.where}>{where}</p>}
      </div>
    </li>
  );
}

function NoteEditor({ initial, onSave, onCancel }: { initial: string; onSave: (t: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(initial);
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    if (save) onSave(text);
    else onCancel();
  };
  return (
    <textarea
      className={styles.editor}
      autoFocus
      rows={Math.min(8, Math.max(2, text.split("\n").length + 1))}
      value={text}
      placeholder={tr("写点批注…（Ctrl+Enter 保存，Esc 放弃）")}
      aria-label={tr("批注")}
      onClick={(k) => k.stopPropagation()}
      onDoubleClick={(k) => k.stopPropagation()}
      onChange={(k) => setText(k.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(k) => {
        k.stopPropagation();
        if (k.key === "Escape") finish(false);
        else if (k.key === "Enter" && (k.ctrlKey || k.metaKey)) finish(true);
      }}
    />
  );
}
