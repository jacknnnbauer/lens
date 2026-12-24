// @vitest-environment jsdom
// jsdom 不排版：这里按「每栏放得下几个词」假造坐标，验证翻页、跳转、重排后还在原来的词上。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { wrapWords, type WordIndex } from "./markdown";
import { pageBox } from "./pageMath";
import { pagedView, type PagedView } from "./pagedView";

const FONT = 18;
const WORDS = 200;
let width = 1170;
let stage: HTMLElement;
let flow: HTMLElement;
let ix: WordIndex | null;
let view: PagedView;
let extra = 0; // 前面的图片占掉几栏
let frames: FrameRequestCallback[] = [];

const perColumn = () => Math.floor(pageBox(width, FONT).column / 10);
const columnX = (c: number) => c * (pageBox(width, FONT).column + pageBox(width, FONT).gap);
const shift = () => Number(/translateX\((-?[\d.]+)px\)/.exec(flow.style.transform)?.[1] ?? 0);
const rect = (c: number, w = 8) => {
  const left = columnX(c) + shift();
  return { left, right: left + w, top: 0, bottom: 20, width: w, height: 20 } as DOMRect;
};
const columnOf = (el: Element): number => {
  if (el.tagName === "IMG") return 0;
  const span = el.classList.contains("lens-w") ? el : el.querySelector(".lens-w");
  return extra + Math.floor((ix?.spans.indexOf(span as HTMLElement) ?? 0) / perColumn());
};

function build(html: string) {
  document.body.innerHTML = `<div id="stage"><div><div id="flow"></div></div></div>`;
  document.documentElement.style.setProperty("--reader-size", `${FONT}px`);
  stage = document.getElementById("stage")!;
  flow = document.getElementById("flow")!;
  flow.innerHTML = html;
  ix = wrapWords(flow);
  if (ix.spans.length === 0) ix = { ...ix, spans: [] };
  Object.defineProperty(stage, "clientWidth", { get: () => width });
  Object.defineProperty(stage, "clientHeight", { get: () => 800 });
  view = pagedView(stage, flow, () => ix);
  view.relayout();
}

beforeEach(() => {
  width = 1170;
  extra = 0;
  frames = [];
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
  Element.prototype.getBoundingClientRect = function (this: Element) {
    return this.id === "flow" ? ({ left: shift(), width: 0 } as DOMRect) : rect(columnOf(this));
  };
  Element.prototype.getClientRects = function (this: Element) {
    if (this.tagName === "P") {
      const last = this.querySelectorAll(".lens-w");
      return (last.length ? [rect(columnOf(this)), rect(columnOf(last[last.length - 1]), pageBox(width, FONT).column)] : []) as unknown as DOMRectList;
    }
    return [rect(columnOf(this))] as unknown as DOMRectList;
  };
});

const words = (n: number) => `<p>${Array.from({ length: n }, (_, i) => `word${i}`).join(" ")}</p>`;
const firstWord = () => {
  const b = pageBox(width, FONT);
  const spread = Math.round(-shift() / b.step);
  return ix!.spans.findIndex((s) => Math.floor(columnOf(s) / b.per) >= spread);
};

