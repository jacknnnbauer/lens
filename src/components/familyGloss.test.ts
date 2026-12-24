import { describe, expect, it } from "vitest";
import { familyCard } from "./familyGloss";
import type { WordFamily, WordGloss } from "../ipc/lookup";

const family = (over: Partial<WordFamily>): WordFamily => ({ word: "rust", stem: "rust", root: null, rootMeaning: null, gloss: null, groups: [], notes: [], ai: true, ...over });
const local = (...list: [string, string | null, string | null][]) => new Map<string, WordGloss>(list.map(([word, pos, gloss]) => [word, { word, pos, gloss, dict: null }]));

describe("familyCard", () => {
  it("shows what the AI wrote, groups in the usual order, and how confusables differ", () => {
    const card = familyCard(
      family({
        gloss: "n. 铁锈；v. 生锈",
        groups: [
          { kind: "confusable", words: ["rustic"] },
          { kind: "derived", words: ["rusty", "rustproof"] },
          { kind: "synonym", words: [] },
        ],
        notes: [
          { word: "rusty", gloss: "adj. 生锈的；荒疏的", note: "" },
          { word: "rustproof", gloss: "adj./v. 防锈的；使防锈", note: "" },
          { word: "rustic", gloss: "adj. 乡村的", note: "和铁锈无关" },
        ],
      }),
      local(["rusty", "adj.", "别的"]),
    );
    expect(card.gloss).toBe("n. 铁锈；v. 生锈");
    expect(card.groups.map((g) => g.kind)).toEqual(["derived", "confusable"]);
    expect(card.groups[0].words).toEqual([
      { word: "rusty", gloss: "adj. 生锈的；荒疏的", note: "" },
      { word: "rustproof", gloss: "adj./v. 防锈的；使防锈", note: "" },
    ]);
    expect(card.groups[1].words[0].note).toBe("和铁锈无关");
  });

  it("words saved before parts of speech were asked for get them from the local dictionaries", () => {
    const card = familyCard(
      family({ groups: [{ kind: "derived", words: ["rusty", "rustily", "ruster"] }], notes: [{ word: "rusty", gloss: "生锈的", note: "" }, { word: "ruster", gloss: "生锈物", note: "" }] }),
      local(["rust", "n./v.", "铁锈"], ["rusty", "adj.", "x"], ["rustily", "adv.", "生锈地"]),
    );
    expect(card.gloss).toBe("n./v. 铁锈");
    expect(card.groups[0].words.map((w) => w.gloss)).toEqual(["adj. 生锈的", "adv. 生锈地", "生锈物"]);
  });

  it("knows whether anything is left for the local dictionaries to fill in", () => {
    const full = family({ gloss: "n. 铁锈", groups: [{ kind: "derived", words: ["rusty"] }], notes: [{ word: "rusty", gloss: "adj. 生锈的", note: "" }] });
    expect(familyCard(full, new Map()).missing).toEqual([]);
    expect(familyCard({ ...full, gloss: null }, new Map()).missing).toEqual(["rust"]);
    expect(familyCard({ ...full, notes: [{ word: "rusty", gloss: "生锈的", note: "" }] }, new Map()).missing).toEqual(["rusty"]);
  });
});
