import { describe, expect, it } from "vitest";
import { anchorFor, chaptersOn, pagesOf, selectionText } from "./pageAnchor";

const chapters = ["Loomings. Call me Ishmael. Some years ago I went to sea.", "The Carpet-Bag. I stuffed a shirt or two into my old carpet-bag."];
const load = async (i: number) => chapters[i];

describe("anchorFor", () => {
  it("ties the selection to the running text when it is there", async () => {
    const sel = selectionText([{ page: 3, text: "Loomings\nCall me Ish-\nmael. Some years", start: 9, end: 26 }]);
    expect(await anchorFor(sel, [0], load)).toEqual({ chapter: 0, page: null, quote: "Call me Ishmael", prefix: "Loomings. ", suffix: ". Some years ago I went to sea." });
  });

  it("looks at every chapter that touches the page", async () => {
    const sel = selectionText([{ page: 5, text: "The Carpet-Bag\nI stuffed a shirt or two", start: 15, end: 39 }]);
    expect((await anchorFor(sel, [0, 1], load)).chapter).toBe(1);
  });

  it("keeps page and wording when the running text does not have it", async () => {
    const sel = selectionText([{ page: 7, text: "Table 1\nTons  Freight\n300 25", start: 8, end: 28 }]);
    expect(await anchorFor(sel, [1], load)).toEqual({ chapter: 1, page: 7, quote: "Tons Freight 300 25", prefix: "Table 1 ", suffix: "" });
  });

  it("a chapter that cannot be read does not lose the highlight", async () => {
    const sel = selectionText([{ page: 7, text: "Call me Ishmael", start: 0, end: 15 }]);
    expect((await anchorFor(sel, [0], () => Promise.reject(new Error("x")))).page).toBe(7);
  });
});

it("selectionText joins a selection over two pages", () => {
  const s = selectionText([
    { page: 1, text: "He said involun-", start: 8, end: 16 },
    { page: 2, text: "tarily pausing there", start: 0, end: 14 },
  ]);
  expect(s.text.slice(s.start, s.end)).toBe("involuntarily pausing");
  expect(s.page).toBe(1);
});

describe("chapters and pages", () => {
  it("a page where one chapter ends and the next begins belongs to both", () => {
    expect(chaptersOn([1, 5, 9], 5, 12)).toEqual([1, 0]);
    expect(chaptersOn([1, 5, 9], 6, 12)).toEqual([1]);
    expect(chaptersOn([1, 5, 5, 9], 5, 12)).toEqual([2, 1, 0]);
  });
  it("a chapter may end on the page where the next begins", () => {
    expect(pagesOf([1, 5, 9], 0, 12)).toEqual([1, 5]);
    expect(pagesOf([1, 5, 9], 2, 12)).toEqual([9, 12]);
  });
});
