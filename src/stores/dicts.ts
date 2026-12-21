// 词典库：列表、导入进度、删除。

import { create } from "zustand";
import { createProfile, deleteProfile, importDicts, listDicts, listProfiles, onIndexProgress, removeDict, renameDict, renameProfile, reorderDicts, reorderProfiles, setProfileDict, relinkDict, reindexDict } from "../ipc/dicts";
import { useSettings } from "./settings";
import { useLookup } from "./lookup";
import { toast } from "./toast";
import { tr } from "../i18n";
import type { DictInfo, IndexProgress, ProfileInfo } from "../ipc/types";

interface DictsState {
  dicts: DictInfo[];
  profiles: ProfileInfo[];
  loaded: boolean;
  /** 本次会话里的导入记录，按文件路径 */
  imports: Record<string, IndexProgress>;
  error: string | null;
  refresh: () => Promise<void>;
  importPaths: (paths: string[]) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /** 改显示名称；当前查询结果里的卡片标题一并换掉 */
  rename: (id: string, name: string) => Promise<void>;
  /** 词典文件挪了位置：重新指定文件 */
  relink: (id: string, path: string) => Promise<void>;
  /** 重建索引（自动重建失败时手动再试） */
  reindex: (id: string) => Promise<void>;
  /** 新建场景配置组，返回新组的 id（失败时 null，错误写进 error） */
  createProfile: (name: string) => Promise<string | null>;
  renameProfile: (id: string, name: string) => Promise<void>;
  setProfileOrder: (ids: string[]) => Promise<void>;
  /** 删除配置组：删的是当前组时后端已切到第一个组，这里重读设置并重查 */
  deleteProfile: (id: string) => Promise<void>;
  /** 上移（-1）/ 下移（+1） */
  move: (id: string, dir: -1 | 1) => Promise<void>;
  /** 按新顺序排列（拖动把手）；当前查询随即按新顺序重查 */
  setOrder: (ids: string[]) => Promise<void>;
  /** 只写回顺序，不重新查词（卡片墙拖动换位：结果已经在界面上换好了） */
  setOrderQuiet: (ids: string[]) => Promise<void>;
  /** 在场景配置组里启用 / 停用词典；改的是当前配置组时，当前查询随即重查 */
  setInProfile: (profile: string, dict: string, enabled: boolean, active: boolean) => Promise<void>;
}

const BUILDING_POLL_MS = 2000;
let pollTimer: ReturnType<typeof setTimeout> | undefined;

