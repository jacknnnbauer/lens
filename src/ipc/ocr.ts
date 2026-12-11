// 截图取词窗口和后端之间的命令（见 src-tauri/src/commands/ocr.rs）

import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { UnlistenFn } from "@tauri-apps/api/event";
import type { OcrLine } from "../windows/ocr/layout";

export interface ShotMeta {
  width: number;
  height: number;
}

export function ocrShot(): Promise<ShotMeta | null> {
  return invoke("ocr_shot");
}

/** 截图（BMP 字节） */
export function ocrImage(): Promise<ArrayBuffer> {
  return invoke("ocr_image");
}

export function ocrReady(): Promise<void> {
  return invoke("ocr_ready");
}

/** 识别截图里的一块（物理像素），返回的坐标也是截图里的物理像素 */
export function ocrRecognize(x: number, y: number, w: number, h: number): Promise<OcrLine[]> {
  return invoke("ocr_recognize", { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) });
}

export function ocrLookup(text: string, paragraph: string, sel16: [number, number], x: number, y: number, h: number): Promise<void> {
  return invoke("ocr_lookup", { text, paragraph, sel16, x, y, h });
}

export function ocrClose(): Promise<void> {
  return invoke("ocr_close");
}

export function onOcrShot(cb: (s: ShotMeta) => void): Promise<UnlistenFn> {
  return getCurrentWebviewWindow().listen<ShotMeta>("ocr:shot", (e) => cb(e.payload));
}
