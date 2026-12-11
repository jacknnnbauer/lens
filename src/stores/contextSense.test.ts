import { beforeEach, describe, expect, it } from "vitest";
import { briefFor, useContextSense } from "./contextSense";

describe("contextSense store", () => {
  beforeEach(() => useContextSense.getState().clear());

  it("a picked sense wins over AI, AI wins over the local guess", () => {
    const s = useContextSense.getState();
    s.publish("反常的", "auto");
    expect(useContextSense.getState().sense).toBe("反常的");
    s.publish("不寻常的", "ai");
    expect(useContextSense.getState().sense).toBe("不寻常的");
    s.publish("偏僻的", "auto");
    expect(useContextSense.getState().sense).toBe("不寻常的");
    s.publish("偏僻的", "pick");
    s.publish("别的", "ai");
    expect(useContextSense.getState()).toMatchObject({ sense: "偏僻的", source: "pick" });
  });

  it("clear forgets the sentence's sense", () => {
    useContextSense.getState().publish("x", "pick");
    useContextSense.getState().clear();
    expect(useContextSense.getState().sense).toBeNull();
  });
});

describe("briefFor", () => {
  it("uses the sense, cut to the brief length", () => {
    expect(briefFor("反常的", "偏僻的")).toBe("反常的");
    expect(briefFor("a".repeat(100), "x")).toBe(`${"a".repeat(80)}…`);
  });
  it("falls back to the dictionary brief", () => {
    expect(briefFor(null, "偏僻的")).toBe("偏僻的");
  });
});
