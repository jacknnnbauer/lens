// 设置 › 网页搜索：默认引擎、自定义引擎、在哪打开。
// 「英文怎么说」和「AI 双语例句」没配 AI 时点标题用默认引擎搜；右键标题可以挑引擎。

import { useState } from "react";
import { tr } from "../../i18n";
import { useSettings } from "../../stores/settings";
import { BUILTIN_ENGINES, allEngines, engineName, pickEngine, templateError, type SearchEngine } from "../../search/engines";
import { Card, Fold, Section, Select } from "./rows";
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
    <Section id="search" title={tr("网页搜索")} intro={tr("没配 AI 时，点「英文怎么说」「双语例句」的标题就用它搜。")}>
      <Card title={tr("搜索引擎")}>
        <Select
          label="默认搜索引擎"
          hint="不花钱查「英文怎么说」和例句：没配 AI 时点这两张卡片的标题，用默认引擎搜；配了 AI 也可以右键标题挑引擎搜。Lens 只打开网页，不抓取搜索结果。"
          value={current.id}
          options={allEngines(custom).map((e) => [e.id, engineName(e)] as [string, string])}
          onChange={(engine) => void update({ search: { engine } })}
        />
        <Select
          label="在哪打开"
          hint="Lens 网页窗口：不用切到浏览器，窗口一直复用。系统浏览器：能用浏览器里登录的账号和插件。"
          value={search.openIn ?? "lens"}
          options={[
            ["lens", "Lens 网页窗口"],
            ["browser", "系统浏览器"],
          ]}
          onChange={(openIn) => void update({ search: { openIn } })}
        />
        <Fold label={tr("自定义搜索引擎")} value={custom.length ? tr("{n} 个", { n: custom.length }) : tr("没有")}>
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
        </Fold>
      </Card>
    </Section>
  );
}
