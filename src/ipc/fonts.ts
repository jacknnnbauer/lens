// 这台电脑上装好的字体（Rust：fonts.rs）。

import { invoke } from "@tauri-apps/api/core";

let list: Promise<string[]> | null = null;

/** 按名字排好；开着软件时只问一次 */
export function installedFonts(): Promise<string[]> {
  list ??= invoke<string[]>("fonts_installed").catch((e) => {
    list = null;
    throw e;
  });
  return list;
}
