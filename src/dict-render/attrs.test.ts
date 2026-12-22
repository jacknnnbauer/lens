// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { prepareEntry } from "./prepare";

const html = (content: string) => prepareEntry({ type: "html", content }, "d").html;

describe("普通属性（不是网址）要原样保留", () => {
  it("图片宽高、表格合并单元格与对齐", () => {
    const h = html('<img src="i.png" width="40" height="30%"><table border="1"><tr><td colspan="2" rowspan="3" align="center" valign="top">a</td></tr></table>');
    for (const a of ['width="40"', 'height="30%"', 'border="1"', 'colspan="2"', 'rowspan="3"', 'align="center"', 'valign="top"']) expect(h).toContain(a);
  });

  it("列表起始编号、语言、矢量图形的路径", () => {
    const h = html('<ol start="3"><li lang="ja">x</li></ol><svg viewBox="0 0 8 8"><path d="M0 0L8 8" fill="red"></path></svg>');
    for (const a of ['start="3"', 'lang="ja"', 'viewBox="0 0 8 8"', 'd="M0 0L8 8"', 'fill="red"']) expect(h).toContain(a);
  });

  it("危险的网址照样拦", () => {
    const h = html('<a href="javascript:alert(1)">a</a><a href=" java\nscript:alert(1)">b</a><a href="file:///c:/x">c</a><svg><a xlink:href="javascript:alert(1)"><text>d</text></a></svg><img src="vbscript:x" onerror="alert(1)"><td background="javascript:alert(1)">');
    expect(h).not.toMatch(/script:|file:|onerror/i);
  });

  it("单元格背景图：词典里的换成词典资源，外网的不加载", () => {
    const h = html('<table><tr><td background="bg.png">a</td><td background="https://x.com/b.png">b</td></tr></table>');
    expect(h).toContain('background="http://lens.localhost/res/d/bg.png"');
    expect(h).not.toMatch(/ background="https:/);
  });
});
