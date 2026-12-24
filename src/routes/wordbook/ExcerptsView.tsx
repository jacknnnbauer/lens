// 生词本 › 摘录：所有书的划线和批注集中在这里回顾。
// 单击一条跳回书里那一句（闪一下）；双击就地改批注（Ctrl+Enter 或点别处保存，Esc 放弃）。

import { useEffect, useMemo, useRef, useState } from "react";
import { tr } from "../../i18n";
import { ANNOTATION_COLORS, listAllAnnotations, setAnnotationNote, type AnnotationColor, type Excerpt } from "../../ipc/annotations";
import { openBook, setBookPdfState, setBookProgress } from "../../ipc/articles";
import { isoDate } from "../../export-templates/template";
import { useReader } from "../../stores/reader";
import { useRoute } from "../../stores/route";
import { chapterTitle, dailyPicks, filterExcerpts, groupExcerpts } from "./excerpts";
import styles from "./ExcerptsView.module.css";

const COLOR_LABELS: Record<AnnotationColor, string> = { yellow: "黄色", green: "绿色", blue: "蓝色", pink: "粉色" };
/** 单击要等这么久，确认不是双击的第一下 */
const CLICK_MS = 240;

/** 跳回书里：书先换到那一章，排好版后找到这一句闪一下。PDF 书用上次用的视图；只在原版页面上的那种总是开原版页面 */
async function openAt(e: Excerpt) {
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

  if (error) return <p className={styles.empty}>{error}</p>;
  if (!items) return null;
  if (items.length === 0) return <p className={styles.empty}>{tr("还没有划线。在阅读页选中一段文字，就能划线、写批注；所有书的摘录都会汇总到这里。")}</p>;

  const row = (e: Excerpt, withBook = false) => (
    <ExcerptRow key={e.id} e={e} withBook={withBook} editing={editing === e.id} onEdit={() => setEditing(e.id)} onSave={(t) => void saveNote(e, t)} onCancel={() => setEditing(null)} />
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
            return (
              <button key={c} type="button" data-color={c} aria-pressed={color === c} aria-label={tr(COLOR_LABELS[c])} onClick={() => setColor(color === c ? null : c)}>
                <i /> <small>{n}</small>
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
    </div>
  );
}

function ExcerptRow({
  e,
  withBook,
  editing,
  onEdit,
  onSave,
  onCancel,
}: {
  e: Excerpt;
  withBook: boolean;
  editing: boolean;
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
