// 备份用到的小工具：界面偏好的收集与放回、时间和大小的写法、恢复后的提示。

import { getLang, tr } from "../i18n";
import type { Prefs } from "../ipc/backup";

const PREFIX = "lens.";
/** 书加起来超过这么大，存之前问一句要不要带上 */
export const ASK_ABOUT_BOOKS = 200 * 1024 * 1024;

/** 存在界面这边的偏好（阅读页的开关、书库的排序……） */
export function collectPrefs(store: Storage = localStorage): Prefs {
  const out: Prefs = {};
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (k?.startsWith(PREFIX)) out[k] = store.getItem(k) ?? "";
  }
  return out;
}

export function applyPrefs(prefs: Prefs, store: Storage = localStorage) {
  for (const [k, v] of Object.entries(prefs)) if (k.startsWith(PREFIX) && typeof v === "string") store.setItem(k, v);
}

const two = (n: number) => String(n).padStart(2, "0");

/** 今天 09:12 / 12 月 24 日 09:12 / 2025 年 12 月 24 日 09:12 */
export function when(ms: number, now = new Date()): string {
  const d = new Date(ms);
  const time = `${two(d.getHours())}:${two(d.getMinutes())}`;
  if (d.toDateString() === now.toDateString()) return tr("今天 {time}", { time });
  const year = d.getFullYear() === now.getFullYear() ? undefined : ("numeric" as const);
  if (getLang() === "en") return `${d.toLocaleDateString("en", { month: "short", day: "numeric", year })} ${time}`;
  return `${year ? `${d.getFullYear()} 年 ` : ""}${d.getMonth() + 1} 月 ${d.getDate()} 日 ${time}`;
}

export function megabytes(bytes: number): string {
  const mb = bytes / 1024 / 1024;
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.max(1, Math.round(mb))} MB`;
}

/** 默认文件名：Lens备份-2026-12-24.zip */
export function backupName(now = new Date()): string {
  return `${tr("Lens备份")}-${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}.zip`;
}
