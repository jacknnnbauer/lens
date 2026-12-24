// 备份与恢复（设置 › 数据）。

import { invoke } from "@tauri-apps/api/core";

export interface BackupCounts {
  words: number;
  highlights: number;
  texts: number;
  lookups: number;
}

export interface BackupManifest {
  version: string;
  createdAt: number;
  /** 带不带电子书 */
  books: boolean;
  counts: BackupCounts;
}

export interface BackupInfo {
  /** 自动备份放在哪 */
  dir: string;
  /** 0 = 还没有过 */
  lastAt: number;
  lastAuto: boolean;
  /** 上次自动备份没做成的原因 */
  error: string | null;
  booksBytes: number;
}

export type Prefs = Record<string, string>;

export interface Restored {
  createdAt: number;
  /** 没换成的原因；这时原来的数据没动 */
  error: string | null;
  prefs: Prefs | null;
}

export const backupInfo = () => invoke<BackupInfo>("backup_info");
export const backupCreate = (path: string, books: boolean, prefs: Prefs) => invoke<BackupManifest>("backup_create", { path, books, prefs });
/** 今天还没存过就马上存一份 */
export const backupAutoNow = () => invoke<void>("backup_auto_now");
export const backupInspect = (path: string) => invoke<{ backup: BackupManifest; now: BackupCounts }>("backup_inspect", { path });
/** 成功时 Lens 会自己重新打开，所以只有失败才返回（抛错） */
export const backupRestore = (path: string) => invoke<void>("backup_restore", { path });
/** 上次恢复的结果，只能取一次 */
export const restoredTake = () => invoke<Restored | null>("restored_take");
