import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { ContextRow } from "../../ipc/history";
import { Sentence } from "./Sentence";

const shown = (sentence: string) => renderToStaticMarkup(<Sentence ctx={{ sentence, hlStart: 0, hlEnd: 0 } as ContextRow} />).replace("<mark></mark>", "");

it("quotes the sentence once, whether or not it brings its own quotes", () => {
  expect(shown("It was dark.")).toBe("“It was dark.”");
  expect(shown("“Come in.”")).toBe("“Come in.”");
  expect(shown("“Very well; I hope so.")).toBe("“Very well; I hope so.”");
  expect(shown("let me go.”")).toBe("“let me go.”");
});
