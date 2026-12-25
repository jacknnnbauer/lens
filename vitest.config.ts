import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    // 样式表默认一律当空的；主题目录的要读到内容（fonts.css、tokens.css）
    css: { include: [/src\/theme\/.*\.css/] },
  },
});
