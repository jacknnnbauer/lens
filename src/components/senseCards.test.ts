import { describe, expect, it } from "vitest";
import { senseCards } from "./senseCards";
import type { Card } from "../stores/lookup";

const card = (id: string, source: Card["source"], status: Card["status"] = "hit"): Card => ({
  id,
  name: id,
  source,
  status,
  entries: [],
  error: null,
  ms: null,
  cachedAt: null,
  stale: false,
  webUrl: null,
});

describe("senseCards", () => {
  it("义项只从命中的词典里取，AI 例句不算释义", () => {
    const got = senseCards([card("a", "local"), card("b", "ai"), card("c", "api"), card("d", "local", "miss")]);
    expect(got.map((c) => c.id)).toEqual(["a", "c"]);
  });
});