export const useDicts = create<DictsState>((set, get) => ({
  dicts: [],
  profiles: [],
  loaded: false,
  imports: {},
  error: null,

  refresh: async () => {
    try {
      const [dicts, profiles] = await Promise.all([listDicts(), listProfiles()]);
      set({ dicts, profiles, loaded: true, error: null });
      // 有词典在后台重建索引（启动时发现文件换过）：窗口可能错过了完成事件，隔一会儿再看
      if (dicts.some((d) => d.indexState === "building") && !pollTimer) {
        pollTimer = setTimeout(() => {
          pollTimer = undefined;
          void get().refresh();
        }, BUILDING_POLL_MS);
      }
    } catch (e) {
      set({ error: String(e), loaded: true });
    }
  },

  importPaths: async (paths) => {
    if (paths.length === 0) return;
    try {
      const { found, queued } = await importDicts(paths);
      // 选了文件夹却什么都没发生时说一声
      if (found === 0) toast(tr("没有找到词典。支持 MDict（.mdx）和 StarDict（.ifo）。"));
      else if (queued === 0) toast(tr("找到的 {n} 部词典都已经导入过了", { n: found }));
    } catch (e) {
      set({ error: String(e) });
    }
  },

  move: async (id, dir) => {
    const ids = get().dicts.map((d) => d.id);
    const i = ids.indexOf(id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    await get().setOrder(ids);
  },

  setOrder: async (ids) => {
    // 先在界面上换位，再写库
    const byId = new Map(get().dicts.map((d) => [d.id, d]));
    set({ dicts: ids.flatMap((x) => byId.get(x) ?? []) });
    try {
      await reorderDicts(ids);
      await get().refresh();
      await useLookup.getState().rerun();
    } catch (e) {
      set({ error: String(e) });
      await get().refresh();
    }
  },

  setOrderQuiet: async (ids) => {
    const byId = new Map(get().dicts.map((d) => [d.id, d]));
    set({ dicts: ids.flatMap((x) => byId.get(x) ?? []) });
    try {
      await reorderDicts(ids);
    } catch (e) {
      set({ error: String(e) });
      await get().refresh();
    }
  },

  setInProfile: async (profile, dict, enabled, active) => {
    // 先在界面上勾好，再写库
    set((s) => ({
      dicts: s.dicts.map((d) =>
        d.id === dict ? { ...d, profiles: enabled ? [...d.profiles.filter((p) => p !== profile), profile] : d.profiles.filter((p) => p !== profile) } : d,
      ),
    }));
    try {
      await setProfileDict(profile, dict, enabled);
      await get().refresh();
      if (active) await useLookup.getState().rerun();
    } catch (e) {
      set({ error: String(e) });
      await get().refresh();
    }
  },

  rename: async (id, name) => {
    const n = name.trim();
    if (!n) return;
    set((s) => ({ dicts: s.dicts.map((d) => (d.id === id ? { ...d, name: n } : d)) }));
    try {
      await renameDict(id, n);
      useLookup.setState((s) => ({ cards: s.cards.map((c) => (c.id === id ? { ...c, name: n } : c)) }));
      await get().refresh();
    } catch (e) {
      set({ error: String(e) });
      await get().refresh();
    }
  },

  remove: async (id) => {
    try {
      await removeDict(id);
      await get().refresh();
    } catch (e) {
      set({ error: String(e) });
    }
  },

  createProfile: async (name) => {
    try {
      set({ error: null });
      const p = await createProfile(name);
      await get().refresh();
      return p.id;
    } catch (e) {
      set({ error: String(e) });
      return null;
    }
  },

  renameProfile: async (id, name) => {
    const n = name.trim();
    if (!n) return;
    set((s) => ({ profiles: s.profiles.map((p) => (p.id === id ? { ...p, name: n } : p)), error: null }));
    try {
      await renameProfile(id, n);
    } catch (e) {
      set({ error: String(e) });
    }
    await get().refresh();
  },

  setProfileOrder: async (ids) => {
    const byId = new Map(get().profiles.map((p) => [p.id, p]));
    set({ profiles: ids.flatMap((x) => byId.get(x) ?? []) });
    try {
      await reorderProfiles(ids);
    } catch (e) {
      set({ error: String(e) });
    }
    await get().refresh();
  },

  deleteProfile: async (id) => {
    const wasActive = useSettings.getState().settings?.activeProfile === id;
    try {
      set({ error: null });
      await deleteProfile(id);
      await useSettings.getState().load();
      await get().refresh();
      if (wasActive) await useLookup.getState().rerun();
    } catch (e) {
      set({ error: String(e) });
    }
  },

  reindex: async (id) => {
    try {
      set({ error: null });
      await reindexDict(id);
      await get().refresh();
    } catch (e) {
      set({ error: String(e) });
    }
  },

  relink: async (id, path) => {
    try {
      set({ error: null });
      await relinkDict(id, path);
      await get().refresh();
      await useLookup.getState().rerun();
    } catch (e) {
      set({ error: String(e) });
    }
  },
}));

export async function subscribeDictEvents(): Promise<() => void> {
  return onIndexProgress((p) => {
    useDicts.setState((s) => ({ imports: { ...s.imports, [p.path]: p } }));
    if (p.phase !== "start") void useDicts.getState().refresh();
    // 重建好的词典马上能查：当前结果按新索引重查一遍
    if (p.reindex && p.phase === "done") void useLookup.getState().rerun();
  });
}

export function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}
