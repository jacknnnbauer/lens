import { describe, expect, it } from "vitest";
import css from "./fonts.css?raw";
import { frameFontCss } from "./fonts";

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

describe("chinese fonts", () => {
  it("leaves_latin_text_and_quotes_to_the_latin_face", () => {
    for (const f of faces.filter((x) => /Noto Serif SC|Lens (Kai|Fang|Slant)/.test(x))) expect(f).toMatch(/unicode-range: U\+3000/);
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
