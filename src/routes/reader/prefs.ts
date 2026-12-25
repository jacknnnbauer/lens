// 阅读页自己记的小选择（存在本机，不进设置）。

export function readPref<T>(key: string, fallback: T, valid: (v: unknown) => boolean): T {
  try {
    const raw = localStorage.getItem(key);
    const v = raw == null ? null : JSON.parse(raw);
    return valid(v) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}

export function writePref(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    // 记不住只是下次回到默认值
  }
}

/** 标出生词、点词自动收藏（Aa 面板和设置 › 阅读共用），默认都开 */
export const MARKS_PREF = "lens.reader.marks";
export const AUTO_SAVE_PREF = "lens.reader.autoSave";

export function readFlag(key: string): boolean {
  return readPref(key, true, (v) => typeof v === "boolean");
}
