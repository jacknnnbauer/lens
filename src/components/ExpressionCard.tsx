// 英文怎么说：搜索框里是中文意思（或一整句英文）时出现在查词结果最上面。
// 折叠着不花钱；点开才用 AI 生成（有缓存直接显示）：句子给五种说法，短词按常见用法给说法和例句。
// 没配 AI 时点开改成用默认搜索引擎网页搜；右键标题可以挑引擎搜（配了 AI 也可以）。
// 英文里的词点了就查。

import { useEffect } from "react";
import { tr } from "../i18n";
import { expressionMode, isShortPhrase, tooLong } from "../expression/detect";
import type { EntryResult, ExpressionResult } from "../ipc/expression";
import { useExpression } from "../stores/expression";
import { currentAiName } from "../ai/services";
import { useSettings } from "../stores/settings";
import { useRoute } from "../stores/route";
import { toast } from "../stores/toast";
import { isoMinute } from "../export-templates/template";
import { splitWords } from "./sentence";
import { CopyIcon } from "./CopyMenu";
import { useAiReady } from "../ai/useAiReady";
import { withEngine } from "../search/engines";
import { openSearch, useDefaultEngine, useSearchMenu } from "../search/SearchMenu";
import styles from "./ExpressionCard.module.css";

const EDIT = "__edit__";

/** 打开设置并滚到某一节（设置页按需加载，等它出现再滚） */
export function openSettingsAt(id: string) {
  useRoute.getState().go("settings");
  let n = 0;
  const t = setInterval(() => {
    const el = document.getElementById(id);
    if (el || ++n > 40) {
      clearInterval(t);
      el?.scrollIntoView({ block: "start" });
    }
  }, 100);
}

// 和长难句拆解一样按 1 美元 ≈ 7.2 元折算
const fen = (usd: number) => (usd * 7.2 * 100 < 0.1 ? tr("不到 0.1 分") : tr("{n} 分", { n: (usd * 7.2 * 100).toFixed(1) }));

/** 把一句英文切成可点的词，词之间的空格、标点原样保留 */
function ClickableEnglish({ text, onLookup }: { text: string; onLookup: (w: string) => void }) {
  const words = splitWords(text);
  const out: React.ReactNode[] = [];
  let pos = 0;
  words.forEach((w, i) => {
    if (w.start > pos) out.push(text.slice(pos, w.start));
    out.push(
      <button key={i} type="button" className={styles.word} onClick={() => onLookup(w.text)}>
        {w.text}
      </button>,
    );
    pos = w.end;
  });
  if (pos < text.length) out.push(text.slice(pos));
  return <>{out}</>;
}

// 和长难句拆解一样的费用说明：服务名 · 缓存时间或这次花了多少（只有 DeepSeek 能估出钱数，其他服务不写）
export const footText = (r: { cachedAt: number | null; costUsd: number }) => {
  const name = currentAiName();
  if (r.cachedAt !== null) return `${name} · ${tr("已存本机，再看不花钱")} · ${isoMinute(r.cachedAt)}`;
  return r.costUsd > 0 ? `${name} · ${fen(r.costUsd)}` : name;
};

/** 「更多说法」：短的中文说法在五种风格下面可以展开分组词条 */
function EntrySection({ text, onLookup, onCopy }: { text: string; onLookup: (w: string) => void; onCopy: (en: string) => void }) {
  const { entryOpen, entryStatus, entryResult, entryError, openEntry, closeEntry } = useExpression();
  if (!entryOpen) {
    return (
      <button type="button" className={styles.more} onClick={() => void openEntry(text)}>
        {tr("更多说法")} ›
      </button>
    );
  }
  return (
    <div className={styles.entry}>
      <button type="button" className={styles.more} aria-expanded="true" onClick={closeEntry}>
        {tr("更多说法")} ⌄
      </button>
      {entryStatus === "loading" && (
        <div aria-busy="true" className={styles.list}>
          {[0, 1, 2].map((i) => (
            <div key={i} className={styles.skeleton} />
          ))}
        </div>
      )}
      {entryStatus === "done" && entryResult && <EntryBody result={entryResult} onLookup={onLookup} onCopy={onCopy} onRedo={() => void openEntry(text, true)} />}
      {entryStatus === "error" && (
        <p className={styles.error}>
          {entryError}{" "}
          <button type="button" className={styles.link} onClick={() => void openEntry(text)}>
            {tr("重试")}
          </button>
        </p>
      )}
      {entryStatus === "nokey" && (
        <p className={styles.error}>
          {tr("要先配好 AI 服务（填 Key 或选本机模型）。有免费的：OpenRouter 免费模型、硅基流动小模型、本机 Ollama。")}{" "}
          <button type="button" className={styles.link} onClick={() => openSettingsAt("set-ai")}>
            {tr("去填写")}
          </button>
        </p>
      )}
    </div>
  );
}

