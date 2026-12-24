// 词典库命令与导入进度事件。

import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { DictInfo, IndexProgress, ProfileInfo } from "./types";

export function listDicts(): Promise<DictInfo[]> {
  return invoke<DictInfo[]>("list_dicts");
}

/** 选中的文件和文件夹里找到几部词典（found）、其中几部要导入（queued，已导入过的不算） */
export interface ImportPlan {
  found: number;
  queued: number;
}

/** 后台依次导入，找齐词典文件就返回；进度见 onIndexProgress。 */
export function importDicts(paths: string[]): Promise<ImportPlan> {
  return invoke("import_dicts", { paths });
}

/** 词典文件挪了位置：指向新文件，沿用原来的索引（词条数不同会拒绝） */
export function relinkDict(id: string, path: string): Promise<void> {
  return invoke("relink_dict", { id, path });
}

/** 在文件夹里按文件名找回所有找不到文件的词典，返回对上了几部 */
export function relinkFolder(dir: string): Promise<number> {
  return invoke("relink_folder", { dir });
}

/** 新建场景配置组（排在最后，一部词典都不勾） */
export function createProfile(name: string): Promise<ProfileInfo> {
  return invoke<ProfileInfo>("create_profile", { name });
}

export function renameProfile(id: string, name: string): Promise<void> {
  return invoke("rename_profile", { id, name });
}

/** 调整配置组先后（左侧栏顺序、Ctrl+1…9） */
export function reorderProfiles(ids: string[]): Promise<void> {
  return invoke("reorder_profiles", { ids });
}

/** 删除配置组，词典不动；删的是当前组时后端切到第一个组 */
export function deleteProfile(id: string): Promise<void> {
  return invoke("delete_profile", { id });
}

/** 后台重建这部词典的索引（文件换过），立即返回；进度见 onIndexProgress */
export function reindexDict(id: string): Promise<void> {
  return invoke("reindex_dict", { id });
}

/** 把内置词典加回词典库 */
export function builtinDictAdd(): Promise<boolean> {
  return invoke("builtin_dict_add");
}

export function removeDict(id: string): Promise<boolean> {
  return invoke<boolean>("remove_dict", { id });
}

/** 调整词典顺序（所有场景配置组都按这个顺序） */
export function reorderDicts(ids: string[]): Promise<void> {
  return invoke("reorder_dicts", { ids });
}

/** 在某个场景配置组里启用 / 停用一部词典 */
/** 改词典的显示名称（词典库里双击名称） */
export function renameDict(id: string, name: string): Promise<void> {
  return invoke("rename_dict", { id, name });
}

export function setProfileDict(profile: string, dict: string, enabled: boolean): Promise<boolean> {
  return invoke<boolean>("set_profile_dict", { profile, dict, enabled });
}

export function listProfiles(): Promise<ProfileInfo[]> {
  return invoke<ProfileInfo[]>("list_profiles");
}

export function onIndexProgress(cb: (e: IndexProgress) => void): Promise<UnlistenFn> {
  return listen<IndexProgress>("dict:index-progress", (e) => cb(e.payload));
}
