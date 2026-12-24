// 标注颜色的名字：没起名时就叫颜色本身，在摘录页双击一个颜色可以起名。

import { tr } from "../i18n";
import type { AnnotationColor } from "../ipc/annotations";
import { useSettings } from "../stores/settings";

export type ColorNames = Partial<Record<AnnotationColor, string>>;

const PLAIN: Record<AnnotationColor, string> = { yellow: "黄色", green: "绿色", blue: "蓝色", pink: "粉色" };
const MAX = 16;

export const colorName = (c: AnnotationColor, names: ColorNames | undefined) => names?.[c] || tr(PLAIN[c]);

export function renameColor(names: ColorNames | undefined, c: AnnotationColor, name: string): ColorNames {
  // 清空存成空串：设置是合并着存的，少一项不等于删掉
  return { ...names, [c]: [...name.replace(/\s+/g, " ").trim()].slice(0, MAX).join("").trim() };
}

export const useColorNames = () => useSettings((s) => s.settings?.appearance.markNames);
export const currentColorNames = () => useSettings.getState().settings?.appearance.markNames;
