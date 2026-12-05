import type { Example } from "../ipc/ai";

/** 复制 AI 双语例句：每句英文一行、中文一行，句与句之间空一行 */
export function examplesText(examples: Example[]): string {
  return examples
    .map((x) => [x.en.trim(), x.zh.trim()].filter(Boolean).join("\n"))
    .filter(Boolean)
    .join("\n\n");
}
