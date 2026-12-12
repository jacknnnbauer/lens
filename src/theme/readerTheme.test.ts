import { describe, expect, it } from "vitest";
import { themeOverride } from "./themes";

describe("theme while reading", () => {
  it("uses_the_reading_theme_only_while_reading", () => {
    expect(themeOverride({ reading: true, readerTheme: "dark", immersive: null })).toBe("dark");
    expect(themeOverride({ reading: false, readerTheme: "dark", immersive: null })).toBeNull();
  });

  it("puts_the_reading_theme_before_the_immersive_one", () => {
    expect(themeOverride({ reading: true, readerTheme: "sepia", immersive: "midnight" })).toBe("sepia");
    expect(themeOverride({ reading: false, readerTheme: "sepia", immersive: "midnight" })).toBe("midnight");
  });

  it("follows_the_app_when_none_is_chosen", () => {
    expect(themeOverride({ reading: true, readerTheme: "", immersive: "midnight" })).toBe("midnight");
    expect(themeOverride({ reading: true, readerTheme: "", immersive: null })).toBeNull();
  });
});
