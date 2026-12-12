// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useReader } from "../../stores/reader";
import { useRoute } from "../../stores/route";
import { useSettings } from "../../stores/settings";
import { setSide, toggleSide } from "./sides";

const updateLayout = vi.fn();
let width = 1200;

beforeEach(() => {
  updateLayout.mockClear();
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: width <= Number(/max-width: (\d+)px/.exec(q)?.[1]) }));
  useSettings.setState({ settings: { layout: { showNav: true, showContext: true } } as never, updateLayout });
  useRoute.setState({ page: "reader" });
  useReader.setState({ openId: 1, peekNav: false, peekContext: false });
});

describe("side columns while reading", () => {
  it("wide window: changes the layout setting", () => {
    width = 1200;
    toggleSide("nav");
    expect(updateLayout).toHaveBeenCalledWith({ showNav: false });
  });

  it("narrow window: only floats over the page, the setting stays", () => {
    width = 700;
    toggleSide("nav");
    setSide("context", true);
    expect(updateLayout).not.toHaveBeenCalled();
    expect(useReader.getState()).toMatchObject({ peekNav: true, peekContext: true });
    toggleSide("nav");
    expect(useReader.getState().peekNav).toBe(false);
  });

  it("in between only the right column floats", () => {
    width = 900;
    toggleSide("nav");
    toggleSide("context");
    expect(updateLayout).toHaveBeenCalledWith({ showNav: false });
    expect(useReader.getState()).toMatchObject({ peekNav: false, peekContext: true });
  });

  it("other pages keep using the setting", () => {
    width = 700;
    useReader.setState({ openId: null });
    toggleSide("nav");
    expect(updateLayout).toHaveBeenCalledWith({ showNav: false });
  });
});
