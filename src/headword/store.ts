import { create } from "zustand";

/** 查词页的词头滚到顶栏后面去了：顶栏中间放一枚小标签代替它 */
export const useHeadwordAway = create<{ word: string; away: boolean }>(() => ({ word: "", away: false }));
