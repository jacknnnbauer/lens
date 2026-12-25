// Aa 面板：怎么读（翻页 / 滚动）、底色、字体、字号、行距、页宽、段落，以及生词标注用的词汇量。改了立即生效。

import { useEffect, useState } from "react";
import { tr } from "../../i18n";
import type { Appearance } from "../../ipc/settings";
import { installedFonts } from "../../ipc/fonts";
import { useSettings } from "../../stores/settings";
import { READING_FONTS } from "../../theme/fonts";
import { readerFontStack } from "../../theme/useApplyTheme";
import { chooseLevel, effectiveLevel } from "./levelPrefs";
import { AUTO_SAVE_PREF, MARKS_PREF, readFlag, writePref } from "./prefs";
import styles from "./ReaderAa.module.css";

const LEVELS = [2000, 3000, 5000, 8000, 12000, 20000];

interface Props {
  /** PDF 原版页面：版式是书自己的，只留底色、词汇量和自动收藏 */
  original: boolean;
  marks: boolean;
  onMarks: (v: boolean) => void;
  autoSave: boolean;
  onAutoSave: (v: boolean) => void;
}

function Choice<T extends string | number>({ label, value, options, onPick }: { label: string; value: T; options: [T, string][]; onPick: (v: T) => void }) {
  return (
    <div className={styles.row} data-setting="">
      <span>{label}</span>
      <div role="group" aria-label={label} className={styles.choice}>
        {options.map(([v, text]) => (
          <button key={v} type="button" aria-pressed={v === value} onClick={() => onPick(v)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

export function ReaderAa({ onClose, ...fields }: Props & { onClose: () => void }) {
  useEffect(() => {
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !(e.target as Element).closest?.("[data-aa]")) onClose();
    };
    window.addEventListener("keydown", close);
    window.addEventListener("mousedown", close);
    return () => {
      window.removeEventListener("keydown", close);
      window.removeEventListener("mousedown", close);
    };
  }, [onClose]);
  return (
    <div className={styles.panel} role="dialog" aria-label={tr("阅读设置")}>
      <Fields {...fields} />
    </div>
  );
}

/** 设置 › 阅读：同样的几项。标生词、自动收藏记在本机，读书的页面打开时读 */
export function ReadingSettings() {
  const [marks, setMarks] = useState(() => readFlag(MARKS_PREF));
  const [autoSave, setAutoSave] = useState(() => readFlag(AUTO_SAVE_PREF));
  return (
    <div className={styles.inPage}>
      <Fields
        original={false}
        marks={marks}
        onMarks={(v) => {
          setMarks(v);
          writePref(MARKS_PREF, v);
        }}
        autoSave={autoSave}
        onAutoSave={(v) => {
          setAutoSave(v);
          writePref(AUTO_SAVE_PREF, v);
        }}
      />
    </div>
  );
}

function Fields({ original, marks, onMarks, autoSave, onAutoSave }: Props) {
  const a = useSettings((s) => s.settings?.appearance);
  const update = useSettings((s) => s.update);
  if (!a) return null;
  const set = (p: Partial<Appearance>) => update({ appearance: p });
  return (
    <>
      {!original && (
        <Choice
          label={tr("读法")}
          value={a.readerMode}
          options={[
            ["page", tr("翻页")],
            ["scroll", tr("滚动")],
          ]}
          onPick={(readerMode) => set({ readerMode })}
        />
      )}
      <Choice
        label={tr("底色")}
        value={a.readerTheme}
        options={[
          ["", tr("跟随软件")],
          ["sepia", tr("护眼棕")],
          ["dark", tr("石墨")],
        ]}
        onPick={(readerTheme) => set({ readerTheme })}
      />
      {!original && (
        <>
          <hr className={styles.line} />
          <Font value={a.readerFont} onPick={(readerFont) => set({ readerFont })} />
          <label className={styles.row}>
            <span>{tr("字号")}</span>
            <input type="range" min={14} max={26} value={a.readerFontSize} aria-valuetext={`${a.readerFontSize}px`} onChange={(e) => set({ readerFontSize: Number(e.target.value) })} />
            <code>{a.readerFontSize}</code>
          </label>
          <Choice
            label={tr("行距")}
            value={a.readerLineHeight}
            options={[
              [1.55, tr("紧")],
              [1.75, tr("中")],
              [2, tr("松")],
            ]}
            onPick={(readerLineHeight) => set({ readerLineHeight })}
          />
          <Choice
            label={tr("页宽")}
            value={a.readerWidth}
            options={[
              ["narrow", tr("窄")],
              ["mid", tr("中")],
              ["wide", tr("宽")],
            ]}
            onPick={(readerWidth) => set({ readerWidth })}
          />
          <Choice
            label={tr("段落")}
            value={a.readerPara}
            options={[
              ["space", tr("段间空行")],
              ["indent", tr("首行缩进")],
            ]}
            onPick={(readerPara) => set({ readerPara })}
          />
        </>
      )}
      <hr className={styles.line} />
      <Level />
      {!original && (
        <label className={styles.check}>
          <input type="checkbox" role="switch" checked={marks} onChange={(e) => onMarks(e.target.checked)} />
          {tr("标出生词")}
        </label>
      )}
      <label className={styles.check} title={tr("点词查到后，连同所在句子收进生词本；你词汇量以内的词只查不收")}>
        <input type="checkbox" role="switch" checked={autoSave} onChange={(e) => onAutoSave(e.target.checked)} />
        {tr("查词自动收藏")}
      </label>
    </>
  );
}

/** 字体：衬线、无衬线在最前，下面是这台电脑上装好的 */
function Font({ value, onPick }: { value: string; onPick: (v: string) => void }) {
  const [fonts, setFonts] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    installedFonts().then(
      (list) => alive && setFonts(list),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, []);
  const own = value !== "serif" && value !== "sans";
  return (
    <label className={styles.row}>
      <span>{tr("字体")}</span>
      <select value={value} style={own ? { fontFamily: readerFontStack(value) } : undefined} onChange={(e) => onPick(e.target.value)}>
        <option value="serif">{tr("衬线")}</option>
        <option value="sans">{tr("无衬线")}</option>
        <hr />
        {/* 选过的字体后来被卸载了：还列着，免得下拉框对不上 */}
        {own && !READING_FONTS.includes(value) && !fonts.includes(value) && <option value={value}>{value}</option>}
        {[...READING_FONTS, ...fonts.filter((f) => !READING_FONTS.includes(f))].map((f) => (
          <option key={f} value={f} style={{ fontFamily: readerFontStack(f) }}>
            {f}
          </option>
        ))}
      </select>
    </label>
  );
}

function Level() {
  const vocab = useSettings((s) => s.settings?.vocab);
  const update = useSettings((s) => s.update);
  const level = effectiveLevel(vocab?.level ?? 0);
  const [customOpen, setCustomOpen] = useState(false);
  const pick = (choice: "me" | number) => update({ vocab: chooseLevel(choice, vocab?.estimate ?? 0) });
  const me = !!vocab?.follow && vocab.estimate > 0;
  return (
    <div className={styles.row}>
      <label htmlFor="reader-level">{tr("词汇量")}</label>
      <select
        id="reader-level"
        value={me ? "me" : customOpen ? "custom" : String(level)}
        onChange={(e) => {
          const v = e.target.value;
          setCustomOpen(v === "custom");
          if (v === "me") pick("me");
          else if (v !== "custom") pick(Number(v));
        }}
      >
        {!!vocab?.estimate && <option value="me">{tr("我的词汇量（{n}）", { n: vocab.estimate.toLocaleString() })}</option>}
        {LEVELS.map((l) => (
          <option key={l} value={l}>
            {tr("最常用的 {n} 词", { n: l })}
          </option>
        ))}
        {!LEVELS.includes(level) && !me && <option value={level}>{tr("最常用的 {n} 词", { n: level })}</option>}
        <option value="custom">{tr("自定义…")}</option>
      </select>
      {customOpen && (
        <input
          type="number"
          className={styles.number}
          min={1}
          max={40000}
          defaultValue={level}
          aria-label={tr("自定义词汇量")}
          autoFocus
          onBlur={(e) => {
            if (Number(e.target.value) > 0) pick(Number(e.target.value));
            setCustomOpen(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              // 只收起输入框，面板还开着
              e.stopPropagation();
              setCustomOpen(false);
            }
          }}
        />
      )}
    </div>
  );
}
