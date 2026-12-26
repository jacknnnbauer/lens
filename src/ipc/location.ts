// 换数据文件夹（设置 › 数据）。

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { BackupCounts, Prefs } from "./backup";

export type LocationPlan =
  | { kind: "move"; dir: string; bytes: number; free: number | null; synced: boolean; /** 那里有一份没用过的空数据，会被换掉 */ replaces: boolean }
  | { kind: "use"; dir: string; there: BackupCounts; now: BackupCounts; synced: boolean };

export interface Moved {
  dir: string;
  /** 直接用了那里已有的数据 */
  used: boolean;
  /** 没换成的原因；这时原来的数据没动 */
  error: string | null;
  prefs: Prefs | null;
}

/** 选的文件夹接下来会怎样；null = 默认位置。不能用时抛错 */
export const locationPlan = (dir: string | null) => invoke<LocationPlan>("location_plan", { dir });
/** 成功时 Lens 会自己重新打开；正常返回说明是取消了 */
export const locationChange = (dir: string | null, prefs: Prefs) => invoke<void>("location_change", { dir, prefs });
export const locationCancel = () => invoke<void>("location_cancel");
/** 上次换位置的结果，只能取一次 */
export const locationResult = () => invoke<Moved | null>("location_result");
export const onDataMove = (cb: (p: { done: number; total: number }) => void) => listen<{ done: number; total: number }>("data-move", (e) => cb(e.payload));
