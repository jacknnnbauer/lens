import { describe, expect, it } from "vitest";
import { BUILTIN_ENGINES, allEngines, pickEngine, searchQuery, searchUrl, templateError, withEngine } from "./engines";

describe("search engines", () => {
  it("has the five built-in engines with bing first", () => {
    expect(BUILTIN_ENGINES.map((e) => e.id)).toEqual(["bing", "bing-dict", "google", "baidu", "duckduckgo"]);
  });

  it("puts custom engines after built-in ones", () => {
    const list = allEngines([{ id: "c1", name: "有道", template: "https://dict.youdao.com/result?word={word}" }]);
    expect(list[list.length - 1]?.name).toBe("有道");
    expect(list).toHaveLength(6);
  });

  it("falls back to bing when the saved engine no longer exists", () => {
    expect(pickEngine("gone", []).id).toBe("bing");
    expect(pickEngine("google", []).id).toBe("google");
    expect(pickEngine("c1", [{ id: "c1", name: "有道", template: "https://x.com/{word}" }]).name).toBe("有道");
  });

  it("encodes the query into the template", () => {
    expect(searchUrl("https://www.bing.com/search?q={word}", "放弃 英文怎么说")).toBe(
      "https://www.bing.com/search?q=%E6%94%BE%E5%BC%83%20%E8%8B%B1%E6%96%87%E6%80%8E%E4%B9%88%E8%AF%B4",
    );
    expect(searchUrl("https://x.com/{word}", "a&b?c")).toBe("https://x.com/a%26b%3Fc");
  });

  it("rejects templates without {word} or with a non-http scheme", () => {
    expect(templateError("https://dict.youdao.com/result?word={word}")).toBeNull();
    expect(templateError("https://example.com/")).toMatch(/\{word\}/);
    expect(templateError("javascript:alert({word})")).toMatch(/http/);
    expect(templateError("file:///C:/{word}")).toMatch(/http/);
    expect(templateError("not a url {word}")).not.toBeNull();
  });

  it("adds the search intent only for general search engines", () => {
    const bing = pickEngine("bing", []);
    const dict = pickEngine("bing-dict", []);
    const custom = { id: "c1", name: "有道", template: "https://x.com/{word}" };
    expect(searchQuery(bing, "expression-zh", " 放弃 ")).toBe("放弃 英文怎么说");
    expect(searchQuery(bing, "expression-en", "I give up")).toBe('other ways to say "I give up"');
    expect(searchQuery(bing, "examples", "ubiquitous")).toBe("ubiquitous 例句");
    // 词典类和自定义引擎只给原词，避免把「英文怎么说」也当成要查的词
    expect(searchQuery(dict, "examples", "ubiquitous")).toBe("ubiquitous");
    expect(searchQuery(custom, "expression-zh", "放弃")).toBe("放弃");
  });
});

describe("withEngine", () => {
  it("spaces Latin engine names but not Chinese ones", () => {
    expect(withEngine("用{name}搜", pickEngine("google", []))).toBe("用 Google 搜");
    expect(withEngine("用{name}搜", pickEngine("bing", []))).toBe("用必应搜");
    expect(withEngine("点开，用{name}搜", pickEngine("duckduckgo", []))).toBe("点开，用 DuckDuckGo 搜");
  });
});
