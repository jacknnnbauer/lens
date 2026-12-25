// 整句翻译卡片：查词页（输入了一整句外文）、小窗（划词所在的句子）、阅读器（选中的句子）共用。
// 设置 › AI 服务 里开了自动翻译就直接翻，否则折叠着、点标题才翻；翻过的句子总是直接显示（不花钱）。

import { useEffect, useState } from "react";
import { useStore } from "zustand";
import { translateServiceOf } from "../ai/services";
import { tr } from "../i18n";
import { createTranslate } from "../stores/translate";
import { useSettings } from "../stores/settings";
import { toast } from "../stores/toast";
import { CopyIcon } from "./CopyMenu";
import { openSettingsAt } from "../stores/settingsTarget";
import { footText } from "./ExpressionCard";
import shared from "./ExpressionCard.module.css";
import styles from "./TranslateCard.module.css";

interface Props {
  sentence: string;
  before?: string | null;
  after?: string | null;
  /** 不跟设置走：阅读器里点了「翻译」就总是翻 */
  auto?: boolean;
  /** 小窗里没有设置页，只提示去主窗口填 Key */
  inPopup?: boolean;
}

export function TranslateCard({ sentence, before = null, after = null, auto, inPopup = false }: Props) {
  const [store] = useState(createTranslate);
  const { status, result, error, show, run } = useStore(store);
  const autoSetting = useSettings((s) => s.settings?.ai?.translateAuto) ?? true;
  const ai = useSettings((s) => s.settings?.ai);
  const service = translateServiceOf(ai);
  const go = auto ?? autoSetting;
  const text = sentence.trim();

  useEffect(() => {
    if (text) void show({ sentence: text, before, after }, go);
  }, [text, before, after, go, show]);

  const copy = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.zh);
      toast(tr("已复制"));
    } catch (e) {
      toast(String(e));
    }
  };

  const open = status === "idle" ? () => void run() : undefined;

  return (
    <section className={shared.card} aria-label={tr("翻译")} data-ui="card">
      <header className={shared.head}>
        <button type="button" className={shared.title} onClick={open} disabled={!open} aria-expanded={status !== "idle"}>
          {tr("翻译")}
          {status === "idle" && <span className={shared.sub}>{tr("点开，用 AI 翻成中文")}</span>}
        </button>
        {status === "done" && (
          <button type="button" className={styles.copy} aria-label={tr("复制译文")} title={tr("复制译文")} onClick={() => void copy()}>
            <CopyIcon />
          </button>
        )}
      </header>

      {status === "loading" && !result && (
        <>
          <div className={shared.skeleton} aria-busy="true" />
          {service.local && <p className={styles.wait}>{tr("本机模型第一次较慢")}</p>}
        </>
      )}

      {(status === "done" || (status === "loading" && result)) && result && (
        <>
          <p className={styles.zh} aria-busy={status === "loading" || undefined}>
            {result.zh}
          </p>
          <footer className={shared.foot}>
            <span>{footText(result, service.name)}</span>
            <button type="button" className={shared.link} disabled={status === "loading"} onClick={() => void run(true)}>
              {tr("重新翻译")}
            </button>
          </footer>
        </>
      )}

      {status === "error" && (
        <p className={shared.error}>
          {error}{" "}
          <button type="button" className={shared.link} onClick={() => void run()}>
            {tr("重试")}
          </button>
        </p>
      )}

      {status === "nokey" &&
        (inPopup ? (
          <p className={shared.error}>{ai?.translateService ? tr("要先在主窗口的 设置 › AI 服务 里配好「翻译用」这一项。") : tr("要先在主窗口的 设置 › AI 服务 里配好 AI 服务。")}</p>
        ) : (
          <p className={shared.error}>
            {ai?.translateService ? tr("「翻译用」的服务还没配好。") : tr("要先配好 AI 服务（填 Key 或选本机模型）。")}{" "}
            <button type="button" className={shared.link} onClick={() => openSettingsAt(ai?.translateService ? "set-translate" : "set-ai")}>
              {tr("去填写")}
            </button>
          </p>
        ))}
    </section>
  );
}
