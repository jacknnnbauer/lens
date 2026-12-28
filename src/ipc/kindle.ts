import { invoke } from "@tauri-apps/api/core";

export interface KindleBook {
  key: string;
  title: string;
  author: string | null;
  /** 还没导入过的词 */
  words: number;
  /** 还没导入过的标注 */
  marks: number;
}

export interface KindlePreview {
  books: KindleBook[];
  /** 在 Kindle 上标成已掌握的词，不导入 */
  mastered: number;
}

/** 插着的 Kindle 上能读的文件；没插时为空 */
export const findKindle = () => invoke<string[]>("kindle_find");
/** 标注文件里写的是 Kindle 上显示的时间，按这台电脑的时区算 */
const offsetMs = () => -new Date().getTimezoneOffset() * 60_000;
export const previewKindle = (paths: string[]) => invoke<KindlePreview>("kindle_preview", { paths, offsetMs: offsetMs() });
export const importKindle = (paths: string[], books: string[]) =>
  invoke<{ added: number; joined: number; marks: number }>("kindle_import", { paths, books, offsetMs: offsetMs() });
