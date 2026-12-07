// 设置 › 网页搜索：默认引擎、自定义引擎、在哪打开。
// 「英文怎么说」和「AI 双语例句」没配 AI 时点标题用默认引擎搜；右键标题可以挑引擎。

import { useState } from "react";
import { tr } from "../../i18n";
import { useSettings } from "../../stores/settings";
import { BUILTIN_ENGINES, allEngines, engineName, pickEngine, templateError, type SearchEngine } from "../../search/engines";
import styles from "./SettingsPage.module.css";

export function SearchSettings() {
  const search = useSettings((s) => s.settings?.search);
  const update = useSettings((s) => s.update);
  const [name, setName] = useState("");
  const [template, setTemplate] = useState("");
  const [error, setError] = useState<string | null>(null);
  if (!search) return null;
  const custom = search.custom ?? [];
  const current = pickEngine(search.engine, custom);

  const add = () => {
    const err = name.trim() ? templateError(template) : tr("先填名称");
    setError(err);
    if (err) return;
    const e: SearchEngine = { id: `c-${Date.now().toString(36)}`, name: name.trim(), template: template.trim() };
    void update({ search: { custom: [...custom, e] } });
    setName("");
    setTemplate("");
  };

  const remove = (id: string) => {
    const left = custom.filter((c) => c.id !== id);
    // 删的正好是默认引擎：回到必应
    void update({ search: { custom: left, engine: current.id === id ? BUILTIN_ENGINES[0].id : search.engine } });
  };

  return (
    <section id="set-search" className={styles.section} aria-labelledby="h-search">
      <h2 id="h-search">{tr("网页搜索")}</h2>
      <p className={styles.hint}>
        {tr("不花钱查「英文怎么说」和例句：没配 AI 时点这两张卡片的标题，用默认引擎搜；配了 AI 也可以右键标题挑引擎搜。Lens 只打开网页，不抓取搜索结果。")}
      </p>
      <label className={styles.row}>
        <span>{tr("默认搜索引擎")}</span>
        <select value={current.id} onChange={(e) => void update({ search: { engine: e.target.value } })}>
          {allEngines(custom).map((e) => (
            <option key={e.id} value={e.id}>
              {engineName(e)}
            </option>
          ))}
        </select>
      </label>
      <fieldset className={styles.fieldset}>
        <legend>{tr("在哪打开")}</legend>
        {(
          [
            ["lens", "Lens 网页窗口", "不用切到浏览器，窗口一直复用"],
            ["browser", "系统浏览器", "能用浏览器里登录的账号和插件"],
          ] as const
        ).map(([id, label, hint]) => (
          <label key={id} className={styles.radioRow}>
            <input type="radio" name="search-open" checked={(search.openIn ?? "lens") === id} onChange={() => void update({ search: { openIn: id } })} />
            <span>
              {tr(label)}
              <small>{tr(hint)}</small>
            </span>
          </label>
        ))}
      </fieldset>
      <fieldset className={styles.fieldset}>
        <legend>{tr("自定义搜索引擎")}</legend>
        <p className={styles.hint}>{tr("网址里用 {word} 代表要搜的内容，例如 https://dict.youdao.com/result?word={word}&lang=en。自定义引擎只填原词，不加「英文怎么说」「例句」。")}</p>
        {custom.map((c) => (
          <div key={c.id} className={styles.audienceRow}>
            <span>{c.name}</span>
            <code className={styles.engineUrl}>{c.template}</code>
            <button type="button" className={styles.ghost} onClick={() => remove(c.id)}>
              {tr("删除")}
            </button>
          </div>
        ))}
        <div className={styles.audienceRow}>
          <input aria-label={tr("引擎名称")} value={name} placeholder={tr("名称")} onChange={(e) => setName(e.target.value)} />
          <input
            aria-label={tr("网址模板")}
            value={template}
            placeholder="https://…{word}…"
            onChange={(e) => setTemplate(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && add()}
          />
          <button type="button" className={styles.ghost} onClick={add}>
            {tr("添加")}
          </button>
        </div>
        {error && (
          <p className={styles.hint} data-error="" role="alert">
            {error}
          </p>
        )}
      </fieldset>
    </section>
  );
}
