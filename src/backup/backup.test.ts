import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { applyPrefs, backupName, collectPrefs, megabytes, when } from "./backup";

beforeAll(() => void vi.stubGlobal("document", { documentElement: {} }));
afterEach(() => setLang("zh"));
afterAll(() => void vi.unstubAllGlobals());

function store(init: Record<string, string>): Storage {
  const m = new Map(Object.entries(init));
  return {
    get length() {
      return m.size;
    },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
  };
}

describe("backup helpers", () => {
  it("only carries Lens's own preferences, both ways", () => {
    const prefs = collectPrefs(store({ "lens.reader.marks": "false", other: "x", "lens.quote.paper": '"rice"' }));
    expect(prefs).toEqual({ "lens.reader.marks": "false", "lens.quote.paper": '"rice"' });
    const to = store({ "lens.reader.marks": "true" });
    applyPrefs({ ...prefs, evil: "1" }, to);
    expect([to.getItem("lens.reader.marks"), to.getItem("evil")]).toEqual(["false", null]);
  });

  it("writes times the short way", () => {
    const now = new Date(2026, 11, 24, 20, 0);
    expect(when(new Date(2026, 11, 24, 9, 5).getTime(), now)).toBe("今天 09:05");
    expect(when(new Date(2026, 11, 3, 9, 5).getTime(), now)).toBe("12 月 3 日 09:05");
    expect(when(new Date(2025, 0, 2, 23, 0).getTime(), now)).toBe("2025 年 1 月 2 日 23:00");
    setLang("en");
    expect(when(new Date(2026, 11, 3, 9, 5).getTime(), now)).toBe("Dec 3 09:05");
  });

  it("names the file by local date and rounds sizes", () => {
    expect(backupName(new Date(2026, 0, 5, 0, 30))).toBe("Lens备份-2026-01-05.zip");
    expect([megabytes(10), megabytes(9.3 * 1024 * 1024), megabytes(1.5 * 1024 ** 3)]).toEqual(["1 MB", "9 MB", "1.5 GB"]);
  });
});
