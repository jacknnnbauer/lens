// 查词自动收藏：只收「还不认识」的词，和正文标生词用同一个门槛。

import type { ScanResult } from "../../ipc/scan";

/** scan：只拿这个词去扫描的结果。词汇量以内的、标过认识的不收；短语、连字符词、词频表里没有的照收 */
export function worthSaving(word: string, scan: ScanResult): boolean {
  if (/\s/.test(word.trim()) || scan.total !== 1) return true;
  const status = scan.words[0]?.status;
  return status === "new" || status === "saved";
}
