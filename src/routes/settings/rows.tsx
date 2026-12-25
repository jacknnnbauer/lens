// 设置页的通用件：一节、一组、一行。每行只留名字和控件，说明收在名字后面的小圆点里，点一下整行就展开。

import { useId, useState, type MouseEvent, type ReactNode } from "react";
import { tr } from "../../i18n";
import styles from "./SettingsPage.module.css";

/** 点在这些东西上是在操作它们，不算点这一行 */
const CONTROLS = "button, a, input, select, textarea, label, [data-inner]";

function useOpen() {
  const [open, setOpen] = useState(false);
  const flip = () => setOpen((v) => !v);
  const onClick = (e: MouseEvent) => {
    if ((e.target as Element).closest(CONTROLS) || !(window.getSelection()?.isCollapsed ?? true)) return;
    flip();
  };
  return { open, flip, onClick };
}

/** 把收起的都展开，让这一项看得见 */
export function reveal(el: HTMLElement | null) {
  if (!el) return;
  for (let p = el.closest("[data-setting]"); p; p = p.parentElement?.closest("[data-setting]") ?? null) {
    for (const t of Array.from(p.querySelectorAll<HTMLElement>('[data-toggle][aria-expanded="false"]'))) if (t.closest("[data-setting]") === p) t.click();
  }
}

function Dot({ open, flip }: { open: boolean; flip: () => void }) {
  return <button type="button" className={styles.dotBtn} data-toggle="" aria-expanded={open} aria-label={tr("说明")} onClick={flip} />;
}

export function Section({ id, title, intro, children }: { id: string; title: string; intro?: string; children: ReactNode }) {
  return (
    <section id={`set-${id}`} className={styles.section} aria-labelledby={`h-${id}`}>
      <h2 id={`h-${id}`}>{title}</h2>
      {intro && <p className={styles.intro}>{intro}</p>}
      {children}
    </section>
  );
}

/** 一组选项，一项一行；title 写在左边 */
export function Card({ id, title, hint, plain, children }: { id?: string; title?: string; hint?: string; plain?: boolean; children: ReactNode }) {
  const { open, flip, onClick } = useOpen();
  return (
    <div id={id} className={styles.cardWrap} data-setting={hint ? "" : undefined}>
      {title && (
        <h3 className={styles.cardTitle} data-name="" data-more={hint ? "" : undefined} onClick={hint ? onClick : undefined}>
          {title}
          {hint && <Dot open={open} flip={flip} />}
        </h3>
      )}
      {hint && (
        <div className={styles.cardWhy} data-open={open || undefined}>
          <small>{hint}</small>
        </div>
      )}
      <div className={plain ? styles.plain : styles.card}>{children}</div>
    </div>
  );
}

interface RowProps {
  id?: string;
  label: ReactNode;
  /** 收起的说明 */
  hint?: string;
  /** 一直看得见的小字：当前状态、文件夹这类 */
  note?: ReactNode;
  noteRole?: "status" | "alert";
  children?: ReactNode;
}

/** 有说明的一行点开说明；没有说明、里面只有一个控件的，用 asLabel 让名字也能点 */
export function Row({ id, label, hint, note, noteRole, asLabel, children }: RowProps & { asLabel?: boolean }) {
  const { open, flip, onClick } = useOpen();
  const Tag = asLabel && !hint ? "label" : "div";
  return (
    <Tag id={id} className={styles.row} data-setting="" data-more={hint ? "" : undefined} onClick={hint ? onClick : undefined}>
      <span className={styles.name}>
        <span data-name="">{label}</span>
        {hint && <Dot open={open} flip={flip} />}
        {note && (
          <small className={styles.note} role={noteRole}>
            {note}
          </small>
        )}
      </span>
      {children && <span className={styles.value}>{children}</span>}
      {hint && (
        <div className={styles.why} data-open={open || undefined}>
          <small>{hint}</small>
        </div>
      )}
    </Tag>
  );
}

/** 点开才看得到里面内容的一行；右边写着现在是什么 */
export function Fold({ id, label, value, children, start = false }: { id?: string; label: string; value?: ReactNode; children: ReactNode; start?: boolean }) {
  const [open, setOpen] = useState(start);
  const box = useId();
  return (
    <div id={id} className={styles.fold} data-setting="" data-open={open || undefined}>
      <button type="button" className={styles.foldHead} data-toggle="" aria-expanded={open} aria-controls={box} onClick={() => setOpen(!open)}>
        <span data-name="">{label}</span>
        {value && <span className={styles.foldValue}>{value}</span>}
      </button>
      <div id={box} className={styles.foldBody} inert={!open}>
        <div>
          <div className={styles.foldPad}>{children}</div>
        </div>
      </div>
    </div>
  );
}

export function Toggle({ label, hint, checked, disabled, onChange }: { label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <Row label={tr(label)} hint={hint && tr(hint)} asLabel>
      <input type="checkbox" role="switch" aria-label={tr(label)} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </Row>
  );
}

export function Select<T extends string | number>({ id, label, hint, value, options, onChange }: { id?: string; label: string; hint?: string; value: T; options: Array<[T, string]>; onChange: (v: T) => void }) {
  return (
    <Row id={id} label={tr(label)} hint={hint && tr(hint)} asLabel>
      <select
        aria-label={tr(label)}
        value={String(value)}
        onChange={(e) => {
          const hit = options.find(([v]) => String(v) === e.target.value);
          if (hit) onChange(hit[0]);
        }}
      >
        {options.map(([v, name]) => (
          <option key={String(v)} value={String(v)}>
            {tr(name)}
          </option>
        ))}
      </select>
    </Row>
  );
}

export function Slider({ label, hint, value, unit = "px", min, max, step, onChange }: { label: string; hint?: string; value: number; unit?: string; min: number; max: number; step?: number; onChange: (v: number) => void }) {
  return (
    <Row label={tr(label)} hint={hint && tr(hint)}>
      <input type="range" aria-label={tr(label)} aria-valuetext={`${value}${unit}`} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <code>
        {value}
        {unit}
      </code>
    </Row>
  );
}
