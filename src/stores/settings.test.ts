import { describe, expect, it, vi } from "vitest";

// 后端：setSettings 要等测试手动放行，模拟写盘慢
const backend = { ai: { service: "deepseek" } } as Record<string, Record<string, unknown>>;
const release: Array<() => void> = [];
vi.mock("../ipc/settings", () => ({
  getSettings: vi.fn(async () => structuredClone(backend)),
  setSettings: vi.fn(
    (patch: Record<string, Record<string, unknown>>) =>
      new Promise((res) =>
        release.push(() => {
          for (const [k, v] of Object.entries(patch)) backend[k] = { ...backend[k], ...v };
          res(structuredClone(backend));
        }),
      ),
  ),
}));

const { useSettings } = await import("./settings");
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("settings store saved()", () => {
  it("resolves only after pending changes have reached the backend", async () => {
    await useSettings.getState().load();
    useSettings.getState().update({ ai: { service: "custom" } } as never);
    let done = false;
    const p = useSettings.getState().saved().then(() => (done = true));
    await tick();
    expect(done).toBe(false);
    release.shift()?.();
    await p;
    expect(backend.ai.service).toBe("custom");
  });

  it("waits for a save that is already in flight", async () => {
    useSettings.getState().update({ ai: { service: "ollama" } } as never);
    const first = useSettings.getState().saved();
    await tick();
    // 第一次保存还在写，再要 saved()：也得等它写完
    let done = false;
    const second = useSettings.getState().saved().then(() => (done = true));
    await tick();
    expect(done).toBe(false);
    release.shift()?.();
    await Promise.all([first, second]);
    expect(backend.ai.service).toBe("ollama");
  });
});
