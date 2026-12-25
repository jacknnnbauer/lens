// 设置 › 查词与取词 › 自动收藏：阅读页点词是否收藏。和 Aa 面板里的是同一个开关，记在本机。

import { useState } from "react";
import { AUTO_SAVE_PREF, readFlag, writePref } from "../reader/prefs";
import { Toggle } from "./rows";

export function ReadingAutoSave() {
  const [on, setOn] = useState(() => readFlag(AUTO_SAVE_PREF));
  return (
    <Toggle
      label="阅读时点词加入生词本"
      hint="点词查到后，连同所在句子收进生词本；你词汇量以内的词只查不收"
      checked={on}
      onChange={(v) => {
        setOn(v);
        writePref(AUTO_SAVE_PREF, v);
      }}
    />
  );
}
