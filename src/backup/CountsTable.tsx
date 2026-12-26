// 两份数据的左右对照：各有多少生词、划线、书、查词记录。

import { tr } from "../i18n";
import type { BackupCounts } from "../ipc/backup";
import styles from "./Backup.module.css";

const ROWS: Array<[keyof BackupCounts, string]> = [
  ["words", "生词本"],
  ["highlights", "划线"],
  ["texts", "书和文章"],
  ["lookups", "查词记录"],
];

export function CountsTable({ left, right }: { left: [string, BackupCounts]; right: [string, BackupCounts] }) {
  return (
    <table className={styles.table}>
      <thead>
        <tr>
          <td />
          <th scope="col">{left[0]}</th>
          <th scope="col">{right[0]}</th>
        </tr>
      </thead>
      <tbody>
        {ROWS.map(([key, name]) => (
          <tr key={key}>
            <th scope="row">{tr(name)}</th>
            <td>{left[1][key].toLocaleString()}</td>
            <td>{right[1][key].toLocaleString()}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
