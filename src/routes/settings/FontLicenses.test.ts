import { describe, expect, it } from "vitest";
import { mergeLicenses } from "./FontLicenses";

const texts = Object.values(import.meta.glob<string>("../../assets/fonts/licenses/*.txt", { eager: true, query: "?raw", import: "default" }));

describe("font licences", () => {
  it("keeps_every_copyright_line_and_every_distinct_text", () => {
    expect(texts).toHaveLength(10);
    const out = mergeLicenses(texts);
    for (const t of texts) for (const line of t.split("\n")) expect(out).toContain(line.trim());
    expect(out.length).toBeLessThan(texts.join("").length);
  });
});
