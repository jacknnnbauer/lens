// 改书名和作者（书架右键）。

import { useEffect, useRef, useState } from "react";
import { useModalFocus } from "../../components/modalFocus";
import { tr } from "../../i18n";
import type { ArticleMeta } from "../../ipc/articles";
import dialog from "../../weekly/WeeklyDialog.module.css";
import styles from "./BookDetailsDialog.module.css";

export function BookDetailsDialog({ book, onSave, onClose }: { book: ArticleMeta; onSave: (title: string, author: string) => void; onClose: () => void }) {
  const [title, setTitle] = useState(book.title);
  const [author, setAuthor] = useState(book.author ?? "");
  const first = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLFormElement>(null);
  useModalFocus(box, true, first);
  useEffect(() => first.current?.select(), []);
  return (
    <div className={dialog.backdrop} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        ref={box}
        className={`${dialog.dialog} ${styles.form}`}
        role="dialog"
        aria-modal="true"
        aria-label={tr("改书名和作者")}
        onSubmit={(e) => {
          e.preventDefault();
          if (title.trim()) onSave(title, author);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.stopPropagation();
          onClose();
        }}
      >
        <label className={styles.field}>
          <span>{tr("书名")}</span>
          <input ref={first} value={title} spellCheck={false} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className={styles.field}>
          <span>{tr("作者")}</span>
          <input value={author} spellCheck={false} onChange={(e) => setAuthor(e.target.value)} />
        </label>
        <footer className={dialog.foot}>
          <span className={dialog.spacer} />
          <button type="button" className={dialog.ghost} onClick={onClose}>
            {tr("取消")}
          </button>
          <button type="submit" className={dialog.primary} disabled={!title.trim()}>
            {tr("保存")}
          </button>
        </footer>
      </form>
    </div>
  );
}
