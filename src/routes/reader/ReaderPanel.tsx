// 阅读时的右栏：释义 / 生词 / 拆解三页。渲染在主窗口右侧栏里。

import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { useEffect, useMemo, useState } from "react";
import { DictCard } from "../../components/DictCard";
import { wordGlosses, type WordGloss } from "../../ipc/lookup";
import { clearKnownWords, importKnownWords, saveScannedWords, setKnownWords, type ScanResult, type ScanStatus, type ScanWord } from "../../ipc/scan";
import { wordId } from "../../ipc/words";
import { copyCard, DEFAULT_COPY, FORMAT_NAME } from "../../copy/copy";
import type { CopyFormat } from "../../copy/convert";
import { useLookup } from "../../stores/lookup";
import { useRoute } from "../../stores/route";
import { useSentences } from "../../stores/sentences";
import { useSettings } from "../../stores/settings";
import { toast } from "../../stores/toast";
import { syncVocab } from "../../stores/vocabSync";
import { SentencePanel } from "./SentencePanel";
import styles from "./ReaderPage.module.css";
import { tr } from "../../i18n";

const GLOSS_BATCH = 80;

export type PanelTab = "dict" | "words" | "sentence";

export interface Picked {
  word: string;
  contextId: number | null;
  /** 点到的词在扫描里的原形（depleted → deplete）；拖选的短语、手动改过的词没有 */
  lemma?: string | null;
  at: number;
}

interface Props {
  tab: PanelTab;
  onTab: (t: PanelTab) => void;
  scan: ScanResult | null;
  title: string;
  articleId: number | undefined;
  picked: Picked | null;
  autoSave: boolean;
  savedWords: Set<string>;
  onSave: (p: Picked) => void;
  onLookup: (w: string) => void;
  onRequery: (w: string) => void;
  onLocate: (lemma: string) => void;
  onChanged: () => void;
  onError: (e: string) => void;
}

export function ReaderPanel({ tab, onTab, scan, title, articleId, picked, autoSave, savedWords, onSave, onLookup, onRequery, onLocate, onChanged, onError }: Props) {
  const sentences = useSentences((s) => s.items.length);
  const tabs: [PanelTab, string][] = [
    ["dict", tr("释义")],
    ["words", `${tr("生词")} ${scan ? scan.words.filter((w) => w.status === "new").length : ""}`],
    ["sentence", `${tr("拆解")} ${sentences || ""}`],
  ];
  return (
    <section className={styles.panel} aria-label={tr("释义与生词")}>
      <div role="tablist" aria-label={tr("右侧栏")} className={styles.segmented}>
        {tabs.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} aria-pressed={tab === id} onClick={() => onTab(id)}>
            {label}
          </button>
        ))}
      </div>
      {tab === "sentence" ? (
        <SentencePanel />
      ) : tab === "dict" ? (
        <DictPanel picked={picked} autoSave={autoSave} savedWords={savedWords} onSave={onSave} onLookup={onLookup} onRequery={onRequery} />
      ) : (
        <WordsPanel scan={scan} title={title} articleId={articleId} onLocate={onLocate} onLookup={onLookup} onChanged={onChanged} onError={onError} />
      )}
    </section>
  );
}

// ── 右侧栏：释义 ──

