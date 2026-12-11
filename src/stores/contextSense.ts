// 这句话里这个词是什么意思：「当前语境」卡片判断出来（或用户在备选里点选）后放在这里，收藏时随语境句一起存。
// 来源优先级：自己选的 > AI 判断 > 本地有把握的判断。换词、换句时卡片会 clear()。

import { create } from "zustand";

export type SenseSource = "auto" | "ai" | "pick";

const RANK: Record<SenseSource, number> = { auto: 0, ai: 1, pick: 2 };
const BRIEF_CHARS = 80;

interface State {
  sense: string | null;
  source: SenseSource | null;
  publish: (sense: string, source: SenseSource) => void;
  clear: () => void;
}

export const useContextSense = create<State>((set, get) => ({
  sense: null,
  source: null,
  publish: (sense, source) => {
    const cur = get().source;
    if (cur && RANK[cur] > RANK[source]) return;
    set({ sense: sense.trim() || null, source });
  },
  clear: () => set({ sense: null, source: null }),
}));

/** 收藏时的简释：有这句里的意思就用它（截到简释长度），没有就用词典摘要 */
export function briefFor(sense: string | null, fallback: string | null): string | null {
  if (!sense) return fallback;
  return sense.length > BRIEF_CHARS ? `${sense.slice(0, BRIEF_CHARS)}…` : sense;
}
