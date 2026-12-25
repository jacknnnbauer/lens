import { letterDiff } from "./logic";
import styles from "./DiffWord.module.css";

/** 一个词；给了 other 就只亮和它不一样的字母。svg：放在 <text> 里 */
export function DiffWord({ word, other, svg = false }: { word: string; other: string | null; svg?: boolean }) {
  if (!other) return <>{word}</>;
  const Tag = svg ? "tspan" : "span";
  return (
    <>
      {letterDiff(word, other)[0].map(([c, differs], i) => (
        <Tag key={i} className={differs ? styles.differs : styles.same}>
          {c}
        </Tag>
      ))}
    </>
  );
}
