// 软件内更新：发现新版本 → 点「更新并重启」→ 下载（带进度）→ 安装程序接手，装完自动重新打开。
// 主窗口右下角的更新条和 设置 › 关于 共用这一份状态。

import { create } from "zustand";
import { installUpdate, type UpdateInfo } from "../ipc/settings";

export type UpdatePhase =
  | { kind: "idle" }
  | { kind: "available"; info: UpdateInfo }
  | { kind: "downloading"; version: string; percent: number | null }
  | { kind: "installing"; version: string }
  | { kind: "error"; message: string; info: UpdateInfo };

interface UpdaterState {
  phase: UpdatePhase;
  /** 用户关掉了更新条（这次打开期间不再提示） */
  dismissed: boolean;
  /** 检查到新版本：能在软件里安装的才提示 */
  offer: (info: UpdateInfo) => void;
  install: (info: UpdateInfo) => Promise<void>;
  dismiss: () => void;
}

const busy = (p: UpdatePhase) => p.kind === "downloading" || p.kind === "installing";

export const useUpdater = create<UpdaterState>((set, get) => ({
  phase: { kind: "idle" },
  dismissed: false,
  offer: (info) => {
    if (!info.newer || !info.canInstall || busy(get().phase)) return;
    set({ phase: { kind: "available", info } });
  },
  install: async (info) => {
    if (busy(get().phase)) return;
    const version = info.latest ?? "";
    set({ phase: { kind: "downloading", version, percent: null }, dismissed: false });
    try {
      await installUpdate((p) => {
        if (p.phase === "installing") set({ phase: { kind: "installing", version } });
        else set({ phase: { kind: "downloading", version, percent: p.total ? Math.floor((p.downloaded / p.total) * 100) : null } });
      });
    } catch (e) {
      set({ phase: { kind: "error", message: String(e), info } });
    }
  },
  dismiss: () => set({ dismissed: true }),
}));
