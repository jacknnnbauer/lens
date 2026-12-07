// settings.json 的前端镜像：改动立即生效，300ms 防抖后写回 Rust。

import { create } from "zustand";
import { getSettings, setSettings, type Appearance, type DeepPartial, type Layout, type Settings } from "../ipc/settings";

const SAVE_DEBOUNCE_MS = 300;

interface SettingsState {
  settings: Settings | null;
  error: string | null;
  load: () => Promise<void>;
  /** 防抖保存 */
  update: (patch: DeepPartial<Settings>) => void;
  /** 立即保存（后端马上要读到新值时用，如切换场景配置组后重新查词） */
  updateNow: (patch: DeepPartial<Settings>) => Promise<void>;
  /** 等界面上的改动都写进后端（马上要让后端按新设置办事时用，如判断 AI 服务能不能用） */
  saved: () => Promise<void>;
  updateAppearance: (patch: Partial<Appearance>) => void;
  updateLayout: (patch: Partial<Layout>) => void;
}

/** 两层浅合并就够用：设置只有「分组 → 字段」两层 */
function merge<T extends object>(base: T, patch: DeepPartial<T>): T {
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch)) {
    const cur = out[k];
    out[k] =
      v && typeof v === "object" && !Array.isArray(v) && cur && typeof cur === "object"
        ? { ...(cur as object), ...(v as object) }
        : v;
  }
  return out as T;
}

let pending: DeepPartial<Settings> = {};
let timer: ReturnType<typeof setTimeout> | undefined;
/** 界面上改设置的次数：load() 据此判断读到的是不是改之前的旧值 */
let writes = 0;
/** 正在进行的那次写回（没有时是已完成的 Promise） */
let inflight: Promise<void> = Promise.resolve();

export const useSettings = create<SettingsState>((set, get) => {
  const flush = async () => {
    clearTimeout(timer);
    const patch = pending;
    pending = {};
    if (Object.keys(patch).length === 0) return;
    // 排在上一次写回后面，saved() 只要等最后一个就行
    const prev = inflight;
    inflight = (async () => {
      await prev;
      try {
        await setSettings(patch);
        set({ error: null });
      } catch (e) {
        set({ error: String(e) });
      }
    })();
    await inflight;
  };

  const apply = (patch: DeepPartial<Settings>) => {
    const current = get().settings;
    if (!current) return false;
    set({ settings: merge(current, patch) });
    pending = merge(pending as Settings, patch);
    writes += 1;
    return true;
  };

  return {
    settings: null,
    error: null,

    load: async () => {
      try {
        // 读的过程中界面上又改了设置：读到的是旧值，先把改动写回去再读，免得覆盖掉刚做的改动
        for (let i = 0; i < 3; i++) {
          const seq = writes;
          const loaded = await getSettings();
          if (seq === writes) {
            set({ settings: merge(loaded, pending), error: null });
            return;
          }
          await flush();
        }
        set({ settings: merge(await getSettings(), pending), error: null });
      } catch (e) {
        set({ error: String(e) });
      }
    },

    update: (patch) => {
      if (!apply(patch)) return;
      clearTimeout(timer);
      timer = setTimeout(() => void flush(), SAVE_DEBOUNCE_MS);
    },

    updateNow: async (patch) => {
      if (apply(patch)) await flush();
    },

    saved: async () => {
      await flush();
      await inflight;
    },

    updateAppearance: (patch) => get().update({ appearance: patch }),
    updateLayout: (patch) => get().update({ layout: patch }),
  };
});
