// 设置 › AI 服务：用哪家（模型、地址、Key）、双语例句、自动运行、英文怎么说的对象、COCA 词频表、用量。

import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Fragment, useEffect, useState } from "react";
import { findService, SERVICES, type AiService } from "../../ai/services";
import { CLAUSE_GROUPS, CLAUSES, LENGTHS, normalizeClauses } from "../../ai/style";
import { importCocaPdf } from "../../coca/importCocaPdf";
import { tr } from "../../i18n";
import { aiKeySaved, aiSetKey, aiTest, aiUsage, aiUsageClear, cocaImport, cocaStatus, type CocaStatus, type ModelUsage, type UsageSummary } from "../../ipc/ai";
import type { AiPrefs, Audience } from "../../ipc/settings";
import { PdfPasswordError } from "../../pdf/pdfjs";
import { useSettings } from "../../stores/settings";
import { Card, Fold, Row, Section, Select, Toggle } from "./rows";
import styles from "./SettingsPage.module.css";

const serviceChoices = () => SERVICES.map((s) => [s.id, s.free ? `${tr(s.name)} · ${tr("免费")}` : tr(s.name)] as [string, string]);

/** AI 例句的句型：不勾 = 不限；勾了每种各一句 */
function ClausePicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const on = new Set(value);
  const toggle = (id: string, checked: boolean) => onChange(normalizeClauses(checked ? [...value, id] : value.filter((x) => x !== id)));
  return (
    <Fold label={tr("指定句型")} value={value.length ? tr("已选 {n} 种", { n: value.length }) : tr("不指定")}>
      <p className={styles.hint}>
        {value.length
          ? tr("已选 {n} 种：每种各生成一句，「每次生成」不起作用。", { n: value.length })
          : tr("不勾选时由 AI 自由变化句式。勾选后每种从句各生成一句。")}{" "}
        <button type="button" className={styles.textBtn} onClick={() => onChange(CLAUSES.map((c) => c.id))}>
          {tr("全选")}
        </button>{" "}
        <button type="button" className={styles.textBtn} disabled={!value.length} onClick={() => onChange([])}>
          {tr("清空")}
        </button>
      </p>
      {CLAUSE_GROUPS.map((g) => (
        <div key={g} role="group" aria-label={tr(g)}>
          <span className={styles.chipsName}>{tr(g)}</span>
          <div className={styles.chips}>
            {CLAUSES.filter((c) => c.group === g).map((c) => (
              <label key={c.id} className={styles.chip} data-checked={on.has(c.id) || undefined}>
                <input type="checkbox" className="sr-only" checked={on.has(c.id)} onChange={(e) => toggle(c.id, e.target.checked)} />
                <span>{tr(c.name)}</span>
              </label>
            ))}
          </div>
        </div>
      ))}
    </Fold>
  );
}

/** 一家服务的 Key 一行：填、存、删，旁边测试连接。translate：整句翻译用的那家 */
function ServiceKey({ service, translate = false }: { service: AiService; translate?: boolean }) {
  const [key, setKey] = useState("");
  // 还没问到时为 null
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [testing, setTesting] = useState(false);
  const serviceName = tr(service.name);
  const canTest = hasKey || !service.needsKey;
  // Key 按服务分开存：换了服务重新看这家有没有存过（等设置写回去再问）
  useEffect(() => {
    let alive = true;
    setKey("");
    setHasKey(null);
    setMessage(null);
    void useSettings
      .getState()
      .saved()
      .then(() => aiKeySaved(translate))
      .then(
        (k) => alive && setHasKey(k),
        () => alive && setHasKey(false),
      );
    return () => {
      alive = false;
    };
  }, [service.id, translate]);

  const testConnection = async () => {
    setTesting(true);
    setMessage({ text: tr("正在测试连接…") });
    try {
      await useSettings.getState().saved();
      const r = await aiTest(translate);
      setMessage({ text: tr("连接正常：{provider} · {model}，用时 {s} 秒", { provider: r.provider, model: r.model, s: (r.ms / 1000).toFixed(1) }) });
    } catch (e) {
      setMessage({ text: tr("连接失败：{msg}", { msg: String(e) }), error: true });
    } finally {
      setTesting(false);
    }
  };

  const saveKey = async (value: string | null) => {
    try {
      await useSettings.getState().saved();
      setHasKey(await aiSetKey(value, translate));
      setKey("");
      setMessage({ text: value ? tr("API Key 已保存到 Windows 凭据管理器") : tr("已删除 API Key") });
    } catch (e) {
      setMessage({ text: String(e), error: true });
    }
  };

  // 问到了再画：还没填的一上来就展开，填过的收着
  if (hasKey === null) return null;
  return (
    <Fold
      key={service.id}
      label={tr("{name} API Key", { name: serviceName })}
      value={hasKey ? tr("已保存") : service.needsKey ? tr("还没填") : tr("不用填")}
      start={!hasKey && service.needsKey}
    >
      <div className={styles.keyRow}>
        <input
          type="password"
          value={key}
          placeholder={hasKey ? "••••••••" : "sk-…"}
          aria-label={tr("{name} API Key", { name: serviceName })}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setKey(e.target.value)}
        />
        <button type="button" className={styles.ghost} disabled={!key.trim()} onClick={() => void saveKey(key)}>
          {tr("保存")}
        </button>
        {canTest && (
          <button type="button" className={styles.ghost} disabled={testing} onClick={() => void testConnection()} title={tr("用当前模型发一句最短的请求，检查网络、API Key 和模型名")}>
            {tr("测试连接")}
          </button>
        )}
        {hasKey && (
          <button type="button" className={styles.ghost} onClick={() => void saveKey(null)}>
            {tr("删除")}
          </button>
        )}
      </div>
      <p className={styles.hint} role={message?.error ? "alert" : "status"} data-error={message?.error || undefined}>
        {message?.text ?? (hasKey || !service.needsKey ? tr("Key 存在 Windows 凭据管理器里，不写进设置文件。") : tr(service.hint))}
      </p>
    </Fold>
  );
}

