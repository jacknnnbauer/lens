// 恢复前的确认：备份里有什么，现在有什么。

import { useEffect, useRef, useState } from "react";
import { useModalFocus } from "../components/modalFocus";
import { tr } from "../i18n";
import { backupRestore, type BackupCounts, type BackupManifest } from "../ipc/backup";
import dialog from "../weekly/WeeklyDialog.module.css";
import { when } from "./backup";
import styles from "./Backup.module.css";

export interface Candidate {
  path: string;
  backup: BackupManifest;
  now: BackupCounts;
}

const ROWS: Array<[keyof BackupCounts, string]> = [
  ["words", "生词本"],
  ["highlights", "划线"],
  ["texts", "书和文章"],
  ["lookups", "查词记录"],
];

export function RestoreDialog({ candidate: { path, backup, now }, onClose }: { candidate: Candidate; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 先停在「取消」上，免得随手一按回车就换了
  useModalFocus(box, true, cancel);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || busy) return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [busy, onClose]);

  const restore = async () => {
    setBusy(true);
    setError(null);
    try {
      await backupRestore(path);
    } catch (e) {
      setError(tr("没有恢复，现在的数据没动：{error}", { error: String(e) }));
      setBusy(false);
    }
  };

  return (
    <div className={dialog.backdrop} onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div ref={box} className={`${dialog.dialog} ${styles.dialog}`} role="dialog" aria-modal="true" aria-labelledby="restore-title">
        <h2 id="restore-title" className={styles.title}>
          {tr("用这份备份换掉现在的数据？")}
        </h2>
        <table className={styles.table}>
          <thead>
            <tr>
              <td />
              <th scope="col">{tr("备份（{when}）", { when: when(backup.createdAt) })}</th>
              <th scope="col">{tr("现在")}</th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map(([key, name]) => (
              <tr key={key}>
                <th scope="row">{tr(name)}</th>
                <td>{backup.counts[key].toLocaleString()}</td>
                <td>{now[key].toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className={styles.note}>{tr("现在的数据会先自动存一份，恢复错了可以再换回来。这台电脑上原有的书不会删。")}</p>
        {!backup.books && <p className={styles.note}>{tr("这份备份不含书的原文件：这台电脑上没有的书，要重新导入一次才能打开，划线和进度都在。")}</p>}
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
        <footer className={dialog.foot}>
          <span className={dialog.spacer} />
          <button ref={cancel} type="button" className={dialog.ghost} disabled={busy} onClick={onClose}>
            {tr("取消")}
          </button>
          <button type="button" className={dialog.primary} disabled={busy} onClick={() => void restore()}>
            {busy ? tr("正在恢复…") : tr("恢复并重新打开")}
          </button>
        </footer>
      </div>
    </div>
  );
}
