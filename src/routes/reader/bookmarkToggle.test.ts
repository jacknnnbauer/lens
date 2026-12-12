import { describe, expect, it } from "vitest";
import type { Bookmark } from "../../ipc/articles";
import { bookmarksHere } from "./readerBookmarks";

const bm = (id: number, chapter: number, pos: number): Bookmark => ({ id, chapter, pos, label: "", createdAt: 0 });
const ids = (list: Bookmark[]) => list.map((b) => b.id);

describe("bookmarks on this screen", () => {
  const list = [bm(1, 2, 0.2), bm(2, 2, 0.25), bm(3, 2, 0.3), bm(4, 1, 0.25), bm(5, 2, 1)];

  it("counts_only_this_chapter_and_screen", () => {
    expect(ids(bookmarksHere(list, 2, 0.2, 0.3))).toEqual([1, 2]);
  });

  it("leaves_the_next_screens_first_word_to_it", () => {
    expect(ids(bookmarksHere(list, 2, 0.3, 0.4))).toEqual([3]);
  });

  it("keeps_the_very_end_on_the_last_screen", () => {
    expect(ids(bookmarksHere(list, 2, 0.9, 1))).toEqual([5]);
  });

  it("finds_one_on_a_screen_without_words", () => {
    expect(ids(bookmarksHere(list, 2, 0.25, 0.25))).toEqual([2]);
  });
});
