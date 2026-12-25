// AI 服务（和 Rust 的 ai::PRESETS 一一对应；地址以 Rust 为准，这里只管界面上的名字、默认模型和提示）。

import { tr } from "../i18n";
import { useSettings } from "../stores/settings";

export interface AiService {
  id: string;
  /** 中文名；英文界面用 tr() 翻 */
  name: string;
  /** 默认模型；空 = 要自己填 */
  model: string;
  /** 要不要 API Key（本机服务不要） */
  needsKey: boolean;
  /** 设置页地址那一行显示的地址（自定义为空，要自己填） */
  baseUrl: string;
  /** 设置页 Key 一行的说明 */
  hint: string;
  /** 有不花钱的用法（下拉框里标「免费」） */
  free?: boolean;
}

export const SERVICES: AiService[] = [
  { id: "deepseek", name: "DeepSeek", model: "deepseek-flash", needsKey: true, baseUrl: "https://api.deepseek.com", hint: "在 platform.deepseek.com 创建；按用量计费，便宜" },
  { id: "openrouter", free: true, name: "OpenRouter", model: "openrouter/free", needsKey: true, baseUrl: "https://openrouter.ai/api/v1", hint: "在 openrouter.ai 注册后创建 Key。openrouter/free 随机挑一个免费模型，不花钱，但每天次数有限、质量时好时坏" },
  { id: "siliconflow", free: true, name: "硅基流动", model: "Qwen/Qwen3-8B", needsKey: true, baseUrl: "https://api.siliconflow.cn/v1", hint: "在 cloud.siliconflow.cn 创建 Key；部分小模型免费" },
  { id: "ollama", free: true, name: "Ollama", model: "qwen3:8b", needsKey: false, baseUrl: "http://localhost:11434/v1", hint: "本机运行，离线、免费，不要 Key。先装 Ollama 并下载模型（如 ollama pull qwen3:8b）" },
  { id: "lmstudio", free: true, name: "LM Studio", model: "", needsKey: false, baseUrl: "http://localhost:1234/v1", hint: "本机运行，离线、免费，不要 Key。在 LM Studio 里加载模型并打开本地服务，模型名照它显示的填" },
  { id: "custom", name: "自定义服务", model: "", needsKey: false, baseUrl: "", hint: "任何 OpenAI 兼容的服务（Kimi、智谱、通义等）：填地址（到 /v1 为止）、模型名，需要时填 Key" },
];

export function findService(id: string | undefined): AiService {
  return SERVICES.find((s) => s.id === id) ?? SERVICES[0];
}

/** 当前 AI 服务的名字（界面提示用） */
export function aiServiceName(ai: { service?: string } | undefined): string {
  return tr(findService(ai?.service).name);
}

type TranslatePrefs = { service?: string; baseUrl?: string; translateService?: string; translateBaseUrl?: string } | undefined;

/** 整句翻译实际用的服务：名字，以及是不是本机的（第一次要等模型读进内存） */
export function translateServiceOf(ai: TranslatePrefs): { name: string; local: boolean } {
  const own = !!ai?.translateService;
  const s = findService(own ? ai?.translateService : ai?.service);
  const url = s.id === "custom" ? ((own ? ai?.translateBaseUrl : ai?.baseUrl) ?? "") : s.baseUrl;
  return { name: tr(s.name), local: /\/\/(localhost|127\.0\.0\.1|\[::1\])/.test(url) };
}

export function useAiName(): string {
  return aiServiceName(useSettings((s) => s.settings?.ai));
}

/** 非 React 代码里用：当前服务名 */
export function currentAiName(): string {
  return aiServiceName(useSettings.getState().settings?.ai);
}
