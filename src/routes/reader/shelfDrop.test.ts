import { describe, expect, it } from "vitest";
import { dropOf } from "./shelfDrop";

const loose = { id: 1, groupId: null };
const member = { id: 2, groupId: 7 };

describe("dropOf", () => {
  it("a loose book: onto a book, a group or an open group", () => {
    expect(dropOf(loose, "book:5")).toEqual({ kind: "book", id: 5 });
    expect(dropOf(loose, "group:7")).toEqual({ kind: "group", id: 7 });
    expect(dropOf(loose, "panel:7")).toEqual({ kind: "group", id: 7 });
    expect(dropOf(loose, "book:1")).toBeNull();
    expect(dropOf(loose, null)).toBeNull();
  });

  it("a book in a group: stays inside, leaves outside", () => {
    expect(dropOf(member, "panel:7")).toBeNull();
    expect(dropOf(member, "group:7")).toBeNull();
    expect(dropOf(member, null)).toEqual({ kind: "out" });
    expect(dropOf(member, "group:9")).toEqual({ kind: "group", id: 9 });
    expect(dropOf(member, "book:5")).toEqual({ kind: "book", id: 5 });
  });
});
