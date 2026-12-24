import { describe, expect, it } from "vitest";
import { worthSaving } from "./autoSave";
import type { ScanResult, ScanStatus } from "../../ipc/scan";

const scan = (total: number, status?: ScanStatus) => ({ total, words: status ? [{ status }] : [] }) as unknown as ScanResult;

describe("worthSaving", () => {
  it("a word within the reader's vocabulary is looked up but not collected", () => {
    expect(worthSaving("the", scan(1))).toBe(false);
  });

  it("nor is one the reader has marked as known", () => {
    expect(worthSaving("obstinate", scan(1, "known"))).toBe(false);
  });

  it("new words are collected, and saved ones get the new sentence", () => {
    expect(worthSaving("obstinate", scan(1, "new"))).toBe(true);
    expect(worthSaving("obstinate", scan(1, "saved"))).toBe(true);
  });

  it("phrases, hyphenated words and words missing from the list are always collected", () => {
    expect(worthSaving("take off", scan(2))).toBe(true);
    expect(worthSaving("well-known", scan(2))).toBe(true);
    expect(worthSaving("Baggins", scan(0))).toBe(true);
  });
});