describe("paged view", () => {
  it("gives a full-length excerpt even when the source has long runs of spaces", () => {
    build(`<p>${Array.from({ length: 100 }, (_, i) => `word${i}`).join("\n      ")}</p>`);
    expect(view.visibleText()).toHaveLength(200);
  });

  it("turn_stops_at_chapter_edge", () => {
    build(words(WORDS));
    const { total } = view.pages()!;
    const spreads = Math.ceil(total / 2);
    for (let i = 1; i < spreads; i++) expect(view.turn(1)).toBe("moved");
    const at = view.pos();
    expect(view.turn(1)).toBe("edge");
    expect(view.pos()).toBe(at);
    for (let i = 1; i < spreads; i++) expect(view.turn(-1)).toBe("moved");
    expect(view.turn(-1)).toBe("edge");
    expect(view.pos()).toBe(0);
  });

  it("span_covers_this_screen_and_ends_where_the_next_begins", () => {
    build(words(WORDS));
    expect(view.span()[0]).toBe(0);
    const [, end] = view.span();
    view.turn(1);
    expect(view.span()[0]).toBe(end);
    expect(view.pos()).toBe(end);
    while (view.turn(1) === "moved");
    expect(view.span()[1]).toBe(1);
  });

  it("pos_is_first_word_of_left_page", () => {
    build(words(WORDS));
    view.turn(1);
    const w = 2 * perColumn();
    expect(view.pos()).toBeCloseTo(Number(ix!.spans[w].dataset.start) / ix!.plain.length);
    expect(firstWord()).toBe(w);
  });

  it("never lets the page shrink to nothing while it is split into columns", () => {
    build(words(WORDS));
    expect(flow.style.columnWidth).not.toBe("");
    expect(parseFloat(flow.style.minHeight)).toBeGreaterThan(0);
    view.destroy();
    expect(flow.style.columnWidth).toBe("");
    expect(flow.style.minHeight).toBe("");
  });

  it("last_page_counts_as_finished", () => {
    build(words(WORDS));
    expect(view.atEnd()).toBe(false);
    view.goEdge("end");
    expect(view.atEnd()).toBe(true);
    expect(view.pages()!.shown).toBe(view.pages()!.total);
  });

  it("relayout_keeps_the_same_word_after_many_resizes", () => {
    build(words(WORDS));
    view.turn(1);
    const at = view.pos();
    const told = vi.fn();
    view.subscribe(told);
    for (let i = 0; i < 10; i++) {
      for (const w of [700, 980]) {
        width = w;
        view.relayout();
      }
    }
    width = 1170;
    view.relayout();
    expect(view.pos()).toBe(at);
    expect(firstWord()).toBe(2 * perColumn());
    expect(told).not.toHaveBeenCalled();
  });

  it("hold_wins_until_the_user_turns", () => {
    build(words(WORDS));
    const held = ix!.spans[2 * perColumn() - 1]; // 右页最后一个词
    view.hold(held);
    width = 700;
    view.relayout();
    const b = pageBox(width, FONT);
    expect(Math.round(-shift() / b.step)).toBe(Math.floor(columnOf(held) / b.per));
    view.turn(1);
    const at = view.pos();
    view.relayout();
    expect(view.pos()).toBe(at);
  });

  it("late_image_relayouts", () => {
    build(`<img>${words(WORDS)}`);
    view.turn(1);
    const w = firstWord();
    extra = 4; // 图片载入，把文字往后推
    flow.querySelector("img")!.dispatchEvent(new Event("load"));
    frames.splice(0).forEach((f) => f(0));
    const b = pageBox(width, FONT);
    expect(Math.round(-shift() / b.step)).toBe(Math.floor(columnOf(ix!.spans[w]) / b.per));
  });

  it("stays_at_chapter_start_and_end_when_content_moves", () => {
    build(words(WORDS));
    view.goPos(0);
    extra = 4;
    view.relayout();
    expect(shift()).toBeCloseTo(0);
    view.goEdge("end");
    extra = 8;
    view.relayout();
    expect(view.atEnd()).toBe(true);
  });

  it("chapter_without_words_can_turn", () => {
    build("<img>");
    expect(view.pos()).toBe(0);
    view.goEdge("end");
    view.goPos(0.5);
    expect(view.turn(1)).toBe("edge");
    expect(view.turn(-1)).toBe("edge");
    expect(view.pages()).toEqual({ shown: 1, total: 1 });
  });

  it("stays_on_the_annotation_after_marks_are_repainted", () => {
    build(words(WORDS));
    const word = ix!.spans[4 * perColumn() + 3];
    const mark = document.createElement("mark");
    mark.append(...Array.from(word.childNodes));
    word.append(mark);
    view.goEl(mark);
    const at = view.pos();
    expect(at).toBeGreaterThan(0);
    const page = firstWord();
    word.replaceChildren(...Array.from(mark.childNodes)); // 批注变了：旧的 <mark> 拆掉重画
    view.relayout();
    expect(firstWord()).toBe(page);
    expect(view.pos()).toBe(at);
  });

  it("a_mark_between_words_anchors_to_the_next_word", () => {
    build(words(WORDS));
    const after = ix!.spans[4 * perColumn() + 3];
    const mark = document.createElement("mark");
    after.before(mark);
    view.goEl(mark);
    mark.remove();
    view.relayout();
    expect(view.pos()).toBeCloseTo(Number(after.dataset.start) / ix!.plain.length);
  });

  it("says_nothing_while_hidden", () => {
    width = 0;
    build(words(WORDS));
    const told = vi.fn();
    view.subscribe(told);
    view.goPos(0.6);
    expect(told).not.toHaveBeenCalled();
    expect(view.atEnd()).toBe(false);
    width = 1170; // 露出来以后停在刚才要去的地方
    view.relayout();
    expect(view.pos()).toBeGreaterThan(0.55);
  });

  it("tells_reading_from_jumping", () => {
    build(words(WORDS));
    const why: string[] = [];
    view.subscribe((w) => why.push(w));
    view.turn(1);
    view.goPos(0.6);
    expect(why).toEqual(["read", "jump"]);
  });
});