function EntryBody({ result, onLookup, onCopy, onRedo }: { result: EntryResult; onLookup: (w: string) => void; onCopy: (en: string) => void; onRedo: () => void }) {
  const { groups, dialogue, tip } = result.entry;
  return (
    <>
      {groups.map((g, gi) => (
        <section key={gi} className={styles.group} aria-label={g.name}>
          <h4 className={styles.groupName}>{g.name}</h4>
          <ul className={styles.entryList}>
            {g.items.map((it, i) => (
              <li key={i} className={styles.entryItem}>
                <p className={styles.en}>
                  <ClickableEnglish text={it.en} onLookup={onLookup} />
                  {it.star && (
                    <span className={styles.star} title={tr("常用")}>
                      ★
                    </span>
                  )}
                  {it.tag && <span className={styles.tag}>{tr(it.tag)}</span>}
                </p>
                <button type="button" className={styles.copy} aria-label={tr("复制这一句")} title={tr("复制这一句")} onClick={() => onCopy(it.en)}>
                  <CopyIcon />
                </button>
                {(it.zh || it.when) && (
                  <p className={styles.note}>
                    {it.zh}
                    {it.when && ` · ${it.when}`}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {dialogue.length > 0 && (
        <section className={styles.group} aria-label={tr("对话")}>
          <h4 className={styles.groupName}>{tr("对话")}</h4>
          <div className={styles.dialogue}>
            {dialogue.map((l, i) => (
              <div key={i}>
                <p className={styles.en}>
                  {l.who && <span className={styles.who}>{l.who}:</span>} <ClickableEnglish text={l.en} onLookup={onLookup} />
                </p>
                {l.zh && <p className={styles.dialogueZh}>{l.zh}</p>}
              </div>
            ))}
          </div>
        </section>
      )}
      {tip && <p className={styles.tip}>{tr("记整块：{tip}", { tip })}</p>}
      <footer className={styles.foot}>
        <span>{footText(result)}</span>
        <button type="button" className={styles.link} onClick={onRedo}>
          {tr("换一批")}
        </button>
      </footer>
    </>
  );
}

/** 短词按用法：中文搭配 → 英文说法，下面一句例句和翻译；最后是「如果你想说」 */
function UsageList({ result, onLookup, onCopy }: { result: ExpressionResult; onLookup: (w: string) => void; onCopy: (en: string) => void }) {
  const { usages = [], tips = [] } = result.expression;
  return (
    <>
      <ol className={styles.list}>
        {usages.map((u, i) => (
          <li key={i} className={styles.usage}>
            <span className={styles.usageZh}>{u.usage}</span>
            <p className={styles.en}>
              <ClickableEnglish text={u.en} onLookup={onLookup} />
            </p>
            <button type="button" className={styles.copy} aria-label={tr("复制这个说法")} title={tr("复制这个说法")} onClick={() => onCopy(u.en)}>
              <CopyIcon />
            </button>
            {u.example && (
              <p className={styles.example}>
                <ClickableEnglish text={u.example} onLookup={onLookup} />
              </p>
            )}
            {u.exampleZh && <p className={styles.note}>{u.exampleZh}</p>}
          </li>
        ))}
      </ol>
      {tips.length > 0 && (
        <section className={styles.group} aria-label={tr("如果你想说")}>
          <h4 className={styles.groupName}>{tr("如果你想说")}</h4>
          <ul className={styles.entryList}>
            {tips.map((t, i) => (
              <li key={i} className={styles.entryItem}>
                <p className={styles.en}>
                  {t.zh && <span className={styles.tipZh}>{t.zh}</span>}
                  <ClickableEnglish text={t.en} onLookup={onLookup} />
                </p>
                <button type="button" className={styles.copy} aria-label={tr("复制这一句")} title={tr("复制这一句")} onClick={() => onCopy(t.en)}>
                  <CopyIcon />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

export function ExpressionCard({ input, onLookup }: { input: string; onLookup: (w: string) => void }) {
  const mode = expressionMode(input);
  const audiences = useSettings((s) => s.settings?.expression?.audiences) ?? [];
  const lastId = useSettings((s) => s.settings?.expression?.lastAudience) ?? "";
  const update = useSettings((s) => s.update);
  // 上次选的对象被删了：当作不指定
  const audience = audiences.find((a) => a.id === lastId) ?? null;
  const note = audience ? `${audience.name}：${audience.note}` : null;
  const { status, result, error, show, run } = useExpression();
  const aiReady = useAiReady();
  const engine = useDefaultEngine();
  const kind = mode === "en" ? "expression-en" : "expression-zh";
  const { onContextMenu, menu } = useSearchMenu(kind, input);
  const text = input.trim();
  const long = tooLong(text);
  // 短的中文词按用法给（和 Rust 的 expression_ai::is_usage_input 一致）
  const short = mode === "zh" && isShortPhrase(text);

  // 输入或对象变了：有缓存就直接显示，没有就折叠着
  useEffect(() => {
    if (mode && !long) void show(text, note);
  }, [text, note, mode, long, show]);

  if (!mode) return null;

  const pickAudience = (v: string) => {
    if (v === EDIT) {
      openSettingsAt("set-expression");
      return;
    }
    update({ expression: { lastAudience: v } });
    // 已经展开着：用新对象再要一次（有缓存不花钱）
    if (status !== "idle") {
      const a = audiences.find((x) => x.id === v);
      void run(text, a ? `${a.name}：${a.note}` : null);
    }
  };

  const copy = async (en: string) => {
    try {
      await navigator.clipboard.writeText(en);
      toast(tr("已复制"));
    } catch (e) {
      toast(String(e));
    }
  };

  // 没配 AI：点开就网页搜（长句也能搜）
  const search = aiReady === false && status === "idle";
  const open = search ? () => void openSearch(kind, text) : !long && status === "idle" ? () => void run(text, note) : undefined;
  const sub = search
    ? withEngine("点开，用{name}搜", engine)
    : long
      ? tr("太长了，挑一两句再试")
      : short
        ? tr("点开，用 AI 给出常见用法和例句")
        : tr("点开，用 AI 给出五种说法");

  return (
    <section className={styles.card} aria-label={tr(mode === "zh" ? "英文怎么说" : "换个说法")} data-ui="card">
      {/* 右键挂在整个标题行上：标题按钮禁用时也能右键（对象下拉框除外） */}
      <header className={styles.head} onContextMenu={(e) => !(e.target as Element).closest("select") && onContextMenu(e)}>
        <button
          type="button"
          className={styles.title}
          onClick={open}
          disabled={!open}
          aria-expanded={search ? undefined : status !== "idle"}
          title={tr("右键可选搜索引擎网页搜")}
        >
          {tr(mode === "zh" ? "英文怎么说" : "换个说法")}
          {status === "idle" && <span className={styles.sub}>{sub}</span>}
        </button>
        <select className={styles.audience} value={audience?.id ?? ""} onChange={(e) => pickAudience(e.target.value)} aria-label={tr("对象")}>
          <option value="">{tr("不指定对象")}</option>
          {audiences.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
          <option value={EDIT}>{tr("编辑对象…")}</option>
        </select>
      </header>
      {menu}

      {status === "loading" && (
        <ol className={styles.list} aria-busy="true">
          {(short ? [0, 1, 2, 3] : [0, 1, 2, 3, 4]).map((i) => (
            <li key={i} className={styles.skeleton} />
          ))}
        </ol>
      )}

      {status === "done" && result && (
        <>
          {(result.expression.usages?.length ?? 0) > 0 ? (
            <UsageList result={result} onLookup={onLookup} onCopy={(en) => void copy(en)} />
          ) : (
            <ol className={styles.list}>
              {result.expression.items.map((it) => (
                <li key={it.style} className={styles.item}>
                  <span className={styles.style}>{tr(it.style)}</span>
                  <p className={styles.en}>
                    <ClickableEnglish text={it.en} onLookup={onLookup} />
                  </p>
                  <button type="button" className={styles.copy} aria-label={tr("复制这一句")} title={tr("复制这一句")} onClick={() => void copy(it.en)}>
                    <CopyIcon />
                  </button>
                  {it.note && <p className={styles.note}>{it.note}</p>}
                </li>
              ))}
            </ol>
          )}
          {short && <EntrySection text={text} onLookup={onLookup} onCopy={(en) => void copy(en)} />}
          <footer className={styles.foot}>
            <span>{footText(result)}</span>
            <button type="button" className={styles.link} onClick={() => void run(text, note, true)}>
              {tr("换一批")}
            </button>
          </footer>
        </>
      )}

      {status === "error" && (
        <p className={styles.error}>
          {error}{" "}
          <button type="button" className={styles.link} onClick={() => void run(text, note)}>
            {tr("重试")}
          </button>
        </p>
      )}

      {status === "nokey" && (
        <p className={styles.error}>
          {tr("要先配好 AI 服务（填 Key 或选本机模型）。有免费的：OpenRouter 免费模型、硅基流动小模型、本机 Ollama。")}{" "}
          <button
            type="button"
            className={styles.link}
            onClick={() => openSettingsAt("set-ai")}
          >
            {tr("去填写")}
          </button>
        </p>
      )}
    </section>
  );
}
