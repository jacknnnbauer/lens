// 收藏当前词（Ctrl+S）：主窗口与弹窗共用。简释取首个命中词典的摘要（去掉开头的词头）。

import { useEffect, useState } from "react";
import { saveWord, setContextSense, wordId } from "../ipc/words";
import { briefFor, useContextSense } from "./contextSense";
import type { Card } from "./lookup";
import { toast } from "./toast";
import { tr } from "../i18n";
import { useSettings } from "./settings";

const BRIEF_CHARS = 80;

/** 词频、搭配类词典（COCA 词频表之类）：摘要是数字和搭配词，不适合当简释（与 Rust 的 is_reference_dict 一致） */
export function isReferenceDict(name: string): boolean {
  const n = name.toLowerCase();
  return ["coca", "colloc", "搭配", "词频", "frequen", "同义", "thesaurus", "词根"].some((k) => n.includes(k));
}

/** 摘要像不像释义：字母和汉字至少占四成（排除「v 11677 1278150678 n 1572…」这种词频数字） */
export function looksLikeGloss(s: string): boolean {
  const chars = [...s.replace(/\s/g, "")];
  if (chars.length === 0) return false;
  const words = chars.filter((c) => /[\p{L}]/u.test(c)).length;
  return words / chars.length >= 0.4;
}

/** 一句话释义：取第一本像样的命中词典（跳过词频、搭配类）的摘要，去掉开头重复的词头，截到 BRIEF_CHARS。 */
export function briefOf(cards: Card[], word: string): string | null {
  const summary = cards
    .filter((c) => c.status === "hit" && !isReferenceDict(c.name))
    .map((c) => c.entries[0]?.summary ?? "")
    .find((s) => looksLikeGloss(s));
  if (!summary) return null;
  let s = summary.replace(/…$/, "").trim();
  const lower = s.toLowerCase();
  const w = word.toLowerCase();
  if (w && lower.startsWith(w)) s = s.slice(w.length).trim();
  s = s.replace(/^[\s·:：,，;；-]+/, "");
  return s.length > BRIEF_CHARS ? `${s.slice(0, BRIEF_CHARS)}…` : s || null;
}

/**
 * 能不能收藏：有词典查到；或者设置里允许「查不到也收藏」（自由词组 first year 之类）且已查完，
 * 这时没有简释，用户在生词本里自己写。
 */
export function canSave(cards: Card[], saveUnmatched: boolean): boolean {
  if (cards.some((c) => c.status === "hit")) return true;
  return saveUnmatched && !cards.some((c) => c.status === "pending");
}

/** 当前查询词的收藏状态与收藏动作。 */
export function useSaveWord(query: string | undefined, cards: Card[], contextId: number | null = null) {
  const [savedId, setSavedId] = useState<number | null>(null);
  const saveUnmatched = useSettings((s) => s.settings?.wordbook?.saveUnmatched) ?? true;
  const enabled = !!query && canSave(cards, saveUnmatched);

  useEffect(() => {
    setSavedId(null);
    if (!query) return;
    let alive = true;
    wordId(query).then((id) => alive && setSavedId(id), () => undefined);
    return () => {
      alive = false;
    };
  }, [query]);

  // 收藏后在「当前语境」里换了意思（点了备选或让 AI 判断）：这次收进去的那条语境跟着改
  const sense = useContextSense((s) => s.sense);
  const source = useContextSense((s) => s.source);
  const [linked, setLinked] = useState<number | null>(null);
  useEffect(() => setLinked(null), [query]);
  useEffect(() => {
    if (savedId === null || linked === null || linked !== contextId || !sense || source === "auto") return;
    setContextSense(savedId, contextId, sense).then(
      () => toast(tr("这句里的意思改为：{sense}", { sense })),
      () => undefined,
    );
    // 只在意思变了时同步
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sense, source]);

  const save = async () => {
    if (!query || !enabled) return;
    try {
      const id = await saveWord(query, { brief: briefFor(sense, briefOf(cards, query)), contextId, sense, sensePicked: source !== "auto" });
      const already = savedId !== null;
      setSavedId(id);
      setLinked(contextId);
      toast(already ? tr("「{q}」已在生词本，已追加语境", { q: query }) : tr("已收藏「{q}」", { q: query }), tr("生词本 Ctrl+B"));
    } catch (e) {
      toast(tr("收藏失败：{error}", { error: String(e) }));
    }
  };

  return { saved: savedId !== null, save, enabled };
}
