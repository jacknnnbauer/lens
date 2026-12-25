// 整句翻译：一张卡片对应一个 store（查词页、小窗、阅读器各用各的）。结果由 Rust 缓存，这里只管显示；
// 换了句子，旧句子的结果回来就丢掉。

import { createStore } from "zustand/vanilla";
import { aiKeyStatus } from "../ipc/ai";
import { translateCached, translateSentence, type TranslateResult } from "../ipc/translate";

export type TranslateStatus = "idle" | "loading" | "done" | "error" | "nokey";

export interface TranslateInput {
  sentence: string;
  before: string | null;
  after: string | null;
}

export interface TranslateState {
  input: TranslateInput | null;
  status: TranslateStatus;
  result?: TranslateResult;
  error?: string;
  /** 换了句子：auto 时直接翻（命令先查缓存）；否则只读缓存，没有就折叠着 */
  show: (input: TranslateInput, auto: boolean) => Promise<void>;
  /** 翻当前这句；force = 重新翻 */
  run: (force?: boolean) => Promise<void>;
}

export function createTranslate() {
  return createStore<TranslateState>((set, get) => ({
    input: null,
    status: "idle",
    show: async (input, auto) => {
      set({ input, status: "idle", result: undefined, error: undefined });
      if (auto) return get().run();
      const hit = await translateCached(input.sentence).catch(() => null);
      if (get().input === input && get().status === "idle" && hit) set({ status: "done", result: hit });
    },
    run: async (force = false) => {
      const input = get().input;
      if (!input) return;
      set({ status: "loading", error: undefined, ...(force ? {} : { result: undefined }) });
      try {
        const result = await translateSentence(input.sentence, input.before, input.after, force);
        if (get().input === input) set({ status: "done", result });
      } catch (e) {
        // 缓存命中时用不到 Key，所以出错后再查是不是没填
        const hasKey = await aiKeyStatus(true).catch(() => true);
        if (get().input === input) set(hasKey ? { status: "error", error: String(e) } : { status: "nokey" });
      }
    },
  }));
}
