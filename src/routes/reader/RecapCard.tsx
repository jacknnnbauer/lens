// 前情提要卡片：浮在正文顶上，不占版面、不挪动读到的位置。滚轮、触摸、按键、点任何地方就收起（由阅读页负责）。
// 免费内容总是有：上次读到的那段原文、最近的划线、精读本里前两章的摘要；设置里开了「续读时用 AI 写前情提要」才调用 AI。

import { useEffect, useMemo, useState } from "react";
import { tr } from "../../i18n";
import { bookDigestSummaries, bookRecapAi, type Recap } from "../../ipc/digest";
import { useAnnotations } from "../../stores/annotations";
import { useSettings } from "../../stores/settings";
import { recentHighlights, summariesBefore } from "./recap";
import styles from "./RecapCard.module.css";

const DAY = 86_400_000;

export function RecapCard({
  articleId,
  chapter,
  pos,
  previousOpen,
  title,
  lastText,
  onClose,
}: {
  articleId: number;
  chapter: number;
  pos: number;
  previousOpen: number;
  /** 读到的那一章（目录里的标题） */
  title: string;
  lastText: string | null;
  onClose: () => void;
}) {
  const useAi = useSettings((s) => s.settings?.ai?.recap ?? false);
  const [summaries, setSummaries] = useState<Array<{ title: string; summary: string }>>([]);
  const [ai, setAi] = useState<Recap | null>(null);
  const [aiState, setAiState] = useState<"idle" | "busy" | "error">("idle");
  const [aiError, setAiError] = useState("");
  const annotations = useAnnotations((s) => (s.articleId === articleId ? s.items : []));
  const highlights = useMemo(() => recentHighlights(annotations), [annotations]);
  const before = useMemo(() => summariesBefore(summaries, title), [summaries, title]);

  // 精读本：只读已经存下的结果，不花钱
  useEffect(() => {
    let alive = true;
    bookDigestSummaries(articleId).then(
      (s) => alive && setSummaries(s),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [articleId]);

  // AI 要点：设置里开了才调用；同一处只生成一次（后端按位置缓存）
  useEffect(() => {
    if (!useAi) return;
    let alive = true;
    setAiState("busy");
    bookRecapAi(articleId, chapter, pos).then(
      (r) => {
        if (!alive) return;
        setAi(r);
        setAiState("idle");
      },
      (e) => {
        if (!alive) return;
        setAiError(String(e));
        setAiState("error");
      },
    );
    return () => {
      alive = false;
    };
  }, [articleId, chapter, pos, useAi]);

  const days = Math.max(3, Math.floor((Date.now() - previousOpen) / DAY));

  return (
    <div className={styles.host}>
      <section className={styles.card} aria-label={tr("前情提要")} role="dialog" title={tr("点一下收起；往下读也会收起")} onClick={onClose}>
        <header>
          <h2>{tr("前情提要")}</h2>
          <span>{tr("{n} 天没读了", { n: days })}</span>
        </header>

        <p className={styles.where}>{tr("上次读到 {title}", { title })}</p>
        {lastText && <blockquote className={styles.last}>{lastText}</blockquote>}

        {aiState === "busy" && <p className={styles.faint}>{tr("AI 正在回顾前文…")}</p>}
        {aiState === "error" && <p className={styles.faint}>{aiError}</p>}
        {ai && (
          <>
            <ol className={styles.points}>
              {ai.points.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ol>
            {ai.people.length > 0 && (
              <ul className={styles.people} aria-label={tr("出场人物")}>
                {ai.people.map((p) => (
                  <li key={p.name}>
                    <strong lang="en">{p.name}</strong> {p.note}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        {!ai && before.length > 0 && (
          <div className={styles.digest}>
            {before.map((s) => (
              <p key={s.title}>
                <strong>{s.title}</strong> {s.summary}
              </p>
            ))}
          </div>
        )}

        {highlights.length > 0 && (
          <ul className={styles.marks} aria-label={tr("最近的划线")}>
            {highlights.map((h) => (
              <li key={h.id} data-color={h.color} lang="en">
                {h.quote}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
