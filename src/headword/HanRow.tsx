// 中文词头：一行大字，下面是拼音。点一下跟着声调走；停在一个字上，部件分开，再停一会儿整个词换成繁体。
// 单个字点一下还会写一遍；词里的字停住以后再点，写那个字。

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { onSounded, playSound } from "../dict-render/sound";
import { tr } from "../i18n";
import { type HanGlyph, type HanWord, hanGlyph, hanWord } from "../ipc/lookup";
import type { Card } from "../stores/lookup";
import { motionReduced } from "../theme/motion";
import { firstSound } from "./firstSound";
import { useFocusIn } from "./focusIn";
import { tonePlan } from "./han";
import { MarkedGlyph, partTint, PenGlyph, SplitGlyph } from "./HanGlyph";
import { fitSize, placeLabels, SIZE } from "./logic";
import { useAway } from "./useAway";
import row from "./HeadwordRow.module.css";
import styles from "./HanRow.module.css";

/** 田字格离词多远（px） */
const PAD_GAP = 20;
/** 停住多久拆开；再停多久换成繁体 */
const DWELL_MS = 500;
const STAY_MS = 1300;

interface Loaded {
  word: string;
  info: HanWord | null;
  glyphs: Map<string, HanGlyph>;
}

/** 拼音、繁体和每个字的笔画；没读完时 word 对不上 */
function useHan(word: string): Loaded | null {
  const [data, setData] = useState<Loaded | null>(null);
  useEffect(() => {
    let alive = true;
    const chars = [...new Set(word)];
    void Promise.all([hanWord(word), ...chars.map(hanGlyph)] as const).then(
      ([info, ...glyphs]) => {
        if (!alive) return;
        const have = chars.flatMap((c, i) => (glyphs[i] ? [[c, glyphs[i]] as const] : []));
        setData({ word, info, glyphs: new Map(have) });
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [word]);
  return data?.word === word ? data : null;
}

interface Props {
  word: string;
  seq: number | null;
  cards: Card[];
  /** 没有词典收这个词 */
  missed: boolean;
  onLookup: (word: string) => void;
}

export function HanRow({ missed, ...rest }: Props) {
  const data = useHan(rest.word);
  // 词典里没有、拼音也不认识的，多半不是一个词：不占地方
  if (missed && !data?.info) return null;
  return <Row data={data} {...rest} />;
}

function Row({ word, seq, cards, data, onLookup }: Omit<Props, "missed"> & { data: Loaded | null }) {
  const chars = [...word];
  const info = data?.info ?? null;
  const box = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLHeadingElement>(null);
  const labels = useRef<HTMLSpanElement>(null);
  const sounds = useRef<HTMLSpanElement>(null);
  /** 停在第几个字上（不一定拆得开） */
  const [rested, setRested] = useState<number | null>(null);
  const [other, setOther] = useState(false);
  const [pen, setPen] = useState<{ i: number; n: number; left: number } | null>(null);
  const [near, setNear] = useState<{ text: string; mine: number[]; theirs: number[]; glyph: HanGlyph } | null>(null);
  useFocusIn(head, word, seq);
  useAway(head, word);

  useLayoutEffect(() => {
    const [r, h] = [box.current, head.current];
    if (!r || !h) return;
    const measure = () => {
      const cs = getComputedStyle(r);
      // 留出拆开时要的缝
      const avail = r.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 20;
      if (avail > 0) h.style.fontSize = `${fitSize(word.length * SIZE, avail)}px`;
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(r);
    return () => ro.disconnect();
  }, [word]);

  // —— 停住 ——
  const hover = useRef({ at: -1, timer: 0 });
  const rest = () => {
    clearTimeout(hover.current.timer);
    hover.current.at = -1;
    setRested(null);
    setOther(false);
  };
  useEffect(() => {
    rest();
    setPen(null);
    setNear(null);
    return () => clearTimeout(hover.current.timer);
  }, [word]);
  const enter = (i: number) => {
    const s = hover.current;
    // 换成繁体以后在字之间移动不变回来，免得来回跳
    if (s.at === i || other || pen) return;
    clearTimeout(s.timer);
    s.at = i;
    setRested(null);
    s.timer = window.setTimeout(() => {
      setRested(i);
      if (!info?.other) return;
      const splits = !!data?.glyphs.get(chars[i])?.parts.length;
      if (splits) s.timer = window.setTimeout(() => setOther(true), STAY_MS);
      else setOther(true);
    }, DWELL_MS);
  };
  const open = rested !== null && !other && !pen ? (data?.glyphs.get(chars[rested]) ?? null) : null;
  const split = open?.parts.length ? open : null;

  // 部件的意思对着那个字排开
  useLayoutEffect(() => {
    const l = labels.current;
    const c = head.current?.children[rested ?? -1] as HTMLElement | undefined;
    if (!l || !c || !split) return;
    const tags = Array.from(l.children) as HTMLElement[];
    const middle = c.offsetLeft + c.offsetWidth / 2;
    const n = tags.length;
    const at = placeLabels(tags.map((_, i) => middle + (i - (n - 1) / 2) * 60), tags.map((t) => t.offsetWidth), l.clientWidth);
    tags.forEach((t, i) => {
      t.style.left = `${at[i]}px`;
    });
  }, [split, rested]);

  // —— 读音 ——
  const sing = (seconds: number | null) => {
    const h = head.current;
    if (!info?.readings.length || motionReduced() || !h?.offsetParent) return;
    const size = parseFloat(h.style.fontSize) || SIZE;
    const ink = getComputedStyle(h);
    const accent = ink.getPropertyValue("--accent").trim() || ink.color;
    tonePlan(info.readings[0], seconds).forEach((t, i) => {
      const el = h.children[i] as HTMLElement | undefined;
      if (!el) return;
      for (const a of el.getAnimations()) if (a.id === "tone") a.cancel();
      el.animate(
        [
          { transform: "none", color: ink.color },
          ...t.frames.map((f) => ({ offset: f.offset, transform: `translateY(${(f.y * size) / 100}px)`, color: accent })),
          { transform: "none", color: ink.color },
        ],
        { id: "tone", duration: t.ms, delay: t.delay, easing: "ease-in-out" },
      );
    });
  };
  const singRef = useRef(sing);
  singRef.current = sing;
  useEffect(() => onSounded((s) => singRef.current(s)), []);

  const click = (e: React.MouseEvent) => {
    // 拖选、双击选中是要复制，不出声
    if (e.detail > 1 || !(window.getSelection()?.isCollapsed ?? true)) return;
    const i = chars.length === 1 ? 0 : rested !== null && !other ? rested : null;
    rest();
    const url = firstSound(cards);
    if (i !== null && data?.glyphs.has(chars[i]) && !motionReduced()) {
      // 写在词和拼音的右边，和这一行一样高，什么都不盖住；写的时候字不跳，只出声
      const r = box.current?.getBoundingClientRect();
      const text = document.createRange();
      if (sounds.current) text.selectNodeContents(sounds.current);
      const end = Math.max(head.current?.getBoundingClientRect().right ?? 0, text.getBoundingClientRect().right);
      const left = r ? Math.max(0, Math.min(end - r.left + PAD_GAP, r.width - r.height)) : 0;
      setPen((p) => ({ i, n: (p?.n ?? 0) + 1, left }));
      if (url) void playSound(url);
      return;
    }
    if (!url) sing(null);
    else void playSound(url).then((ok) => ok || singRef.current(null));
  };

  const single = chars.length === 1 ? data?.glyphs.get(word) : undefined;
  const compare = (n: HanGlyph["near"][number]) =>
    void hanGlyph(n.text).then(
      (glyph) => glyph && wanted.current === n.text && setNear({ text: n.text, mine: n.mine, theirs: n.theirs, glyph }),
      () => undefined,
    );
  const wanted = useRef("");
  const leaveNear = () => {
    wanted.current = "";
    setNear(null);
  };
  const penGlyph = pen && data?.glyphs.get(chars[pen.i]);
  const swap = other && info?.other ? [...info.other] : null;

  return (
    <div ref={box} className={row.row} data-ui="headword" data-no-rise="" data-split={split ? "" : undefined}>
      <h1 ref={head} className={`${row.word} ${styles.word}`} aria-label={word} onClick={click} onPointerLeave={rest}>
        {chars.map((c, i) => {
          const drawn = (split && i === rested) || (near && single);
          return (
            <span key={i} className={styles.han} data-drawn={drawn ? "" : undefined} data-wide={split && i === rested && split.layout === "h" ? "" : undefined} data-swap={swap && swap[i] !== c ? "" : undefined} data-writing={pen?.i === i && chars.length > 1 ? "" : undefined} onPointerMove={(e) => e.buttons || enter(i)} aria-hidden="true">
              <span className={styles.ink}>{c}</span>
              {info?.other && <span className={styles.other}>{[...info.other][i]}</span>}
              {split && i === rested && <SplitGlyph glyph={split} />}
              {near && single && <MarkedGlyph glyph={single} marks={near.mine} />}
            </span>
          );
        })}
        {near && (
          <span className={`${styles.han} ${styles.beside}`} data-drawn="" aria-hidden="true">
            <MarkedGlyph glyph={near.glyph} marks={near.theirs} />
          </span>
        )}
      </h1>
      {pen && penGlyph && (
        <span className={styles.padAt} style={{ left: pen.left }}>
          <PenGlyph key={pen.n} glyph={penGlyph} onDone={() => setPen(null)} />
        </span>
      )}
      {(!data || !!info?.readings.length) && (
        <div className={row.under}>
          <span ref={sounds} className={row.ipa}>
            {info?.readings.map((r) => r.map((s) => s.text).join(" ")).join(" / ")}
            {swap && <span className={styles.which}>{info?.traditional ? tr("繁体") : tr("简体")}</span>}
            {!swap &&
              single?.near.map((n) => (
                <button
                  key={n.text}
                  type="button"
                  className={styles.near}
                  aria-label={tr("形近字：{w}", { w: n.text })}
                  onPointerEnter={() => {
                    wanted.current = n.text;
                    compare(n);
                  }}
                  onPointerLeave={leaveNear}
                  onClick={() => onLookup(n.text)}
                >
                  {n.text}
                </button>
              ))}
          </span>
          <span ref={labels} className={row.parts} aria-hidden="true">
            {split?.parts.map((p, i) => (
              <span key={`${rested}-${i}`} data-tint={partTint(split, i) || undefined} className={styles.label}>
                <b>{p.text}</b> {p.gloss.startsWith("~") ? tr("读音 {p}", { p: p.gloss.slice(1) }) : p.gloss !== p.text && p.gloss}
              </span>
            ))}
          </span>
        </div>
      )}
    </div>
  );
}