/** 模型一行：DeepSeek 从两个里挑，其他服务自己填 */
function ServiceModel({ service, value, hint, onChange }: { service: AiService; value: string; hint?: string; onChange: (v: string) => void }) {
  if (service.id === "deepseek")
    return (
      <Select
        label="模型"
        hint={hint}
        value={value || service.model}
        options={[
          ["deepseek-flash", "DeepSeek Flash（默认，快、便宜）"],
          ["deepseek-v4-pro", "DeepSeek V4 Pro（质量更好）"],
        ]}
        onChange={onChange}
      />
    );
  return (
    <Row label={tr("模型")} hint={hint && tr(hint)} asLabel>
      <input aria-label={tr("模型")} value={value} placeholder={service.model || tr("照服务商给的模型名填")} spellCheck={false} onChange={(e) => onChange(e.target.value)} />
    </Row>
  );
}

function ServiceAddress({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Row label={tr("地址")} hint={tr("OpenAI 兼容接口，到 /v1 为止，如 https://api.moonshot.cn/v1")}>
      <input aria-label={tr("地址")} value={value} placeholder="https://…/v1" spellCheck={false} onChange={(e) => onChange(e.target.value)} />
    </Row>
  );
}

/** 整句翻译可以单独选一家服务（比如只会翻译的本机模型） */
function TranslateService({ ai, setAi }: { ai: AiPrefs; setAi: (p: Partial<AiPrefs>) => void }) {
  const id = ai.translateService ?? "";
  const service = id ? findService(id) : null;
  return (
    <>
      <Select
        id="set-translate"
        label="翻译单独用"
        hint="只管整句翻译，其他 AI 功能不变"
        value={service?.id ?? ""}
        options={[["", tr("和上面一样")], ...serviceChoices()]}
        onChange={(v) => setAi({ translateService: v, translateModel: "" })}
      />
      {service && (
        <ServiceModel
          service={service}
          value={ai.translateModel ?? ""}
          hint="可以用专门的翻译模型，如 Hy-MT3：装好 Ollama 后运行 ollama run hf.co/tencent/Hy-MT3-7B-GGUF:Q4_K_M（约 5 GB），这里选 Ollama，模型名填 hf.co/tencent/Hy-MT3-7B-GGUF:Q4_K_M。"
          onChange={(v) => setAi({ translateModel: v })}
        />
      )}
      {service?.id === "custom" && <ServiceAddress value={ai.translateBaseUrl ?? ""} onChange={(v) => setAi({ translateBaseUrl: v })} />}
      {service && (service.id === "custom" || service.id !== findService(ai.service).id) && <ServiceKey service={service} translate />}
    </>
  );
}

