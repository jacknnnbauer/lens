import { tr } from "../i18n";
import { toast } from "../stores/toast";
import { isLensUrl } from "./lensUrl";

/** 网络上的发音没放出来 */
export function soundFailed(): void {
  toast(tr("发音没有加载出来，需要联网"));
}

export function playSound(url: string): void {
  new Audio(url).play().catch((e) => {
    console.warn(tr("发音播放失败"), url, e);
    if (/^https?:/i.test(url) && !isLensUrl(url)) soundFailed();
  });
}
