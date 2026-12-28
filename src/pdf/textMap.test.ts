import { describe, expect, it } from "vitest";
import { crosses, findQuote, fold, joinLines, mergeLines, outward } from "./textMap";

const find = (text: string, quote: string, prefix = "", suffix = "", partial = false) => {
  const r = findQuote(text, fold(text), { quote, prefix, suffix }, partial);
  return r && text.slice(...r);
};

describe("findQuote", () => {
  it("ignores line breaks, end-of-line hyphens, ligatures and quote styles", () => {
    const page = "It is a way I have of driv-\ning off the spleen, and “regu-\nlating” the ﬁne circulation.";
    expect(find(page, "driving off the spleen, and \"regulating\" the fine circulation")).toBe("driv-\ning off the spleen, and “regu-\nlating” the ﬁne circulation");
  });

  it("goes the other way too: a selection on the page is found in the running text", () => {
    const text = "He was driving off the spleen and regulating the circulation.";
    expect(find(text, "driv-\ning off the\nspleen")).toBe("driving off the spleen");
  });

  it("picks the occurrence whose surroundings match", () => {
    const text = "the whale sank. Then the whale rose again. A whale is a fish.";
    const r = findQuote(text, fold(text), { quote: "whale", prefix: "Then the ", suffix: " rose again" });
    expect(r?.[0]).toBe(text.indexOf("whale rose"));
  });

  it("a short word with quite different surroundings is not this one", () => {
    expect(find("Some other page about a whale in the bay of nowhere.", "whale", "Then the ", " rose again")).toBeNull();
    expect(find("Some other page.", "whale")).toBeNull();
  });

  it("a sentence running over the page edge is marked on both pages", () => {
    const quote = "whenever I find myself involuntarily pausing before coffin warehouses";
    const first = "in my soul; whenever I find myself involun-\n12";
    const second = "MOBY-DICK\ntarily pausing before coffin warehouses, and bringing up the rear";
    expect(find(first, quote, "", "", true)).toBe("whenever I find myself involun");
    expect(find(second, quote, "", "", true)).toBe("tarily pausing before coffin warehouses");
    expect(find(first, quote)).toBeNull();
    // 句子开头碰巧一样、后面不一样的不算
    expect(find("whenever I find a boat I row it out to sea and back again, day after day, all summer long until the autumn storms", quote, "", "", true)).toBeNull();
  });

  it("a short word is not taken from a place that only looks a little alike", () => {
    // 「in the whale」对「then the whale」：只有 the 一样，后面也不同
    expect(find("a man in the whale and out again", "whale", "Then the ", " rose again")).toBeNull();
    // 跨页：前文在上一页，只有后文对得上
    expect(find("whale rose again, and we", "whale", "Then the ", " rose again")).toBe("whale");
  });

  it("allows a note number or a page header in the middle of a long quote", () => {
    const quote = "I account it high time to get to sea as soon as I can. This is my substitute for pistol and ball";
    const page = "then, I account it high time to get to sea as soon as I can.12 This is my substitute for pistol and ball. With a flourish";
    expect(find(page, quote)).toBe("I account it high time to get to sea as soon as I can.12 This is my substitute for pistol and ball");
  });

  it("a note number close to the start does not get in the way", () => {
    const text = "and let them run the bank. Stillman wrote in a letter to his son that he had done so. Then it was over.";
    expect(find(text, "run the bank.51 Stillman wrote in a letter to", "and let them ", " his son")).toBe("run the bank. Stillman wrote in a letter to");
    // 数字本身就是内容的短句照旧要对上
    expect(find("In 1998 it sold 300 units.", "In 1999 it sold 300 units")).toBeNull();
  });

  it("keeps offsets right after characters outside the basic plane", () => {
    expect(find("𝐀𝐁 say hello there", "hello there")).toBe("hello there");
    expect(find("say 𝐀𝐁", "say ab")).toBe("say 𝐀𝐁");
  });
});

it("the quote's own punctuation at both ends is part of the match", () => {
  const page = 'He sat down. \u201cThe lamps went out,\nand no one saw it!\u201d Then (quietly) he left.';
  const hit = (quote: string) => {
    const at = findQuote(page, fold(page), { quote, prefix: "", suffix: "" });
    return at && page.slice(...at);
  };
  expect(hit('"The lamps went out, and no one saw it!"')).toBe("\u201cThe lamps went out,\nand no one saw it!\u201d");
  expect(hit("The lamps went out, and no one saw it")).toBe("The lamps went out,\nand no one saw it");
  expect(hit("he left.")).toBe("he left.");
  // half of a sentence that runs on to the next page: nothing is added where it is cut
  const cut = "A long walk home, in the rain,";
  const part = findQuote(cut, fold(cut), { quote: "A long walk home, in the rain, was all they had left.", prefix: "", suffix: "" }, true);
  expect(part && cut.slice(...part)).toBe("A long walk home, in the rain");
});

it("a sentence cut by the page edge continues on the next page; one that only begins alike does not", () => {
  const q = { quote: "The night watchman quarrelled about the harbour wall until the lamps went out.", prefix: "", suffix: "" };
  const page = (t: string) => ({ text: t, folded: fold(t) });
  const a = page("He slept. The night watchman quarrelled about the har- 12");
  const b = page("Tales bour wall until the lamps went out. Then it rained for days on end, and nobody left the house.");
  const alike = page("It rained. The night watchman sketched the winter market until the story spread.");
  expect(crosses(q, a, b)).toBe(true);
  expect(crosses(q, alike, b)).toBe(false);
  expect(crosses(q, alike, page("Nothing of the kind."))).toBe(false);
});

it("joinLines puts broken words back together", () => {
  expect(joinLines("driv-\ning off  the\nspleen")).toBe("driving off the spleen");
  expect(joinLines("Anglo-\nSaxon")).toBe("Anglo- Saxon");
});

describe("mergeLines", () => {
  const b = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
  it("joins pieces of a line, keeps lines and columns apart", () => {
    expect(mergeLines([b(0, 0, 20, 10), b(22, 1, 40, 10), b(0, 14, 30, 24), b(200, 0, 240, 10), b(5, 5, 5, 9)])).toEqual([b(0, 0, 40, 10), b(200, 0, 240, 10), b(0, 14, 30, 24)]);
  });
});

it("mergeLines reads browser rectangles, whose sides are getters", () => {
  class Rect {
    get left() { return 1; }
    get top() { return 2; }
    get right() { return 30; }
    get bottom() { return 12; }
  }
  expect(mergeLines([new Rect()])).toEqual([{ left: 1, top: 2, right: 30, bottom: 12 }]);
});

it("outward starts from the guess and stays inside", () => {
  expect(outward(5, 3, 7)).toEqual([5, 6, 4, 7, 3]);
  expect(outward(9, 1, 3)).toEqual([3, 2, 1]);
});