function DictPanel({
  picked,
  autoSave,
  savedWords,
  onSave,
  onLookup,
  onRequery,
}: {
  picked: Picked | null;
  autoSave: boolean;
  savedWords: Set<string>;
  onSave: (p: Picked) => void;
  onLookup: (w: string) => void;
  onRequery: (w: string) => void;
}) {
  const { handle, cards, done } = useLookup();
  const copyCfg = useSettings((s) => s.settings?.copy) ?? DEFAULT_COPY;
  const updateSettings = useSettings((s) => s.update);
  const [gloss, setGloss] = useState<WordGloss | null>(null);
  const [inBook, setInBook] = useState(false);
  const word = handle?.query.trim() ?? "";
  // 词头可以直接改：改完回车重新查
  const [q, setQ] = useState(word);
  useEffect(() => setQ(word), [word]);
  const submitQuery = () => {
    const t = q.trim();
    if (t && t !== word) onRequery(t);
  };

  useEffect(() => {
    setGloss(null);
    setInBook(false);
    if (!word) return;
    let alive = true;
    wordGlosses([word]).then((g) => alive && setGloss(g[0] ?? null), () => undefined);
    wordId(word).then((id) => alive && setInBook(id !== null), () => undefined);
    return () => {
      alive = false;
    };
  }, [word, savedWords]);

  if (!picked || !handle) {
    return <p className={styles.empty}>{tr("点文章里的词，释义显示在这里。")}</p>;
  }
  // 词典的内容和顺序跟查词页一样，按当前场景配置组（设置 › 词典里调）
  const hits = cards.filter((c) => c.status === "hit" || c.status === "pending");
  const isPicked = picked.word === word;

  return (
    <div className={styles.dictPanel}>
      <div className={styles.dictHead}>
        <form
          className={styles.queryForm}
          onSubmit={(e) => {
            e.preventDefault();
            submitQuery();
          }}
        >
          <input
            className={styles.queryInput}
            value={q}
            size={Math.max(4, q.length + 1)}
            spellCheck={false}
            aria-label={tr("查的词（可以改，回车重新查）")}
            title={tr("可以改，回车重新查")}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              // 回车直接在这里处理：不依赖表单的隐式提交（别处的全局按键处理可能先拦下）
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submitQuery();
              } else if (e.key === "Escape") setQ(word);
            }}
          />
        </form>
        {gloss?.pos && <span className={styles.pos}>{gloss.pos}</span>}
        {picked.lemma && isPicked && picked.lemma !== word.toLowerCase() && (
          <button type="button" className={styles.lemmaBtn} onClick={() => onRequery(picked.lemma ?? word)} title={tr("查这个词的原形")}>
            {tr("查原形 {w}", { w: picked.lemma })}
          </button>
        )}
        <span className={styles.barSpacer} />
        {inBook ? (
          <span className={styles.savedTag}>{tr("已在生词本")}</span>
        ) : (
          <button type="button" className={styles.primarySmall} disabled={!done || hits.length === 0} onClick={() => onSave(isPicked ? picked : { word, contextId: null, at: Date.now() })}>
            {tr("收藏")}
          </button>
        )}
        <button type="button" className={styles.link} onClick={() => useRoute.getState().go("lookup")}>
          {tr("在查词页打开")}
        </button>
      </div>
      {gloss?.gloss && <p className={styles.glossLine}>{gloss.gloss}</p>}
      {!autoSave && isPicked && picked.contextId !== null && !inBook && <p className={styles.faint}>{tr("收藏时会带上这句原文。")}</p>}
      {done && hits.length === 0 && <p className={styles.empty}>{tr("本地词典里没有「{q}」", { q: word })}</p>}
      <div className={styles.cards}>
        {hits.map((c) => (
          <DictCard
            key={c.id}
            card={c}
            onEntry={onLookup}
            onToggleKeyDown={() => undefined}
            copyFormat={copyCfg.defaultFormat}
            onCopy={(f) => void copyCard(c, f, copyCfg)}
            onSetDefaultFormat={(f: CopyFormat) => {
              updateSettings({ copy: { defaultFormat: f } });
              toast(tr("默认复制格式：{format}", { format: tr(FORMAT_NAME[f]) }));
            }}
            onQueryOnline={(force) => void useLookup.getState().queryOnline(c.id, force)}
          />
        ))}
      </div>
    </div>
  );
}

// ── 右侧栏：生词 ──

