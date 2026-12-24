// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { findHits, nearest } from "./findHits";
import { wrapWords } from "./markdown";

const dom = (html: string) => {
  const d = document.createElement("div");
  d.innerHTML = html;
  return d;
};
const texts = (html: string, terms: string[], whole = true) => {
  const root = dom(html);
  wrapWords(root);
  return findHits(root, { terms, whole }).map((h) => h.range.toString());
};

describe("findHits", () => {
  it("整词，不分大小写，跨标签也能找到", () => {
    expect(texts("<p>Go on. She w<b>ent</b>; the goat, ago.</p>", ["go", "went"])).toEqual(["Go", "went"]);
  });

  it("上一段的末尾和下一段的开头不连成一个词", () => {
    expect(texts("<p>He ran to</p><p>go on</p><ul><li>a</li><li>go</li></ul>", ["go"])).toEqual(["go", "go"]);
  });

  it("短语：换行当空格，弯引号当直引号，词头对上就行", () => {
    expect(texts("<p>gave\n  <i>up</i>wards; I gave up</p>", ["gave up"], false).map((t) => t.replace(/\s+/g, " "))).toEqual(["gave up", "gave up"]);
    expect(texts("<p>It’s fine</p>", ["it's"], false)).toEqual(["It’s"]);
    expect(texts("<p>白鲸是鲸</p>", ["鲸"], false)).toEqual(["鲸", "鲸"]);
  });

  it("写法有长有短时取长的，互不重叠", () => {
    expect(texts("<p>going go</p>", ["go", "going"])).toEqual(["going", "go"]);
  });
});

describe("nearest", () => {
  const hits = (html: string) => findHits(dom(html), { terms: ["sea"], whole: true });
  it("第几处对得上就用它；多了注号之类对不上时按前后文找", () => {
    const list = hits("<p>the sea rose</p><p>sea<sup>1</sup> was</p><p>a calm sea lay</p>");
    expect(nearest(list, { nth: 2, before: "a calm ", after: " lay" })).toBe(2);
    expect(nearest(list, { nth: 1, before: "…a calm ", after: " lay…" })).toBe(2);
    expect(nearest(list, { nth: 1, before: "zzz ", after: " zzz" })).toBe(1);
    expect(nearest(list, { nth: 9, before: "zzz ", after: " zzz" })).toBe(2);
    expect(nearest([], { nth: 0, before: "", after: "" })).toBe(-1);
  });
});
