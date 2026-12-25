// 打开设置并停在某一节、某一项（如 set-ai、set-translate）。设置页按需加载，出来以后自己来取。

import { create } from "zustand";
import { useRoute } from "./route";

export const useSettingsTarget = create<{ id: string }>(() => ({ id: "" }));

export function openSettingsAt(id: string) {
  useSettingsTarget.setState({ id });
  useRoute.getState().go("settings");
}
