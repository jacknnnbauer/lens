import { describe, expect, it } from "vitest";
import { RECAP_GAP_MS, recentHighlights, shouldRecap, summariesBefore } from "./recap";

const DAY = 86_400_000;
const now = Date.UTC(2026, 11, 19);

describe("recap", () => {
  it("shows_only_for_a_book_opened_again_after_three_days_with_some_progress", () => {
    expect(RECAP_GAP_MS).toBe(3 * DAY);
    expect(shouldRecap({ previousOpen: now - 4 * DAY, now, isBook: true, chapter: 3, pos: 0.4 })).toBe(true);
    expect(shouldRecap({ previousOpen: now - 2 * DAY, now, isBook: true, chapter: 3, pos: 0.4 })).toBe(false);
    expect(shouldRecap({ previousOpen: null, now, isBook: true, chapter: 3, pos: 0.4 })).toBe(false);
    expect(shouldRecap({ previousOpen: now - 9 * DAY, now, isBook: false, chapter: 0, pos: 0.4 })).toBe(false);
    // 还在书的最开头：没什么可提要的
    expect(shouldRecap({ previousOpen: now - 9 * DAY, now, isBook: true, chapter: 0, pos: 0 })).toBe(false);
  });

  it("takes_the_two_digest_summaries_before_the_current_chapter_matching_titles_loosely", () => {
    const s = ["CHAPTER I", "CHAPTER II", "CHAPTER III", "CHAPTER IV"].map((title) => ({ title, summary: `about ${title}` }));
    expect(summariesBefore(s, "Chapter III").map((x) => x.title)).toEqual(["CHAPTER I", "CHAPTER II"]);
    expect(summariesBefore(s, "III").map((x) => x.title)).toEqual(["CHAPTER I", "CHAPTER II"]);
    expect(summariesBefore(s, "CHAPTER II.").map((x) => x.title)).toEqual(["CHAPTER I"]);
    expect(summariesBefore(s, "CHAPTER I")).toEqual([]);
    expect(summariesBefore(s, "Preface")).toEqual([]);
    expect(summariesBefore([], "III")).toEqual([]);
  });

  it("recent_highlights_are_the_latest_three", () => {
    const a = [1, 5, 3, 9, 2].map((t) => ({ id: t, createdAt: t, quote: `q${t}` }));
    expect(recentHighlights(a).map((x) => x.id)).toEqual([9, 5, 3]);
  });
});
