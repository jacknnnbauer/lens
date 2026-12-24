import { expect, it } from "vitest";
import { colorName, renameColor } from "./colorNames";

it("uses the name given to a colour, else the colour itself", () => {
  expect(colorName("yellow", { yellow: "好句" })).toBe("好句");
  expect(colorName("pink", { yellow: "好句" })).toBe("粉色");
  expect(colorName("pink", undefined)).toBe("粉色");
});

it("an empty name takes the name away; long ones are cut", () => {
  expect(renameColor({ yellow: "好句", pink: "没看懂" }, "yellow", "  ")).toEqual({ yellow: "", pink: "没看懂" });
  expect(colorName("yellow", { yellow: "" })).toBe("黄色");
  expect(renameColor({}, "blue", " 写作  可以用 ")).toEqual({ blue: "写作 可以用" });
  expect(renameColor({}, "blue", "长".repeat(40)).blue).toHaveLength(16);
});
