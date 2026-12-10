// 有的程序不对外提供文字（Calibre 阅读器这类 Qt 网页控件），取词只能退回剪贴板。
// 用户在那里复制了一整句再连按 Ctrl+C：小窗把这句当语境铺开，点哪个词查哪个，并用这句判断词义、存进生词本。

import { isSentenceInput } from "../../components/sentence";
import type { CaptureEvent } from "../../ipc/capture";

/** 这次取词是不是「剪贴板里的一整句」：是就返回这句，否则 null（单词、词组照常查） */
export function clipSentence(e: CaptureEvent | null): string | null {
  if (!e || e.source.method !== "clipboard" || e.sentence) return null;
  const t = e.text.trim();
  return isSentenceInput(t) ? t : null;
}
