import { beforeEach, describe, expect, it, vi } from "vitest";
import type { UpdateInfo, UpdateProgress } from "../ipc/settings";

let progress: ((p: UpdateProgress) => void) | null = null;
let finish: { resolve: () => void; reject: (e: unknown) => void } | null = null;
let calls = 0;
vi.mock("../ipc/settings", () => ({
  installUpdate: vi.fn(
    (onProgress: (p: UpdateProgress) => void) =>
      new Promise<void>((resolve, reject) => {
        calls++;
        progress = onProgress;
        finish = { resolve, reject };
      }),
  ),
}));

const { useUpdater } = await import("./updater");
const s = () => useUpdater.getState();
const info = (over: Partial<UpdateInfo> = {}): UpdateInfo => ({
  current: "0.52.0",
  latest: "0.53.0",
  newer: true,
  url: "https://example.invalid/release",
  notes: null,
  canInstall: true,
  ...over,
});

beforeEach(() => {
  progress = null;
  finish = null;
  calls = 0;
  useUpdater.setState({ phase: { kind: "idle" }, dismissed: false });
});

describe("软件内更新", () => {
  it("offers only installable newer versions", () => {
    s().offer(info({ canInstall: false }));
    expect(s().phase.kind).toBe("idle");
    s().offer(info({ newer: false }));
    expect(s().phase.kind).toBe("idle");
    s().offer(info());
    expect(s().phase).toMatchObject({ kind: "available", info: { latest: "0.53.0" } });
  });

  it("reports download percent, then installing", () => {
    void s().install(info());
    expect(s().phase).toMatchObject({ kind: "downloading", version: "0.53.0", percent: null });
    progress!({ phase: "downloading", downloaded: 42, total: 100 });
    expect(s().phase).toMatchObject({ kind: "downloading", percent: 42 });
    progress!({ phase: "downloading", downloaded: 100, total: 100 });
    expect(s().phase).toMatchObject({ kind: "downloading", percent: 100 });
    progress!({ phase: "installing" });
    expect(s().phase).toMatchObject({ kind: "installing", version: "0.53.0" });
  });

  it("keeps the percent unknown when the size is unknown", () => {
    void s().install(info());
    progress!({ phase: "downloading", downloaded: 42, total: null });
    expect(s().phase).toMatchObject({ kind: "downloading", percent: null });
  });

  it("shows the error and lets the user retry", async () => {
    const p = s().install(info());
    finish!.reject("下载或安装失败：timeout");
    await p;
    expect(s().phase).toMatchObject({ kind: "error", message: "下载或安装失败：timeout", info: { latest: "0.53.0" } });
    void s().install(info());
    expect(calls).toBe(2);
    expect(s().phase.kind).toBe("downloading");
  });

  it("ignores a second click while downloading", () => {
    void s().install(info());
    void s().install(info());
    expect(calls).toBe(1);
  });

  it("dismissing hides the offer but not a running download", () => {
    s().offer(info());
    s().dismiss();
    expect(s().dismissed).toBe(true);
    void s().install(info());
    expect(s().dismissed).toBe(false);
  });
});