function WordsPanel({
  scan,
  title,
  articleId,
  onLocate,
  onLookup,
  onChanged,
  onError,
}: {
  scan: ScanResult | null;
  title: string;
  articleId: number | undefined;
  onLocate: (lemma: string) => void;
  onLookup: (w: string) => void;
  onChanged: () => void;
  onError: (e: string) => void;
}) {
  const [group, setGroup] = useState<ScanStatus>("new");
  const [sort, setSort] = useState<"order" | "rank">("order");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [glosses, setGlosses] = useState<Map<string, WordGloss>>(new Map());

  useEffect(() => {
    setPicked(new Set((scan?.words ?? []).filter((w) => w.status === "new").map((w) => w.lemma)));
  }, [scan]);

  useEffect(() => {
    if (!scan) return;
    let alive = true;
    const need = scan.words.map((w) => w.lemma).filter((l) => !glosses.has(l));
    void (async () => {
      for (let i = 0; i < need.length; i += GLOSS_BATCH) {
        const batch = await wordGlosses(need.slice(i, i + GLOSS_BATCH)).catch(() => []);
        if (!alive) return;
        setGlosses((prev) => {
          const next = new Map(prev);
          for (const g of batch) next.set(g.word, g);
          return next;
        });
      }
    })();
    return () => {
      alive = false;
    };
    // glosses 不进依赖：只在扫描结果变化时补取
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scan]);

  const counts = useMemo(() => {
    const c = { new: 0, saved: 0, known: 0 };
    for (const w of scan?.words ?? []) c[w.status] += 1;
    return c;
  }, [scan]);

  const shown = useMemo(() => {
    const list = (scan?.words ?? []).filter((w) => w.status === group);
    return sort === "rank" ? [...list].sort((a, b) => (b.rank ?? 1e9) - (a.rank ?? 1e9)) : list;
  }, [scan, group, sort]);

  // hook 都要写在这个提前 return 之前：扫描中→扫描完多出一个 hook，React 报 #310「界面出错」
  const [confirmClear, setConfirmClear] = useState(false);

  if (!scan) return <p className={styles.empty}>{tr("扫描中…")}</p>;

  const pickedNew = shown.filter((w) => picked.has(w.lemma));

  const markKnown = async (lemmas: string[], known: boolean) => {
    try {
      await setKnownWords(lemmas, known);
      void syncVocab();
      onChanged();
    } catch (e) {
      onError(String(e));
    }
  };

  // 导入用户认识的词表：都标成「认识」，生词标得更准
  const importKnown = async () => {
    const path = await openDialog({
      multiple: false,
      title: tr("选择认识的词表"),
      filters: [{ name: tr("词表"), extensions: ["txt", "csv", "tsv", "md"] }],
    });
    if (typeof path !== "string") return;
    try {
      const r = await importKnownWords(path);
      toast(tr("认出 {found} 个词，新增 {added} 个「认识」（共 {total} 个）", { found: r.found, added: r.added, total: r.total }));
      onChanged();
    } catch (e) {
      onError(String(e));
    }
  };
  const clearKnown = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setConfirmClear(false);
    try {
      await clearKnownWords();
      toast(tr("已清空「认识」的词"));
      onChanged();
    } catch (e) {
      onError(String(e));
    }
  };

  const savePicked = async (words: ScanWord[]) => {
    try {
      const n = await saveScannedWords(
        words.map((w) => ({
          lemma: w.lemma,
          surface: w.forms[0] ?? w.lemma,
          sentence: w.sentence,
          hlStart: w.hlStart,
          hlEnd: w.hlEnd,
          brief: glosses.get(w.lemma)?.gloss ?? null,
        })),
        title,
        undefined,
        articleId,
      );
      toast(tr("已加入生词本：{n} 个词", { n }));
      onChanged();
    } catch (e) {
      onError(String(e));
    }
  };

  return (
    <div className={styles.wordsPanel}>
      <p className={styles.stats}>
        {tr("{total} 词 · {unique} 个不同的词 · 生词 {n} 个 · 认识 {pct}%", {
          total: scan.total,
          unique: scan.unique,
          n: counts.new,
          pct: Math.round(scan.coverage * 100),
        })}
      </p>
      <div className={styles.panelHead}>
        <div role="group" aria-label={tr("分组")} className={styles.segmentedSmall}>
          {(["new", "saved", "known"] as const).map((s) => (
            <button key={s} type="button" aria-pressed={group === s} onClick={() => setGroup(s)}>
              {s === "new" ? tr("生词") : s === "saved" ? tr("已收藏") : tr("认识")} {counts[s]}
            </button>
          ))}
        </div>
        <button type="button" className={styles.link} onClick={() => setSort(sort === "order" ? "rank" : "order")}>
          {sort === "order" ? tr("按出现顺序") : tr("难的在前")}
        </button>
      </div>
      <div className={styles.knownBar}>
        <button
          type="button"
          className={styles.link}
          onClick={() => void importKnown()}
          title={tr("txt / csv，每行一个词（后面带释义、序号也行）；词表里的词都标成「认识」，不再算生词")}
        >
          {tr("导入认识的词表…")}
        </button>
        {group === "known" && counts.known > 0 && (
          <button type="button" className={confirmClear ? styles.danger : styles.link} onClick={() => void clearKnown()} onBlur={() => setConfirmClear(false)}>
            {confirmClear ? tr("确定清空全部「认识」？") : tr("清空「认识」")}
          </button>
        )}
      </div>

      {group === "new" && shown.length > 0 && (
        <div className={styles.bulk}>
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={pickedNew.length === shown.length}
              ref={(el) => {
                if (el) el.indeterminate = pickedNew.length > 0 && pickedNew.length < shown.length;
              }}
              onChange={(e) => setPicked(e.target.checked ? new Set(shown.map((w) => w.lemma)) : new Set())}
            />
            {tr("全选")}
          </label>
          <button type="button" className={styles.primarySmall} disabled={pickedNew.length === 0} onClick={() => void savePicked(pickedNew)}>
            {tr("加入生词本（{n}）", { n: pickedNew.length })}
          </button>
          <button type="button" className={styles.ghost} disabled={pickedNew.length === 0} onClick={() => void markKnown(pickedNew.map((w) => w.lemma), true)}>
            {tr("标为认识")}
          </button>
        </div>
      )}

      {shown.length === 0 ? (
        <p className={styles.empty}>{group === "new" ? tr("没有超过词汇量的生词。") : tr("这一组是空的。")}</p>
      ) : (
        <ul className={styles.list}>
          {shown.map((w) => {
            const g = glosses.get(w.lemma);
            return (
              <li key={w.lemma} className={styles.row}>
                {group === "new" && (
                  <input
                    type="checkbox"
                    aria-label={tr("选中 {w}", { w: w.lemma })}
                    checked={picked.has(w.lemma)}
                    onChange={(e) =>
                      setPicked((prev) => {
                        const next = new Set(prev);
                        if (e.target.checked) next.add(w.lemma);
                        else next.delete(w.lemma);
                        return next;
                      })
                    }
                  />
                )}
                <div className={styles.rowMain}>
                  <div className={styles.rowLine}>
                    <button type="button" className={styles.word} title={tr("在文中找到它")} onClick={() => onLocate(w.lemma)}>
                      {w.lemma}
                    </button>
                    {g?.pos && <span className={styles.pos}>{g.pos}</span>}
                    {w.count > 1 && <span className={styles.faint}>×{w.count}</span>}
                  </div>
                  <div className={styles.gloss} title={g?.dict ? tr("中文释义取自《{d}》", { d: g.dict }) : g ? tr("当前配置组的本地词典里没有中文释义") : undefined}>
                    {g ? (g.gloss ?? "—") : "…"}
                  </div>
                </div>
                <span className={styles.rank} title={scan.source === "coca" ? tr("COCA 词频排名（数字越大越少见）") : tr("内置词频表排名（数字越大越少见；导入 COCA 后改用 COCA）")}>
                  {w.rank ? `#${w.rank}` : tr("罕见")}
                </span>
                <button type="button" className={styles.link} onClick={() => onLookup(w.lemma)}>
                  {tr("查")}
                </button>
                {w.status === "new" && (
                  <button type="button" className={styles.link} onClick={() => void markKnown([w.lemma], true)}>
                    {tr("认识")}
                  </button>
                )}
                {w.status === "known" && (
                  <button type="button" className={styles.link} onClick={() => void markKnown([w.lemma], false)}>
                    {tr("撤销")}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