/** 设置 › AI 服务：COCA 词频表导入、用哪家 AI 服务（地址、模型、Key） */
export function AiSettings() {
  const ai = useSettings((s) => s.settings?.ai);
  const update = useSettings((s) => s.update);
  const [coca, setCoca] = useState<CocaStatus | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  useEffect(() => {
    cocaStatus().then(setCoca, () => setCoca(null));
  }, []);
  const [cocaBusy, setCocaBusy] = useState(false);

  if (!ai) return null;
  const setAi = (p: Partial<AiPrefs>) => update({ ai: p });
  const service = findService(ai.service);

  const importCoca = async () => {
    const path = await openDialog({ multiple: false, title: tr("选择 COCA 词表"), filters: [{ name: tr("COCA 词频表 PDF 或 JSON"), extensions: ["pdf", "json"] }] });
    if (typeof path !== "string") return;
    setCocaBusy(true);
    try {
      const st = /\.pdf$/i.test(path)
        ? await importCocaPdf(path, (done, total) => {
            if (done % 20 === 0 || done === total) setMessage({ text: tr("正在读取 PDF：{done} / {total} 页", { done, total }) });
          })
        : await cocaImport(path);
      setCoca(st);
      setMessage({ text: tr("已导入 COCA 词频表：{n} 个词条", { n: st.entries.toLocaleString() }) });
    } catch (e) {
      const text = e instanceof PdfPasswordError ? tr("这个 PDF 设了打开密码，Lens 打不开。") : e instanceof Error ? e.message : String(e);
      setMessage({ text, error: true });
    } finally {
      setCocaBusy(false);
    }
  };

  return (
    <Section id="ai" title={tr("AI 服务")} intro={tr("例句、翻译、长难句拆解、英文怎么说都用它。")}>
      <Card title={tr("服务")}>
        <Select label="AI 服务" hint={service.hint} value={service.id} options={serviceChoices()} onChange={(v) => setAi({ service: v, serviceModel: "" })} />
        <ServiceModel service={service} value={(service.id === "deepseek" ? ai.deepseekModel : ai.serviceModel) ?? ""} onChange={(v) => setAi(service.id === "deepseek" ? { deepseekModel: v } : { serviceModel: v })} />
        {service.id === "custom" && <ServiceAddress value={ai.baseUrl ?? ""} onChange={(v) => setAi({ baseUrl: v })} />}
        <ServiceKey service={service} />
        <TranslateService ai={ai} setAi={setAi} />
      </Card>

      <Card title={tr("双语例句")} hint={tr("AI 双语例句发给 AI 服务的只有：单词、首部词典的简释、COCA 搭配词，不发送语境句；生词本任何时候都不发送。")}>
        <Select
          label="每次生成"
          value={ai.count}
          options={[
            [3, "3 句"],
            [5, "5 句"],
            [8, "8 句"],
          ]}
          onChange={(v) => setAi({ count: v })}
        />
        <Select label="例句长度" value={ai.length ?? "medium"} options={LENGTHS} onChange={(v) => setAi({ length: v })} />
        <Toggle label="查词后自动生成" hint="关闭时点右侧栏的「AI 双语例句」标题才调用，再点一下标题重新生成；生成过的词直接显示缓存" checked={ai.auto} onChange={(v) => setAi({ auto: v })} />
        <ClausePicker value={normalizeClauses(ai.clauses)} onChange={(clauses) => setAi({ clauses })} />
      </Card>

      <Card title={tr("翻译与阅读")} hint={tr("「英文怎么说」会发送你输入的内容和所选对象的描述；「拆解」「翻译」会发送要翻的句子和前后各一句。")}>
        <Toggle label="整句自动翻译" hint="查词页输入一整句、小窗划到句子，或者词典里都没查到时，直接翻成中文；关闭时点「翻译」标题才调用。翻过的句子直接显示缓存" checked={ai.translateAuto ?? true} onChange={(v) => setAi({ translateAuto: v })} />
        <Toggle
          label="续读时用 AI 写前情提要"
          hint="隔 3 天以上再打开一本书时，把读到的地方之前约 3000 词发给 AI，概括成几条要点、列出出场人物；同一处只生成一次。关着时只显示最后读到的原文、最近的划线和精读本里的摘要"
          checked={ai.recap ?? false}
          onChange={(v) => setAi({ recap: v })}
        />
        <Audiences />
      </Card>

      <Card title={tr("词频与用量")}>
        <Row
          label={tr("COCA 2 万词频表")}
          hint={tr("右侧栏显示当前词的 COCA 词频、语体与搭配。选择词频表 PDF（或解析好的 coca20k.json）。")}
          note={message?.text ?? (coca?.loaded ? tr("已导入 · {n} 个词条", { n: coca.entries.toLocaleString() }) : tr("未导入"))}
          noteRole={message?.error ? "alert" : "status"}
        >
          <button type="button" className={styles.ghost} disabled={cocaBusy} onClick={() => void importCoca()}>
            {coca?.loaded ? tr("重新导入…") : tr("导入…")}
          </button>
        </Row>
        <AiUsageStats />
      </Card>
    </Section>
  );
}

