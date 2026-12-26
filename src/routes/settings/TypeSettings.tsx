// 设置 › 外观 › 字体：一张样张。先选一套搭配，整张一起变；想细调再点其中一行，展开几款可选的字。

import { useState, type CSSProperties } from "react";
import { tr } from "../../i18n";
import type { Appearance } from "../../ipc/settings";
import { useSettings } from "../../stores/settings";
import { useAppliedTheme } from "../../theme/useApplyTheme";
import type { CustomTheme } from "../../theme/themes";
import { currentType, GLOSSES, glossStack, HAN_NAME, HANS, HEADS, headStack, NOTES, noteStack, TYPE_SETS, typeVars, withPart, type Han, type Note, type TypeSpec } from "../../theme/type";
import styles from "./TypeSettings.module.css";

// 样张上的字，界面是英文时也不翻译
const SAMPLE = { head: `luminous`, han: `光阴`, ipa: `/ˈluːmɪnəs/`, gloss: `giving off a soft light　发光的；夜光的`, note: `天黑以后很久，灯塔还在水面上留着一道光。` };

type Part = "head" | "han" | "gloss" | "note";

interface Line {
  part: Part;
  label: string;
  value: string;
  options: Array<{ value: string; name: string; style: CSSProperties }>;
}

const withYahei = (latin: string) => `${latin} · ${tr(HAN_NAME.yahei)}`;

function linesOf(s: TypeSpec): Line[] {
  return [
    { part: "head", label: "英文词头", value: s.head, options: HEADS.map((f) => ({ value: f, name: f, style: { fontFamily: headStack(f, s.han), fontWeight: f === s.head ? s.weight : withPart(s, "head", f).weight } })) },
    { part: "han", label: "中文词头", value: s.han, options: HANS.map((h: Han) => ({ value: h, name: tr(HAN_NAME[h]), style: { fontFamily: headStack(s.head, h), fontWeight: s.weight } })) },
    { part: "gloss", label: "释义", value: s.gloss, options: GLOSSES.map((f) => ({ value: f, name: withYahei(f), style: { fontFamily: glossStack(f) } })) },
    { part: "note", label: "译文与摘录", value: s.note, options: NOTES.map((n: Note) => ({ value: n, name: tr(HAN_NAME[n]), style: { fontFamily: noteStack(s.gloss, n) } })) },
  ];
}

function SampleLine({ line, onPick }: { line: Line; onPick: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  // 收起时不排选项，打开设置页不必把每款字都载一遍
  const [seen, setSeen] = useState(false);
  const now = line.options.find((o) => o.value === line.value) ?? line.options[0];
  return (
    <div data-setting="">
      <button
        type="button"
        className={styles.line}
        data-toggle=""
        aria-expanded={open}
        onClick={() => {
          setSeen(true);
          setOpen(!open);
        }}
      >
        <span className={styles.sample} data-part={line.part} style={now.style}>
          {SAMPLE[line.part]}
        </span>
        <span className={styles.tag}>
          <span data-name="">{tr(line.label)}</span> · {now.name}
        </span>
      </button>
      <div className={styles.alts} data-open={open || undefined} inert={!open}>
        <div role="radiogroup" aria-label={tr(line.label)}>
          {seen &&
            line.options.map((o) => (
              <button key={o.value} type="button" role="radio" aria-checked={o.value === line.value} className={styles.alt} onClick={() => onPick(o.value)}>
                <span className={styles.sample} data-part={line.part} data-small="" style={o.style}>
                  {SAMPLE[line.part]}
                </span>
                <small>{o.name}</small>
              </button>
            ))}
        </div>
      </div>
    </div>
  );
}

const NO_CUSTOM: CustomTheme[] = [];

export function TypeSettings({ a, setA }: { a: Appearance; setA: (p: Partial<Appearance>) => void }) {
  const customs = useSettings((s) => s.settings?.customThemes) ?? NO_CUSTOM;
  const { id, spec } = currentType(a, null, customs);
  // 字载好了才会真的换上，样张等它一起换
  const worn = useAppliedTheme((s) => s.type);
  const shown = worn === JSON.stringify(spec) || !worn ? spec : (JSON.parse(worn) as TypeSpec);
  const following = a.typeSet === "theme" || (a.typeSet !== "own" && id !== a.typeSet);
  const pick = (part: Part, value: string) => {
    if (spec[part] !== value) setA({ typeSet: "own", typeOwn: withPart(spec, part, value) });
  };
  const lines = linesOf(shown);
  const chosen = TYPE_SETS.find((s) => s.id === id);
  return (
    <>
      {lines.map((l) => (
        <div key={l.part}>
          {/* 音标的字体是固定的，放在词头和释义中间 */}
          {l.part === "gloss" && (
            <div className={styles.line} data-fixed="">
              <span className={styles.sample} data-part="ipa">
                {SAMPLE.ipa}
              </span>
              <span className={styles.tag}>{tr("音标")} · Charis SIL</span>
            </div>
          )}
          <SampleLine line={l} onPick={(v) => pick(l.part, v)} />
        </div>
      ))}
      <div className={styles.sets} data-setting="">
        <span className="sr-only" data-name="">
          {tr("字体搭配")}
        </span>
        <div role="radiogroup" aria-label={tr("字体搭配")} className={styles.grid}>
          <button type="button" role="radio" aria-checked={following} className={styles.set} onClick={() => setA({ typeSet: "theme" })}>
            <span className={styles.auto}>{tr("随主题换")}</span>
            <span className={styles.setName}>{tr("跟随主题")}</span>
          </button>
          {TYPE_SETS.map((s) => (
            <button key={s.id} type="button" role="radio" aria-checked={!following && a.typeSet === s.id} className={styles.set} style={typeVars(s.spec) as CSSProperties} onClick={() => setA({ typeSet: s.id })}>
              <span className={styles.setWord}>Lens {`词镜`}</span>
              <span className={styles.setName}>{tr(s.name)}</span>
            </button>
          ))}
        </div>
        <p className={styles.say}>
          {a.typeSet === "own"
            ? tr("自己配的。点上面任何一套就换回去。")
            : following && chosen
              ? tr("换主题时字也一起换。现在这套主题配的是「{name}」：{note}", { name: tr(chosen.name), note: tr(chosen.note) })
              : chosen && tr("{note}换主题时只换颜色。", { note: tr(chosen.note) })}
        </p>
      </div>
    </>
  );
}
