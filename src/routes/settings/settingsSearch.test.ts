// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { collectSettings, searchSettings, type SettingEntry } from "./settingsSearch";

const e = (title: string, section: string, hint = "", aliases = ""): SettingEntry => ({ title, section, hint, aliases, el: null });

const ENTRIES = [
  e("点击关闭按钮时", "常规", "", "托盘 tray"),
  e("记住窗口位置和大小", "常规", "下次打开时回到上次关闭时的位置和大小"),
  e("减少动画", "外观", "查词结果不再依次浮上来", "动效 motion animation"),
  e("Reduce motion", "Appearance", "Results appear at once"),
  e("显示状态栏", "布局", "窗口底部显示词典数和查词耗时"),
  e("自动收藏", "外观", "查过的词自动放进生词本，下次打开窗口时不再记住"),
];

const titles = (q: string) => searchSettings(ENTRIES, q).map((x) => x.title);

describe("searchSettings", () => {
  it("finds a setting by its name", () => {
    expect(titles("动画")).toEqual(["减少动画"]);
  });

  it("finds a setting by a word people use for it", () => {
    expect(titles("动效")).toEqual(["减少动画"]);
    expect(titles("Motion")).toEqual(["减少动画", "Reduce motion"]);
    expect(titles("托盘")).toEqual(["点击关闭按钮时"]);
  });

  it("puts name matches before matches in the explanation", () => {
    expect(titles("窗口")).toEqual(["记住窗口位置和大小", "显示状态栏", "自动收藏"]);
  });

  it("needs every word of the query", () => {
    expect(titles("窗口 位置")).toEqual(["记住窗口位置和大小"]);
    expect(titles("窗口 没有的词")).toEqual([]);
  });

  it("finds nothing for an empty query", () => {
    expect(titles("   ")).toEqual([]);
  });
});

describe("collectSettings", () => {
  it("reads names, explanations and sections from the page", () => {
    const root = document.createElement("div");
    root.innerHTML = `
      <section id="set-look"><h2>外观</h2>
        <label><span>减少动画<small>查词结果不再依次浮上来</small></span><input type="checkbox"></label>
        <label><span>释义字号 <code>17px</code></span><input type="range"></label>
        <label><span>字号</span><select><option>大</option><option>小</option></select></label>
        <h3>主题</h3>
        <label><span>这是一段很长很长的说明文字，不是一个设置项，所以不该被当成一项搜出来的东西</span></label>
      </section>
      <section id="set-layout"><h2>布局</h2><label><span>字号</span><input></label></section>
      <section><h2>不是设置分组</h2><label><span>别的</span></label></section>`;
    const got = collectSettings(root).map(({ title, hint, section, aliases }) => [title, hint, section, aliases.includes("motion")]);
    expect(got).toEqual([
      ["外观", "", "外观", false],
      ["减少动画", "查词结果不再依次浮上来", "外观", true],
      ["释义字号", "", "外观", false],
      ["字号", "", "外观", false],
      ["主题", "", "外观", false],
      ["布局", "", "布局", false],
      ["字号", "", "布局", false],
    ]);
  });
});
