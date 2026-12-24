// Canvas 画好的卡片（周报、句子卡片）存成 PNG、复制到剪贴板。

import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { tr } from "../i18n";
import { weeklySavePng } from "../ipc/weekly";
import { toast } from "../stores/toast";

export async function saveCanvas(el: HTMLCanvasElement, fileName: string, done: string): Promise<void> {
  const path = await saveDialog({ defaultPath: fileName, filters: [{ name: "PNG", extensions: ["png"] }] });
  if (!path) return;
  try {
    await weeklySavePng(path, el.toDataURL("image/png"));
    toast(done);
  } catch (e) {
    toast(String(e));
  }
}

export async function copyCanvas(el: HTMLCanvasElement): Promise<void> {
  try {
    const blob = await new Promise<Blob>((res, rej) => el.toBlob((b) => (b ? res(b) : rej(new Error("toBlob"))), "image/png"));
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    toast(tr("已复制，可以直接粘贴到微信"));
  } catch (e) {
    toast(String(e));
  }
}
