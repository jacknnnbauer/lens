// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { findNote, noteLink } from "./footnote";

const dom = (html: string) => {
  const d = document.createElement("div");
  d.innerHTML = html;
  return d;
};
/** 点正文里的第一个链接，在 notes 里找注释 */
function note(text: string, notes: string): string | null {
  const body = dom(text);
  const a = body.querySelector("a") as HTMLAnchorElement;
  const link = noteLink(a, body);
  const id = (a.getAttribute("href") ?? "").split("#")[1];
  const got = link && findNote(dom(notes), id, link, (href) => link.ids.includes(href.split("#")[1]));
  return got ? (dom(got).textContent ?? "").replace(/\s+/g, " ").trim() : null;
}

describe("脚注", () => {
  it("目标那段以同样编号开头", () => {
    expect(note('<p>Rain fell.<sup><a href="#n1">1</a></sup></p>', '<p id="n1">1. See the almanac.</p><p id="n2">2. No.</p>')).toBe("1. See the almanac.");
    expect(note('<p>Rain.<a href="#n1">[12]</a></p>', '<p><a id="n1"></a>12 Ibid.</p>')).toBe("12 Ibid.");
    // 1 不是 12 的编号
    expect(note('<p>Rain.<a href="#n1">1</a></p>', '<p id="n1">12 Ibid.</p>')).toBeNull();
  });

  it("编号前面带返回箭头、上标字母注号", () => {
    expect(note('<p>文<sup><a href="#n1">1</a></sup></p>', '<p id="n1">[←1] 包括列宁格勒军区</p>')).toBe("[←1] 包括列宁格勒军区");
    expect(note('<p>Rain<sup><a href="#a">a</a></sup></p>', '<p id="a">a The Arabic word.</p>')).toBe("a The Arabic word.");
    expect(note('<p>Rain<sup><a href="#a">a</a></sup></p>', '<p id="a">at The Arabic word.</p>')).toBeNull();
  });

  it("注释写成一条条 dl，锚点在 dl 上", () => {
    expect(
      note(
        '<p>西部<sup><a id="b1" href="#n1">1</a></sup></p>',
        '<h1>描述</h1><dl id="n1"><dt>[<a href="#b1">←1</a>]</dt><dd><p>包括五个军区。</p></dd></dl><dl id="n2"><dt>[<a href="#b2">←2</a>]</dt><dd><p>别的。</p></dd></dl>',
      ),
    ).toBe("[←1]包括五个军区。");
  });

  it("目标里有跳回这里的链接", () => {
    expect(note('<p>Rain.<a id="r3" href="#n3">3</a></p>', '<ol><li id="n3"><p>An old almanac. <a href="#r3">↩</a></p><p>Second paragraph.</p></li></ol>')).toBe("An old almanac. ↩Second paragraph.");
    expect(note('<p>Rain.<sup id="r3"><a href="#n3">*</a></sup></p>', '<p id="n3">Almanac <a href="#r3">back</a></p>')).toBe("Almanac back");
  });

  it("标准标记不看编号；图标注号也行", () => {
    expect(note('<p>Rain<a data-noteref="" href="#n">注</a></p>', '<aside id="n" data-note=""><p>一条注释。</p></aside>')).toBe("一条注释。");
    expect(note('<p>Rain<a id="b" href="#n"><img src="note.png"></a></p>', '<p id="n"><a href="#b">◎</a>一条注释。</p>')).toBe("◎一条注释。");
  });

  it("编号和正文分在两段、两格时连着取", () => {
    expect(note('<p>Rain.<a href="#n1">1</a></p>', '<p><a id="n1">1</a></p><p>See the almanac.</p><p>Other.</p>')).toBe("1See the almanac.");
    expect(note('<p>Rain.<a href="#n1">1</a></p>', '<table><tr><td id="n1">1.</td><td>See the almanac.</td></tr><tr><td>2.</td><td>No</td></tr></table>')).toBe("1. See the almanac.");
    expect(note('<p>Rain.<a href="#n1">1</a></p>', '<div><a id="n1"></a><p>1 See the almanac.</p><p>2 no</p></div>')).toBe("1 See the almanac.");
  });

  it("目录、索引页码、段首的返回、章节标题照旧跳转", () => {
    expect(note('<p><a href="#n1">1</a> See the almanac.</p>', '<p id="n1">1 Rain</p>')).toBeNull();
    expect(note('<p>almanacs, <a href="#p12">12</a>, <a href="#p40">40</a></p>', '<p><a id="p12"></a>He walked on through the rain.</p>')).toBeNull();
    expect(note('<p>Go to <a href="#c1">1</a></p>', '<div id="c1"><h2>1</h2><p>Long chapter</p></div>')).toBeNull();
    expect(note('<p>A <a href="#b">B</a></p>', '<p id="b">B</p><p>bat, 12</p>')).toBeNull();
    expect(note('<p>See <a href="#c1">Chapter One</a></p>', '<p id="c1">Chapter One</p>')).toBeNull();
  });

  it("锚点不在、目标太长时不弹", () => {
    expect(note('<p>Rain.<a href="#none">1</a></p>', '<p id="n1">1 x</p>')).toBeNull();
    expect(note('<p>Rain.<a href="#n1">1</a></p>', `<div id="n1">1 ${"word ".repeat(3000)}</div>`)).toBeNull();
  });
});
