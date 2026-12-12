// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FRAME_LOOKUP_EVENT, type FrameLookupDetail } from "../dict-render/FrameBody";
import { setCardLookup, useInAppLookup } from "./inAppLookup";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve(7)) }));

const main = vi.fn();
const card = vi.fn();
let root: Root;

function Host() {
  useInAppLookup(main);
  return null;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = `<div id="app"></div>
    <p id="page" data-word-lookup>table</p>
    <div data-word-card><p id="card" data-word-lookup>peeped</p></div>`;
  root = createRoot(document.getElementById("app")!);
  act(() => root.render(createElement(Host)));
  setCardLookup(card);
});

afterEach(() => {
  act(() => root.unmount());
  setCardLookup(null);
  main.mockClear();
  card.mockClear();
});

const settle = () => new Promise((r) => setTimeout(r, 20));

async function doubleClick(id: string) {
  const el = document.getElementById(id)!;
  getSelection()!.selectAllChildren(el);
  el.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, composed: true, button: 0 }));
  await settle();
}

async function fromFrame(inCard: boolean) {
  const detail: FrameLookupDetail = { text: "robin", phrase: false, paragraph: null, sel16: null, inCard };
  window.dispatchEvent(new CustomEvent(FRAME_LOOKUP_EVENT, { detail }));
  await settle();
}

describe("lookups inside the reader card", () => {
  it("stay_in_the_card", async () => {
    await doubleClick("card");
    expect(card).toHaveBeenCalledExactlyOnceWith("peeped");
    expect(main).not.toHaveBeenCalled();
  });

  it("outside_the_card_go_to_the_main_window", async () => {
    await doubleClick("page");
    expect(main).toHaveBeenCalledExactlyOnceWith("table", 7);
    expect(card).not.toHaveBeenCalled();
  });

  it("from_a_dictionary_frame_follow_its_place", async () => {
    await fromFrame(true);
    expect(card).toHaveBeenCalledExactlyOnceWith("robin");
    expect(main).not.toHaveBeenCalled();
    await fromFrame(false);
    expect(main).toHaveBeenCalledExactlyOnceWith("robin", null);
  });

  it("go_to_the_main_window_again_once_the_card_is_gone", async () => {
    setCardLookup(null);
    await doubleClick("card");
    await fromFrame(true);
    expect(main).toHaveBeenCalledTimes(2);
    expect(card).not.toHaveBeenCalled();
  });
});
