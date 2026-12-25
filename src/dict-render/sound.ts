import { tr } from "../i18n";
import { toast } from "../stores/toast";
import { isLensUrl } from "./lensUrl";

/** 网络上的发音没放出来 */
export function soundFailed(): void {
  toast(tr("发音没有加载出来，需要联网"));
}

const listeners = new Set<(seconds: number) => void>();

/** 词典里的发音开始出声时（带录音长度，秒）；返回退订 */
export function onSounded(cb: (seconds: number) => void): () => void {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}

export function sounded(seconds: number): void {
  for (const cb of listeners) cb(seconds);
}

/** 放出来了返回 true */
export function playSound(url: string): Promise<boolean> {
  const audio = new Audio(url);
  audio.addEventListener("playing", () => sounded(audio.duration), { once: true });
  return audio.play().then(
    () => true,
    (e) => {
      console.warn(tr("发音播放失败"), url, e);
      if (/^https?:/i.test(url) && !isLensUrl(url)) soundFailed();
      return false;
    },
  );
}
