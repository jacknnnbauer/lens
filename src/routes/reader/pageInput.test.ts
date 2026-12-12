// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { pageKey, releaseButton, wheelTurn } from "./pageInput";

function press(key: string, init: KeyboardEventInit = {}, html = "") {
  document.body.innerHTML = html;
  const target = document.body.firstElementChild ?? document.body;
  let got: ReturnType<typeof pageKey> = null;
  const on = (e: KeyboardEvent) => (got = pageKey(e));
  window.addEventListener("keydown", on);
  target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...init }));
  window.removeEventListener("keydown", on);
  return got;
}

afterEach(() => (document.body.innerHTML = ""));

describe("page keys", () => {
  it("maps_keys", () => {
    for (const k of ["ArrowRight", " ", "PageDown"]) expect(press(k)).toBe("next");
    for (const k of ["ArrowLeft", "PageUp"]) expect(press(k)).toBe("prev");
    expect(press(" ", { shiftKey: true })).toBe("prev");
    expect(press("Home")).toBe("start");
    expect(press("End")).toBe("end");
    expect(press("a")).toBeNull();
  });

  it("leaves_shortcuts_alone", () => {
    for (const m of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }]) expect(press("ArrowRight", m)).toBeNull();
    // Shift+方向键是扩选文字
    expect(press("ArrowRight", { shiftKey: true })).toBeNull();
  });

  it("arrows_still_turn_pages_on_the_progress_slider", () => {
    expect(press("ArrowRight", {}, '<input type="range" data-seek>')).toBe("next");
    expect(press(" ", {}, '<input type="range" data-seek>')).toBe("next");
    expect(press("ArrowRight", {}, '<input type="range">')).toBeNull();
  });

  it("a_button_clicked_with_the_mouse_gives_the_keyboard_back", () => {
    document.body.innerHTML = "<button><i></i></button><div data-word-card><button></button></div>";
    const [plain, inCard] = Array.from(document.querySelectorAll("button"));
    const click = (b: HTMLElement, detail: number) => {
      b.focus();
      (b.firstElementChild ?? b).dispatchEvent(new MouseEvent("click", { bubbles: true, detail }));
      return document.activeElement === b;
    };
    window.addEventListener("click", releaseButton);
    expect(click(plain, 1)).toBe(false);
    expect(click(plain, 0)).toBe(true); // 键盘按的：焦点留着
    expect(click(inCard, 1)).toBe(true);
    window.removeEventListener("click", releaseButton);
  });

  it("leaves_typing_and_controls_alone", () => {
    for (const html of ["<input>", "<textarea></textarea>", "<select></select>", '<div contenteditable="true"></div>']) {
      expect(press("ArrowRight", {}, html)).toBeNull();
    }
    expect(press(" ", {}, "<button></button>")).toBeNull();
    expect(press("ArrowRight", {}, "<button></button>")).toBe("next");
    expect(press("ArrowRight", {}, "<p></p><dialog open></dialog>")).toBeNull();
  });
});

describe("wheel", () => {
  const fresh = () => ({ sum: 0, last: 0, turnedAt: -1e9, locked: false });

  it("mouse_notch_turns_each_time", () => {
    const s = fresh();
    expect(wheelTurn(s, 100, 0)).toBe(1);
    expect(wheelTurn(s, 100, 130)).toBe(1);
    expect(wheelTurn(s, 100, 150)).toBe(0);
    expect(wheelTurn(s, -100, 400)).toBe(-1);
  });

  it("one_touchpad_swipe_turns_once", () => {
    const s = fresh();
    const turns = Array.from({ length: 40 }, (_, i) => wheelTurn(s, 12, i * 16)).filter(Boolean);
    expect(turns).toEqual([1]);
    expect(wheelTurn(s, -60, 40 * 16 + 200)).toBe(-1);
  });
});
