import { describe, expect, it } from "vitest";
import { en } from "../i18n/en";
import css from "./fonts.css?raw";
import tokens from "./tokens.css?raw";
import { BUILTIN_THEMES, type CustomTheme } from "./themes";
import { currentType, HAN_NAME, HANS, HEADS, NOTES, GLOSSES, setOf, typeFaces, typeVars, TYPE_SETS, withPart, type TypeChoice } from "./type";

const pick = (o: Partial<TypeChoice>): TypeChoice => ({ theme: "paper", followSystem: false, lightTheme: "paper", typeSet: "theme", typeOwn: setOf("study").spec, ...o });
const custom = (typeSet?: string) => ({ id: "custom-a", name: "A", dark: true, colors: {} as CustomTheme["colors"], typeSet });

describe("每套主题带自己的一套字", () => {
  it("每套内置主题都有配好的一套，七套都用上了", () => {
    const used = new Set(BUILTIN_THEMES.map((t) => currentType(pick({ theme: t.id }), null).id));
    expect([...used].sort()).toEqual(TYPE_SETS.map((s) => s.id).sort());
    expect(currentType(pick({ theme: "xuan" }), null).id).toBe("letter");
  });

  it("跟随系统时，字跟白天那套走", () => {
    expect(currentType(pick({ theme: "dark", followSystem: true, lightTheme: "sepia" }), null).id).toBe("longread");
  });

  it("沉浸模式、阅读底色临时换的主题，字跟着眼前那套", () => {
    expect(currentType(pick({ theme: "paper" }), "dark").id).toBe("today");
  });

  it("自定义主题带着复制来的那套；没记的、不认识的用书斋", () => {
    expect(currentType(pick({ theme: "custom-a" }), null, [custom("plate")]).id).toBe("plate");
    expect(currentType(pick({ theme: "custom-a" }), null, [custom()]).id).toBe("study");
    expect(currentType(pick({ theme: "custom-a" }), null, [custom("gone")]).id).toBe("study");
  });

  it("选了一套或自己配的，换主题不再换字", () => {
    expect(currentType(pick({ theme: "bauhaus", typeSet: "soft" }), "dark").id).toBe("soft");
    const own = { ...setOf("study").spec, head: "Geist" };
    expect(currentType(pick({ theme: "bauhaus", typeSet: "own", typeOwn: own }), null)).toEqual({ id: "own", spec: own });
  });

  it("设置文件里不认识的字体落回书斋的", () => {
    const odd = { head: 'x"; color: red', han: "x", weight: 5, gloss: "y", note: "z" } as never;
    expect(currentType(pick({ typeSet: "own", typeOwn: odd }), null).spec).toEqual(setOf("study").spec);
    expect(currentType(pick({ typeSet: "gone", theme: "xuan" }), null).id).toBe("letter");
  });
});

describe("写成变量", () => {
  it("名字和说明都有英文", () => {
    for (const k of [...TYPE_SETS.flatMap((s) => [s.name, s.note]), ...Object.values(HAN_NAME)]) expect(en).toHaveProperty([k]);
  });

  it("样式表里的初始值就是书斋", () => {
    for (const [k, v] of Object.entries(typeVars(setOf("study").spec))) expect(tokens).toContain(`${k}: ${v};`);
  });

  it("用到的自带字体都在 fonts.css 里", () => {
    const system = /YaHei|SimSun|Source Han|KaiTi|FangSong|Noto Sans/;
    const all = [...TYPE_SETS.map((s) => s.spec), ...HEADS.map((head) => ({ ...setOf("study").spec, head }))];
    for (const s of all) for (const f of typeFaces(s)) if (!system.test(f)) expect(css).toContain(`font-family: ${/"[^"]+"/.exec(f)?.[0]}`);
    expect([HANS, NOTES, GLOSSES].every((l) => l.length > 1)).toBe(true);
  });

  it("只有一种粗细的中文字，在生词本里换成有粗体的", () => {
    expect(typeVars(setOf("letter").spec)["--font-word"]).toMatch(/"Noto Serif SC"/);
    expect(typeVars(setOf("letter").spec)["--font-headword"]).toMatch(/"Lens Kai"/);
    expect(typeVars(setOf("block").spec)["--font-word"]).not.toMatch(/Lens Slant/);
  });

  it("换词头的字，粗细也换成适合它的；换别的行不动", () => {
    const s = withPart(setOf("soft").spec, "head", "Geist");
    expect([s.head, s.weight]).toEqual(["Geist", 600]);
    expect(withPart(setOf("soft").spec, "note", "fang").weight).toBe(300);
  });
});
