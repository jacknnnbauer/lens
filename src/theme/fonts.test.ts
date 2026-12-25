import { describe, expect, it } from "vitest";
import css from "./fonts.css?raw";
import { frameFontCss, HEADWORD_FONTS, headwordStack } from "./fonts";
import tokens from "./tokens.css?raw";

const names = (files: Record<string, unknown>) => Object.keys(files).map((f) => f.split("/").pop() ?? "").sort();
const WOFF = names(import.meta.glob("../assets/fonts/*.woff2", { query: "?url" }));
const LICENSES = names(import.meta.glob("../assets/fonts/licenses/*.txt", { query: "?raw" }));
const faces: string[] = css.match(/@font-face \{[^}]*\}/g) ?? [];

describe("bundled fonts", () => {
  it("declares_every_bundled_file_once_and_nothing_from_the_network", () => {
    const files = [...css.matchAll(/url\("\.\.\/assets\/fonts\/([^"]+)"\)/g)].map((m) => m[1]);
    expect(files.sort()).toEqual(WOFF);
    expect(css).not.toMatch(/https?:/);
    expect(faces.every((f) => f.includes("unicode-range"))).toBe(true);
  });

  it("ships_the_licence_of_every_family", () => {
    const families = new Set([...css.matchAll(/font-family: "([^"]+)"/g)].map((m) => `${m[1].toLowerCase().replace(/ /g, "")}.txt`));
    expect(LICENSES).toEqual([...families].sort());
  });

  it("leaves_quotes_and_dashes_in_the_interface_to_the_chinese_font", () => {
    const ui = faces.filter((f) => f.includes('"Instrument Sans"')).join();
    expect(ui).not.toMatch(/U\+2000-206F/);
  });
});

describe("headword font", () => {
  it("offers_only_bundled_families", () => {
    for (const f of HEADWORD_FONTS) expect(css).toContain(`font-family: "${f}"`);
  });

  it("follows_the_theme_unless_a_bundled_family_is_chosen", () => {
    expect(headwordStack("theme")).toBeNull();
    // 不显示词头：小窗、阅读卡片顶上的词也照原来的字体
    expect(headwordStack("none")).toBe("var(--font-gloss)");
    expect(headwordStack("No Such Font")).toBeNull();
    expect(headwordStack("Fraunces")).toBe('"Fraunces", var(--han-head), serif');
  });

  it("gives_two_themes_their_own_face", () => {
    const block = (id: string) => tokens.slice(tokens.indexOf(`[data-theme="${id}"] {`)).split("\n}")[0];
    expect(block("etching")).toMatch(/--font-headword: "Playfair"/);
    expect(block("bauhaus")).toMatch(/--font-headword: "Bricolage Grotesque"/);
  });
});

describe("chinese fonts", () => {
  it("uses_song_for_headwords_and_kai_for_translations_unless_switched_back", () => {
    expect(tokens).toMatch(/--han-head: "Noto Serif SC"/);
    expect(tokens).toMatch(/--han-note: "Lens Kai"/);
    const yahei = tokens.slice(tokens.indexOf(`:root[data-han-font="yahei"] {`)).split("\n}")[0];
    expect(yahei.match(/--han-(head|note): "Microsoft YaHei UI"/g)).toHaveLength(2);
  });

  it("leaves_latin_text_and_quotes_to_the_latin_face", () => {
    for (const f of faces.filter((x) => /Noto Serif SC|Lens Kai/.test(x))) expect(f).toMatch(/unicode-range: U\+3000/);
  });
});

describe("fonts inside dictionary frames", () => {
  it("points_the_gloss_faces_at_the_lens_protocol", () => {
    const out = frameFontCss("http://lens.localhost/");
    expect(out).toContain('font-family: "Newsreader"');
    expect(out).toContain('font-family: "Charis SIL"');
    expect(out).not.toContain('font-family: "Fraunces"');
    const urls = [...out.matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]);
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.every((u) => /^http:\/\/lens\.localhost\/app\/.+\.woff2/.test(u))).toBe(true);
  });
});