/** 设置 › AI › 英文怎么说的对象：名字 + 一行描述，可增删改 */
function Audiences() {
  const list = useSettings((s) => s.settings?.expression?.audiences) ?? [];
  const last = useSettings((s) => s.settings?.expression?.lastAudience) ?? "";
  const update = useSettings((s) => s.update);
  const save = (audiences: Audience[], lastAudience = last) => update({ expression: { audiences, lastAudience } });
  const edit = (id: string, patch: Partial<Audience>) => save(list.map((a) => (a.id === id ? { ...a, ...patch } : a)));
  return (
    <Fold id="set-expression" label={tr("英文怎么说 · 对象")} value={list.length ? tr("{n} 个", { n: list.length }) : tr("没有")}>
      <p className={styles.hint}>{tr("选了对象后，五种说法会按这个人调整用词、长度和礼貌程度。描述写清楚对方英语水平、身份和关系。")}</p>
      {list.map((a) => (
        <div key={a.id} className={styles.audienceRow}>
          <input aria-label={tr("对象名字")} value={a.name} placeholder={tr("名字")} onChange={(e) => edit(a.id, { name: e.target.value })} />
          <input aria-label={tr("对象描述")} value={a.note} placeholder={tr("英语水平、身份、关系")} onChange={(e) => edit(a.id, { note: e.target.value })} />
          <button
            type="button"
            className={styles.ghost}
            onClick={() =>
              save(
                list.filter((x) => x.id !== a.id),
                last === a.id ? "" : last,
              )
            }
          >
            {tr("删除")}
          </button>
        </div>
      ))}
      <button type="button" className={styles.ghost} onClick={() => save([...list, { id: Date.now().toString(36), name: tr("新对象"), note: "" }])}>
        {tr("添加对象")}
      </button>
    </Fold>
  );
}

/** token 数简写：12.3k、1.2M */
function tokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function usd(n: number): string {
  if (n === 0) return "$0";
  return n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
}

/** 设置 › AI 服务 › 用量与花费：按每次调用返回的 token 数和官方单价估算 */
function AiUsageStats() {
  const [data, setData] = useState<UsageSummary | null>(null);
  const [confirm, setConfirm] = useState(false);
  const load = () => {
    const d = new Date();
    const monthStart = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    aiUsage(monthStart).then(setData, () => setData(null));
  };
  useEffect(load, []);
  if (!data) return null;
  const line = (u: ModelUsage) =>
    tr("{calls} 次 · 输入 {input} · 输出 {output} tokens · 约 {cost}", {
      calls: u.calls,
      input: tokens(u.input + u.cached),
      output: tokens(u.output),
      cost: usd(u.costUsd),
    });
  if (data.total.calls === 0) return <Row label={tr("用量与花费（估算）")} hint={tr("还没有调用过 AI。每次生成例句后，这里会记下用了多少 token、大约花了多少钱。")} />;
  return (
    <Fold label={tr("用量与花费（估算）")} value={tr("本月约 {cost}", { cost: usd(data.month.costUsd) })}>
      <dl className={styles.usageList}>
        <dt>{tr("本月")}</dt>
        <dd>{line(data.month)}</dd>
        <dt>{tr("累计")}</dt>
        <dd>
          {line(data.total)}
          {data.since && <small>{tr("（自 {date} 起）", { date: new Date(data.since).toLocaleDateString() })}</small>}
        </dd>
        {data.models.map((m) => (
          <Fragment key={m.model}>
            <dt>{m.model}</dt>
            <dd>{line(m)}</dd>
          </Fragment>
        ))}
      </dl>
      <p className={styles.hint}>
        {tr("按每次调用返回的 token 数和官方单价估算（2026 年 10 月价格；DeepSeek 按调用时段区分高峰与半价时段），实际以服务商账单为准。只统计例句生成，缓存命中的词不再计费。")}
      </p>
      <div className={styles.buttons}>
        {confirm ? (
          <>
            <button type="button" className={styles.ghost} onClick={() => void aiUsageClear().then(() => (setConfirm(false), load()))}>
              {tr("确认清零")}
            </button>
            <button type="button" className={styles.ghost} onClick={() => setConfirm(false)}>
              {tr("取消")}
            </button>
          </>
        ) : (
          <button type="button" className={styles.ghost} onClick={() => setConfirm(true)}>
            {tr("清零")}
          </button>
        )}
      </div>
    </Fold>
  );
}
