// 词汇网络用 AI 整理过以后的样子：本词在上，箭头往下是两列相关词；点哪个词就查哪个。

import { useEffect, useMemo, useState } from "react";
import { tr } from "../i18n";
import { wordGlosses, type WordFamily, type WordGloss } from "../ipc/lookup";
import { DiffWord } from "../headword/DiffWord";
import { familyCard } from "./familyGloss";
import styles from "./FamilyCard.module.css";

const NONE = new Map<string, WordGloss>();

export function FamilyCard({ data, names, onLookup }: { data: WordFamily; names: Record<string, string>; onLookup: (w: string) => void }) {
  const [local, setLocal] = useState(NONE);
  /** 鼠标在哪个易混词上：它和本词只亮不同的字母 */
  const [rival, setRival] = useState<string | null>(null);
  const card = useMemo(() => familyCard(data, local), [data, local]);

  useEffect(() => {
    setLocal(NONE);
    const { missing } = familyCard(data, NONE);
    if (missing.length === 0) return;
    let alive = true;
    wordGlosses(missing).then(
      (list) => alive && setLocal(new Map(list.map((g) => [g.word, g]))),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [data]);

  let nth = 0;
  return (
    <div className={styles.family}>
      <div className={styles.head}>
        <strong>
          <DiffWord word={data.word} other={rival} />
        </strong>
        {card.gloss && <span>{card.gloss}</span>}
      </div>
      <svg className={styles.arrow} width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M12 5v14M6 13l6 6 6-6" />
      </svg>
      {card.groups.map((g) => (
        <section key={g.kind} className={styles.group} aria-label={tr(names[g.kind] ?? g.kind)}>
          {g.kind !== "derived" && <h3>{tr(names[g.kind] ?? g.kind)}</h3>}
          <ul>
            {g.words.map((w) => (
              <li key={w.word} style={{ animationDelay: `${Math.min(nth++, 16) * 22}ms` }}>
                <a
                  href={`#${w.word}`}
                  onMouseEnter={g.kind === "confusable" ? () => setRival(w.word) : undefined}
                  onMouseLeave={g.kind === "confusable" ? () => setRival(null) : undefined}
                  aria-label={tr("查「{word}」", { word: w.word })}
                  onClick={(e) => {
                    e.preventDefault();
                    onLookup(w.word);
                  }}
                >
                  <DiffWord word={w.word} other={g.kind === "confusable" && rival === w.word ? data.word : null} />
                </a>
                {w.gloss && <span>{w.gloss}</span>}
                {w.note && <small>{w.note}</small>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
