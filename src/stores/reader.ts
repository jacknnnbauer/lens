// 阅读页：当前打开的文章（切到别的页面再回来时还在这篇），以及主窗口右侧栏里给阅读页留的位置。

import { create } from "zustand";

/** 在哪一章的什么位置（PDF 原版页面用来估页码；page：就在这一页），前后文用来分清重复的句子 */
export interface Flash {
  articleId: number;
  text: string;
  chapter?: number;
  pos?: number;
  page?: number | null;
  prefix?: string;
  suffix?: string;
}

interface ReaderState {
  openId: number | null;
  /** 每次 open 加一：同一篇再打开一次（比如文件更新了）也重新读 */
  rev: number;
  open: (id: number | null) => void;
  /** 右侧栏打开时由主窗口挂上，阅读页把释义 / 生词渲染进去；关着时为 null */
  sideHost: HTMLElement | null;
  setSideHost: (el: HTMLElement | null) => void;
  /** 打开了书时左侧栏也让给阅读页（目录、批注、书签）；关着时为 null */
  navHost: HTMLElement | null;
  setNavHost: (el: HTMLElement | null) => void;
  /** 沉浸模式藏着两侧栏时，读书时临时露出来 */
  peekNav: boolean;
  peekContext: boolean;
  /** 打开后要找到并闪一下的句子（书库例句跳回书里）；这篇排好版后用掉 */
  flash: Flash | null;
  setFlash: (flash: Flash | null) => void;
}

export const useReader = create<ReaderState>((set) => ({
  openId: null,
  rev: 0,
  open: (openId) => set((s) => ({ openId, rev: s.rev + 1 })),
  sideHost: null,
  setSideHost: (sideHost) => set({ sideHost }),
  navHost: null,
  setNavHost: (navHost) => set({ navHost }),
  peekNav: false,
  peekContext: false,
  flash: null,
  setFlash: (flash) => set({ flash }),
}));
