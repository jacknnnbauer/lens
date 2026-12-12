// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { cardKey } from "./cardKeys";

const ev = (key: string, init: KeyboardEventInit = {}) => new KeyboardEvent("keydown", { key, ...init });

describe("lookup card keys", () => {
  it("maps_every_shortcut", () => {
    expect(cardKey(ev("Escape"))).toBe("close");
    expect(cardKey(ev("Tab"))).toBe("nextDict");
    expect(cardKey(ev("Tab", { shiftKey: true }))).toBe("prevDict");
    expect(cardKey(ev("ArrowLeft", { altKey: true }))).toBe("moreBefore");
    expect(cardKey(ev("ArrowRight", { altKey: true }))).toBe("moreAfter");
    expect(cardKey(ev("p", { code: "KeyP", ctrlKey: true }))).toBe("pin");
    expect(cardKey(ev("s", { code: "KeyS", ctrlKey: true }))).toBe("save");
    expect(cardKey(ev("C", { code: "KeyC", ctrlKey: true, shiftKey: true }))).toBe("copy");
  });

  it("leaves_other_keys_alone", () => {
    expect(cardKey(ev("a"))).toBeNull();
    expect(cardKey(ev("ArrowLeft"))).toBeNull();
    expect(cardKey(ev("Enter"))).toBeNull();
  });

  it("ignores_keys_while_composing", () => {
    expect(cardKey(ev("Escape", { isComposing: true }))).toBeNull();
  });
});
