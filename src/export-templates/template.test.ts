// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { buildExportBody, buildVolumeBody, COPYRIGHT, safeFileName, trimEntry, type ExportInput } from "./template";

const base: ExportInput = {
  word: "colour <x>",
  date: new Date(2026, 9, 7),
  layout: "cards",
  style: "paperWhite",
  options: { phonetics: true, examples: true, context: true, sourceDate: true },
  cards: [
    { id: "a", name: "朗文", entries: [`<span class="phon">/ˈkʌlə/</span><span class="x">ex</span><a data-sound="u" href="#">🔊</a><a href="#" data-entry="hue">hue</a>`] },
    { id: "b", name: "牛津", entries: ["<p>one</p>", "<p>two</p>"] },
  ],
  context: { id: 1, sentence: "They made colour <bold>.", hlStart: 10, hlEnd: 16, app: "msedge.exe", windowTitle: "Art and 1 more page - Personal - Microsoft Edge", url: "https://e.com/a", capturedAt: new Date(2026, 9, 7, 9, 5).getTime() },
};

const parse = (html: string) => {
  const d = document.createElement("div");
  d.innerHTML = html;
  return d;
};

describe("buildExportBody", () => {
  it("renders the cards layout with escaped text, dict cards and context", () => {
    const body = buildExportBody(base);
    expect(body).toContain("<h1>colour &lt;x&gt;</h1>");
    expect(body).toContain("Lens 词镜 · 2026-10-07");
    expect(body.match(/<article class="card">/g)).toHaveLength(2);
    expect(body.match(/shadowrootmode="open" shadowrootserializable/g)).toHaveLength(3);
    expect(body).toContain("They made <mark>colour</mark> &lt;bold&gt;.");
    // 句子在上，来源（去掉浏览器尾巴、可点）和读到的时间在下；没有「语境句」字样
    expect(body).toContain('<p>“They made <mark>colour</mark> &lt;bold&gt;.”</p><div class="source"><a href="https://e.com/a">Art</a> · <time>2026-10-07 09:05</time></div>');
    expect(body).not.toContain("语境句");
    expect(body).toContain(COPYRIGHT);
    expect(body).not.toContain("🔊");
  });

  it("renders the document layout with numbered sections", () => {
    const body = buildExportBody({ ...base, layout: "document" });
    expect(body).toContain('data-layout="document"');
    expect(body).toContain('<span class="no">01</span>朗文');
    expect(body).toContain('<span class="no">02</span>牛津');
    expect(body).toContain("收录词典：朗文 · 牛津");
    expect(body).toContain('<div class="source">');
  });

  it("respects the options", () => {
    const body = buildExportBody({ ...base, options: { phonetics: false, examples: false, context: false, sourceDate: false } });
    expect(body).not.toMatch(/ˈkʌlə|>ex<|<mark>|2026-10-07/);
    expect(buildExportBody({ ...base, style: "inkSaving" })).toContain('data-style="ink"');
  });
});

describe("the card wall", () => {
  const wall = { ...base, layout: "wall" as const, ipa: "ˈkʌlə" };

  it("is one sheet: the word, its sound, the context and a card per dictionary", () => {
    const d = parse(buildExportBody(wall));
    expect(d.querySelector("h1")?.textContent).toBe("colour <x>");
    expect(d.querySelector(".wall-ipa")?.textContent).toBe("/ˈkʌlə/");
    expect([...d.querySelectorAll("article h2")].map((h) => h.textContent)).toEqual(["我的语境", "朗文", "牛津"]);
    expect(d.querySelector("article mark")?.textContent).toBe("colour");
    expect(d.querySelector(".wall-date")?.textContent).toBe("2026-10-07");
    expect(d.querySelector(".wall-foot")?.textContent).toContain("2 部词典");
    expect(d.querySelector(".wall-foot")?.textContent).toContain(COPYRIGHT);
  });

  it("respects the options", () => {
    const d = parse(buildExportBody({ ...wall, options: { phonetics: false, examples: true, context: false, sourceDate: false, dictNames: false } }));
    expect(d.querySelector(".wall-ipa, .wall-date, mark")).toBeNull();
    expect(d.querySelectorAll("article")).toHaveLength(2);
    expect(d.textContent).not.toContain("朗文");
  });
});

describe("buildVolumeBody", () => {
  it("adds a title, a linked table of contents and one page per word", () => {
    const body = buildVolumeBody({
      ...base,
      title: "2026-10-08_粘贴_2词",
      words: [
        { word: "colour", cards: base.cards, context: null },
        { word: "hue & tint", cards: [base.cards[1]], context: base.context },
      ],
    });
    expect(body).toContain('<h1>2026-10-08_粘贴_2词</h1>');
    expect(body).toContain('<li><a href="#w-2">hue &amp; tint</a></li>');
    expect(body.match(/<section class="vol-word" id="w-\d">/g)).toHaveLength(2);
    expect(body.match(/<h1>/g)).toHaveLength(3);
    expect(body.endsWith(`<footer class="copyright">${COPYRIGHT}</footer></main>`)).toBe(true);
  });
});

describe("trimEntry", () => {
  it("unwraps in-app lookup links", () => {
    const d = parse(trimEntry(`<a href="#" data-entry="hue">hue</a>`, base.options));
    expect(d.querySelector("a")).toBeNull();
    expect(d.textContent).toBe("hue");
  });

  it("drops stray href on non-links but keeps stylesheets", () => {
    const d = parse(trimEntry(`<link rel="stylesheet" href="x.css"><span href="y" class="xr">see</span>`, base.options));
    expect(d.querySelector("link")?.getAttribute("href")).toBe("x.css");
    expect(d.querySelector("span")?.hasAttribute("href")).toBe(false);
  });
});

describe("safeFileName", () => {
  it("cleans Windows-invalid names", () => {
    expect(safeFileName('résumé: a/b?*"<>|')).toBe("resume_ a_b______");
    expect(safeFileName(" ..con.. ")).toBe("con_");
    expect(safeFileName("...")).toBe("lens");
    expect(safeFileName("x".repeat(200))).toHaveLength(120);
  });
});
