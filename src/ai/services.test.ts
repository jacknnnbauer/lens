import { describe, expect, it } from "vitest";
import { aiServiceName, findService, SERVICES } from "./services";

describe("AI 服务", () => {
  it("和 Rust 的 ai::PRESETS 同样的六家，DeepSeek 排第一", () => {
    expect(SERVICES.map((s) => s.id)).toEqual(["deepseek", "openrouter", "siliconflow", "ollama", "lmstudio", "custom"]);
    expect(findService("openrouter").model).toBe("openrouter/free");
  });
  it("不认识的、没设置的都按 DeepSeek", () => {
    expect(findService(undefined).id).toBe("deepseek");
    expect(findService("gone").id).toBe("deepseek");
    expect(aiServiceName(undefined)).toBe("DeepSeek");
    expect(aiServiceName({ service: "ollama" })).toBe("Ollama");
  });
});
