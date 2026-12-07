import { describe, expect, it } from "vitest";
import { titleBarFlags, titleBarStyle } from "./titleBarStyle";

describe("titleBarStyle", () => {
  it("reads old settings files as merged + filled", () => {
    expect(titleBarStyle(undefined)).toBe("fill");
    expect(titleBarStyle({ mergeTitleBar: true })).toBe("fill");
  });

  it("keeps the classic title bar for people who turned merging off", () => {
    expect(titleBarStyle({ mergeTitleBar: false })).toBe("classic");
    expect(titleBarStyle({ mergeTitleBar: false, fillTop: true })).toBe("classic");
  });

  it("distinguishes merged from merged + filled", () => {
    expect(titleBarStyle({ mergeTitleBar: true, fillTop: false })).toBe("merged");
    expect(titleBarStyle({ mergeTitleBar: true, fillTop: true })).toBe("fill");
  });

  it("round-trips every style through the stored flags", () => {
    for (const s of ["classic", "merged", "fill"] as const) {
      expect(titleBarStyle({ fillTop: true, ...titleBarFlags(s) })).toBe(s);
      expect(titleBarStyle({ fillTop: false, ...titleBarFlags(s) })).toBe(s);
    }
  });
});
