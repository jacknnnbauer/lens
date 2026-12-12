// 查词卡片的快捷键：取词小窗和阅读页的词旁卡片用同一套（收藏、复制、钉住可在设置里改键）。

import { pressed } from "../../keys";

export type CardKey = "close" | "nextDict" | "prevDict" | "pin" | "save" | "copy" | "moreBefore" | "moreAfter" | null;

export function cardKey(e: KeyboardEvent | React.KeyboardEvent): CardKey {
  if ("nativeEvent" in e ? e.nativeEvent.isComposing : e.isComposing) return null;
  if (e.key === "Escape") return "close";
  if (e.key === "Tab") return e.shiftKey ? "prevDict" : "nextDict";
  if (pressed(e, "popupPin")) return "pin";
  if (pressed(e, "save")) return "save";
  if (pressed(e, "copyCurrent")) return "copy";
  if (e.altKey && e.key === "ArrowLeft") return "moreBefore";
  if (e.altKey && e.key === "ArrowRight") return "moreAfter";
  return null;
}
