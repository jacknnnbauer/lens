// 查词页的「拆解」卡片：输入了一整句外文时出现在「翻译」和「换个说法」之间。
// 和「换个说法」一样折叠着、点标题才用 DeepSeek 拆（拆解比翻译重）；拆过的句子直接显示缓存。
// 结果的样子和阅读器右栏的拆解一样（BreakdownView）。

import { useEffect, useState } from "react";
import { useStore } from "zustand";
import { tr } from "../i18n";
import { BreakdownView } from "../routes/reader/SentencePanel";
import { breakdownFit } from "../sentence/select";
import { createBreakdown } from "../stores/breakdown";
import { openSettingsAt } from "../stores/settingsTarget";
import shared from "./ExpressionCard.module.css";

export function BreakdownCard({ sentence }: { sentence: string }) {
  const [store] = useState(createBreakdown);
  const { status, result, error, show, run } = useStore(store);
  const text = sentence.trim();
  const long = breakdownFit(text) === "long";

  useEffect(() => {
    if (text && !long) void show(text);
  }, [text, long, show]);

  const open = !long && status === "idle" ? () => void run() : undefined;

  return (
    <section className={shared.card} aria-label={tr("拆解")} data-ui="card">
      <header className={shared.head}>
        <button type="button" className={shared.title} onClick={open} disabled={!open} aria-expanded={status !== "idle"}>
          {tr("拆解")}
          {status === "idle" && <span className={shared.sub}>{long ? tr("一次拆一两句效果最好") : tr("点开，用 AI 拆出主干、从句和难点")}</span>}
        </button>
      </header>

      {status === "loading" && !result && <div className={shared.skeleton} aria-busy="true" />}

      {result && (status === "done" || status === "loading") && (
        <div aria-busy={status === "loading" || undefined} style={status === "loading" ? { opacity: 0.55 } : undefined}>
          <BreakdownView sentence={text} result={result} onRedo={() => void run(true)} />
        </div>
      )}

      {status === "error" && (
        <p className={shared.error}>
          {error}{" "}
          <button type="button" className={shared.link} onClick={() => void run()}>
            {tr("重试")}
          </button>
        </p>
      )}

      {status === "nokey" && (
        <p className={shared.error}>
          {tr("要先配好 AI 服务（填 Key 或选本机模型）。")}{" "}
          <button type="button" className={shared.link} onClick={() => openSettingsAt("set-ai")}>
            {tr("去填写")}
          </button>
        </p>
      )}
    </section>
  );
}
