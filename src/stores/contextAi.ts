// 语境释义（AI）：一张「当前语境」卡片对应一个 store。结果由 Rust 缓存，这里只管显示；
// 换了句子或词，旧请求的结果回来就丢掉。

import { createStore } from "zustand/vanilla";
import { aiKeyStatus } from "../ipc/ai";
import { contextSenseAi, contextSenseAiCached, type ContextAiResult, type ContextInput } from "../ipc/lookup";

export type ContextAiStatus = "idle" | "loading" | "done" | "error" | "nokey";

export interface ContextAiState {
  input: ContextInput | null;
  status: ContextAiStatus;
  result?: ContextAiResult;
  error?: string;
  /** 换了句子或词：只读缓存（不花钱），有就直接显示 */
  show: (input: ContextInput | null) => Promise<void>;
  /** 判断当前这句；force = 重新判断 */
  run: (force?: boolean) => Promise<void>;
}

export function createContextAi() {
  return createStore<ContextAiState>((set, get) => ({
    input: null,
    status: "idle",
    show: async (input) => {
      set({ input, status: "idle", result: undefined, error: undefined });
      if (!input) return;
      const hit = await contextSenseAiCached(input.word, input.sentence, input.hlStart, input.hlEnd).catch(() => null);
      if (get().input === input && get().status === "idle" && hit) set({ status: "done", result: hit });
    },
    run: async (force = false) => {
      const input = get().input;
      if (!input) return;
      set({ status: "loading", error: undefined, ...(force ? {} : { result: undefined }) });
      try {
        const result = await contextSenseAi(input, force);
        if (get().input === input) set({ status: "done", result });
      } catch (e) {
        // 缓存命中时用不到 Key，所以出错后再查是不是没填
        const hasKey = await aiKeyStatus().catch(() => true);
        if (get().input === input) set(hasKey ? { status: "error", error: String(e) } : { status: "nokey" });
      }
    },
  }));
}
