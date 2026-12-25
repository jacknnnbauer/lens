// 「关于」里自带字体和汉字数据的授权文本：点开才读。字体的多数只有第一行（版权人）不同，相同的正文只放一遍。

import { useState } from "react";
import { tr } from "../../i18n";
import styles from "./FontLicenses.module.css";

const HANZI = () => import("../../../src-tauri/data/HANZI-LICENSE?raw").then((m) => m.default);
const FILES = import.meta.glob<string>("../../assets/fonts/licenses/*.txt", { query: "?raw", import: "default" });

/** 各字体的版权行，加一份共同的正文 */
export function mergeLicenses(texts: string[]): string {
  const split = texts.map((t) => {
    const at = t.indexOf("\n");
    return { owner: t.slice(0, at).trim(), body: t.slice(at).trim() };
  });
  // 正文有出入的（多了保留字体名等）整份另放，不丢内容
  const body = split[0]?.body ?? "";
  const same = split.filter((s) => s.body === body);
  const other = split.filter((s) => s.body !== body);
  return [same.map((s) => s.owner).join("\n"), body, ...other.map((s) => `${s.owner}\n\n${s.body}`)].join("\n\n").trim();
}

export function FontLicenses() {
  const [text, setText] = useState("");
  const load = () => {
    if (!text) void Promise.all(Object.values(FILES).map((f) => f())).then(async (t) => setText(`${mergeLicenses(t)}\n\n${"=".repeat(72)}\n\n${await HANZI()}`));
  };
  return (
    <details className={styles.box} onToggle={(e) => e.currentTarget.open && load()}>
      <summary>{tr("字体和汉字数据的授权文本")}</summary>
      <pre tabIndex={0}>{text}</pre>
    </details>
  );
}
