// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { applyBookStyle, specificity } from "./bookStyle";
import { sheetHrefs } from "./bookSheets";

/** jsdom 不能用 new CSSStyleSheet().replaceSync：借 <style> 解析 */
const parse = (css: string) => {
  const s = document.createElement("style");
  s.textContent = css;
  document.head.append(s);
  const rules = Array.from(s.sheet?.cssRules ?? []);
  s.remove();
  return rules;
};

const LONG = "<p>" + "Plain words on and on. ".repeat(100) + "</p>";

function styled(css: string, html: string, pad = LONG) {
  const body = document.createElement("div");
  body.innerHTML = html + pad;
  applyBookStyle(body, [css], parse);
  return (sel: string) => (body.querySelector(sel) as HTMLElement).style;
}

describe("applyBookStyle", () => {
  it("放行斜体、粗体、居中、小型大写、大小写、上下标、下划线", () => {
    const s = styled(
      ".i{font-style:italic}.b{font-weight:700}.c{text-align:center}.r{text-align:right}.sc{font-variant:small-caps}.up{text-transform:uppercase}.sup{vertical-align:super}.u{text-decoration:underline}",
      '<p class="c"><i class="i">a</i></p><p class="r"><span class="b">b</span><span class="i x">i</span><span class="sc">s</span><span class="up">u</span><span class="sup">1</span><span class="u">u</span></p>',
    );
    expect(s(".c").textAlign).toBe("center");
    expect(s(".r").textAlign).toBe("right");
    expect(s(".b").fontWeight).toBe("700");
    expect(s(".x").fontStyle).toBe("italic");
    expect(s(".sc").fontVariant).toBe("small-caps");
    expect(s(".up").textTransform).toBe("uppercase");
    expect(s(".sup").verticalAlign).toBe("super");
    expect(s(".u").textDecoration).toBe("underline");
  });

  it("颜色、背景、字体、字号、行高、宽高、浮动、定位都不要", () => {
    const s = styled(".p{color:red;background:#000;font-family:X;font-size:3em;line-height:9;width:9px;height:9px;float:left;position:absolute;font-style:italic}", '<p class="p" style="color:blue;font-size:40px">x</p>');
    expect(s(".p").cssText.replace(/\s|;/g, "")).toBe("font-style:italic");
  });

  it("后写的、更具体的、!important 的赢；写在标签上的最大", () => {
    const s = styled(
      "p.a{text-align:center}.a{text-align:right}.d{font-style:italic !important}#d{font-style:normal}.w{text-align:center}",
      '<p class="a">a</p><p id="d" class="d">d</p><p class="w" style="text-align:right">w</p>',
    );
    expect(s(".a").textAlign).toBe("center");
    expect(s(".d").fontStyle).toBe("italic");
    expect(s(".w").textAlign).toBe("right");
  });

  it("居中的块里又改回来的段落跟着阅读设置走；没有居中的祖先时不写", () => {
    const s = styled(".c{text-align:center}.j{text-align:justify}", '<div class="c"><p class="j a">a</p></div><p class="j b">b</p>');
    expect(s(".a").textAlign).toBe("var(--reader-align, start)");
    expect(s(".b").textAlign).toBe("");
  });

  it("左右缩进换成 em，最多 6em，负的不要", () => {
    const s = styled(".a{margin-left:32px;margin-right:12pt}.b{margin-left:20em}.c{margin-left:-2em}.d{margin-left:5%}.h{margin-left:2em;text-indent:-2em}", '<p class="a">a</p><p class="b">b</p><p class="c">c</p><p class="d">d</p><p class="h">h</p>');
    expect(s(".a").marginLeft).toBe("2em");
    expect(s(".a").marginRight).toBe("1em");
    expect(s(".b").marginLeft).toBe("6em");
    expect(s(".c").marginLeft).toBe("");
    expect(s(".d").marginLeft).toBe("5%");
    expect(s(".h").textIndent).toBe("-2em");
  });

  it("悬挂缩进没有左缩进兜着时不要，否则头几个字会跑出书页", () => {
    expect(styled(".h{text-indent:-2em}", '<p class="h">h</p>')(".h").textIndent).toBe("");
  });

  it("列表、引用、表格、标题的缩进和标题的不加粗仍按阅读页自己的", () => {
    const s = styled("ul,blockquote,td,h2{margin-left:3em;padding-left:3em}h2{font-weight:normal}", "<ul><li>x</li></ul><blockquote>q</blockquote><table><tr><td>t</td></tr></table><h2>h</h2>");
    for (const t of ["ul", "blockquote", "td"]) expect(s(t).cssText).toBe("");
    expect(s("h2").fontWeight).toBe("");
  });

  it("整章几乎都是同一种格式：当作书做坏了，那条不用", () => {
    const body = document.createElement("div");
    body.innerHTML = `<p class="n">${"All bold and centred. ".repeat(100)}</p><p class="n e">x</p><p><i class="e">short</i></p>`;
    applyBookStyle(body, [".n{font-weight:bold;text-align:center}.e{font-style:italic}"], parse);
    const p = body.querySelector<HTMLElement>(".n");
    expect(p?.style.cssText).toBe("");
    expect(body.querySelector<HTMLElement>("p.e")?.style.fontStyle).toBe("italic");
  });

  it("很短的一章（献词、题记）整页居中照样保留", () => {
    expect(styled(".c{text-align:center}", '<p class="c">For my mother</p>', "")(".c").textAlign).toBe("center");
  });

  it("首行缩进占了正文一大半时是书的段落样式，由阅读设置决定", () => {
    const s = styled("p{text-indent:1.5em}.q{text-indent:3em}", '<p class="q">q</p>');
    expect(s("p:last-child").textIndent).toBe("");
    expect(s(".q").textIndent).toBe("3em");
  });

  it("写坏的选择器跳过，不影响别的", () => {
    expect(styled("p:::bad{font-style:italic}.i{font-style:italic}", '<p class="i">x</p>')(".i").fontStyle).toBe("italic");
  });

  it("align 属性也算居中，样式表里写了的话听样式表的", () => {
    const s = styled(".r{text-align:right}", '<p class="a" align="center">a</p><p class="r" align="center">b</p>');
    expect(s(".a").textAlign).toBe("center");
    expect(s(".r").textAlign).toBe("right");
  });
});

describe("specificity", () => {
  it("id、类、标签", () => {
    expect(specificity("p")).toBe(1);
    expect(specificity("div p.a:first-child")).toBe(2 + 2 * 1000);
    expect(specificity("#x .a[title]::before")).toBe(1_000_000 + 2000 + 1);
    expect(specificity("*")).toBe(0);
  });
});

describe("sheetHrefs", () => {
  it("找出章节引用的样式表，顺序照旧", () => {
    const raw = `<head><link href="../s/a.css" rel="stylesheet" type="text/css"/><link rel='stylesheet' href='b.css'><link rel="alternate stylesheet" href="n.css"/><link rel="icon" href="x.png"/></head>`;
    expect(sheetHrefs(raw)).toEqual(["../s/a.css", "b.css"]);
  });
});
