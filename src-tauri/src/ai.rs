//! AI 服务（OpenAI 兼容的 chat/completions）：DeepSeek、OpenRouter、硅基流动、本机的 Ollama / LM Studio，或自定义地址。
//! 各项 AI 功能都从这里发请求；下面先是双语例句。
//! 提示里带上词典简释和 COCA 搭配词，让例句用真实、高频的搭配；输出用 JSON Output 模式
//! （response_format = json_object，提示里给出格式示例）。
//! API Key 存在 Windows 凭据管理器（与在线词典的 Key 同一处），结果按（词, 模型）缓存在数据库里。

use std::time::Duration;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::error::{Error, Result};

/// 一家 AI 服务的预设
#[derive(Debug, PartialEq)]
pub struct Preset {
    pub id: &'static str,
    pub name: &'static str,
    /// OpenAI 兼容地址，到 /v1（DeepSeek 没有 /v1）为止；自定义为空
    pub base_url: &'static str,
    /// 默认模型；自定义为空
    pub model: &'static str,
    /// 要不要 API Key（本机服务不要）
    pub needs_key: bool,
}

pub const PRESETS: [Preset; 6] = [
    Preset { id: "deepseek", name: "DeepSeek", base_url: "https://api.deepseek.com", model: "deepseek-flash", needs_key: true },
    // openrouter/free：在当时可用的免费模型里随机挑一个
    Preset { id: "openrouter", name: "OpenRouter", base_url: "https://openrouter.ai/api/v1", model: "openrouter/free", needs_key: true },
    Preset { id: "siliconflow", name: "硅基流动", base_url: "https://api.siliconflow.cn/v1", model: "Qwen/Qwen3-8B", needs_key: true },
    Preset { id: "ollama", name: "Ollama", base_url: "http://localhost:11434/v1", model: "qwen3:8b", needs_key: false },
    Preset { id: "lmstudio", name: "LM Studio", base_url: "http://localhost:1234/v1", model: "", needs_key: false },
    Preset { id: "custom", name: "自定义服务", base_url: "", model: "", needs_key: false },
];

/// 按 id 找预设；不认识的按 DeepSeek
pub fn preset(id: &str) -> &'static Preset {
    PRESETS.iter().find(|p| p.id == id).unwrap_or(&PRESETS[0])
}

/// 凭据管理器里这家服务的 Key 条目名（`Lens/online/` 前缀下）；DeepSeek 沿用旧条目
pub fn key_id(service: &str) -> String {
    format!("ai-{}", preset(service).id)
}

/// 一项功能用的服务设置和它的 Key 条目名。翻译可以单独选一家；同一家服务共用一个 Key，
/// 自定义服务两处可能不是同一个地址，Key 分开存
pub fn pick(cfg: &crate::settings::Ai, translate: bool) -> (crate::settings::Ai, String) {
    if !translate || cfg.translate_service.is_empty() {
        return (cfg.clone(), key_id(&cfg.service));
    }
    let own = cfg.for_translation();
    let id = if own.preset().id == "custom" { "ai-custom-translate".into() } else { key_id(&own.service) };
    (own, id)
}

/// 一次调用要用的连接：地址、Key、模型、服务名（报错和记账用）
#[derive(Debug, Clone)]
pub struct Conn {
    pub endpoint: String,
    pub key: Option<String>,
    pub model: String,
    pub name: String,
    /// 预设的 id（deepseek / openrouter / …）
    pub service: &'static str,
}

/// 由设置和 Key 组出连接；缺地址、缺模型、要 Key 却没有时报错
pub fn connect(cfg: &crate::settings::Ai, key: Option<String>) -> Result<Conn> {
    let p = cfg.preset();
    let name = crate::i18n::t(p.name, if p.id == "siliconflow" { "SiliconFlow" } else if p.id == "custom" { "Custom service" } else { p.name }).to_string();
    let base = if p.id == "custom" { cfg.base_url.trim() } else { p.base_url };
    if base.is_empty() {
        return Err(Error::Online(crate::i18n::t("还没有填写 AI 服务的地址（设置 › AI 服务）", "No AI service address yet (Settings › AI)").into()));
    }
    let model = cfg.active_model();
    if model.is_empty() {
        return Err(Error::Online(crate::i18n::t("还没有填写模型名（设置 › AI 服务）", "No model name yet (Settings › AI)").into()));
    }
    let key = key.map(|k| k.trim().to_string()).filter(|k| !k.is_empty());
    if p.needs_key && key.is_none() {
        return Err(Error::Online(crate::tf!("还没有填写 {} API Key（设置 › AI 服务）", "No {} API key yet (Settings › AI)", name)));
    }
    let base = base.trim_end_matches('/');
    let endpoint = if base.ends_with("/chat/completions") { base.to_string() } else { format!("{base}/chat/completions") };
    Ok(Conn { endpoint, key, model, name, service: p.id })
}

/// 按当前设置连接：读设置和这家服务的 Key
pub fn conn(state: &crate::app_state::AppState) -> Result<Conn> {
    conn_for(state, false)
}

/// `translate`：整句翻译用的那一家
pub fn conn_for(state: &crate::app_state::AppState, translate: bool) -> Result<Conn> {
    let (cfg, id) = pick(&state.settings.get()?.ai, translate);
    connect(&cfg, crate::online::credentials::read(&id)?)
}

/// 当前服务有没有可用的 Key（不要 Key 的服务算有）
pub fn has_key(cfg: &crate::settings::Ai) -> bool {
    ready(cfg, &key_id(&cfg.service))
}

/// 这份设置配 `id` 这一条 Key 能不能用
pub fn ready(cfg: &crate::settings::Ai, id: &str) -> bool {
    // 自定义服务没填地址：还不能用（界面上据此改走网页搜索）
    if cfg.service == "custom" && cfg.base_url.trim().is_empty() {
        return false;
    }
    !cfg.preset().needs_key || crate::online::credentials::read(id).ok().flatten().is_some()
}

/// 从模型的回答里取出 JSON：去掉 <think> 思考段、```json 包裹和前后的客套话
pub fn json_part(text: &str) -> &str {
    let t = match text.rfind("</think>") {
        Some(i) => &text[i + "</think>".len()..],
        None => text,
    };
    match (t.find('{'), t.rfind('}')) {
        (Some(a), Some(b)) if a < b => &t[a..=b],
        _ => text.trim(),
    }
}
/// 旧版另一家 AI 服务的 Key 条目名
const OLD_AI_KEY_ID: &str = "ai-anthropic";

/// 0.42.0 起只用 DeepSeek：启动时清掉旧版留在凭据管理器里的 Key（界面上已经没有地方能删它）。没有这一条时什么也不做
pub fn forget_old_ai_key() {
    if let Err(e) = crate::online::credentials::delete(OLD_AI_KEY_ID) {
        tracing::warn!(error = %e, "清除旧的 AI API Key 失败");
    }
}

const TIMEOUT: Duration = Duration::from_secs(90);

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Example {
    pub en: String,
    pub zh: String,
    /// 例句用到的搭配（来自 COCA 或常见搭配）
    #[serde(default)]
    pub collocation: String,
    /// 指定了句型时：这句是哪种从句（CLAUSES 里的 id）；旧缓存没有
    #[serde(default)]
    pub clause: String,
}

/// 可指定的 15 种从句：(id, 给模型看的英文名)
pub const CLAUSES: [(&str, &str); 15] = [
    ("subject", "subject clause (noun clause as subject)"),
    ("object", "object clause (noun clause as object)"),
    ("predicative", "predicative clause (noun clause after a linking verb)"),
    ("appositive", "appositive clause (that-clause explaining a noun such as fact, news, idea)"),
    ("restrictive", "restrictive (defining) relative clause"),
    ("nonrestrictive", "non-restrictive (non-defining) relative clause, set off by commas"),
    ("time", "adverbial clause of time"),
    ("place", "adverbial clause of place"),
    ("reason", "adverbial clause of reason"),
    ("condition", "conditional clause"),
    ("purpose", "adverbial clause of purpose"),
    ("result", "adverbial clause of result"),
    ("concession", "concessive clause"),
    ("comparison", "comparative clause"),
    ("manner", "adverbial clause of manner"),
];

/// 例句的长度与句型（来自设置）
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Style {
    /// short | medium | long
    pub length: &'static str,
    /// 按 CLAUSES 顺序、去重后的句型 id
    pub clauses: Vec<String>,
}

impl Default for Style {
    fn default() -> Self {
        Self { length: "medium", clauses: Vec::new() }
    }
}

impl Style {
    /// 规整：未知长度当适中，未知句型丢掉，按清单顺序去重
    pub fn new(length: &str, clauses: &[String]) -> Self {
        let length = match length {
            "short" => "short",
            "long" => "long",
            _ => "medium",
        };
        let clauses = CLAUSES.iter().filter(|(id, _)| clauses.iter().any(|c| c == id)).map(|(id, _)| (*id).to_string()).collect();
        Self { length, clauses }
    }

    /// 缓存键：适中且不限句型为空串（和旧缓存一致）
    pub fn key(&self) -> String {
        if self.length == "medium" && self.clauses.is_empty() {
            return String::new();
        }
        format!("{}|{}", self.length, self.clauses.join(","))
    }

    fn words(&self) -> &'static str {
        match self.length {
            "short" => "5–10 words",
            "long" => "20–35 words",
            _ => "8–22 words",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Examples {
    pub word: String,
    pub model: String,
    pub examples: Vec<Example>,
    /// 来自缓存时的生成时间
    pub cached_at: Option<i64>,
}

pub const SYSTEM: &str = "You write example sentences for a Chinese learner's English dictionary app. \
Sentences must sound like natural, contemporary American English that a native speaker would actually write or say. \
Build each sentence around a real, high-frequency collocation of the headword; prefer the COCA collocations provided, \
and never invent unusual word combinations. Vary the senses, structures and contexts (daily life, work, news, academic). \
Give a faithful, natural Simplified Chinese translation of each sentence, \
not a word-by-word gloss. In `collocation`, write the exact collocation the sentence uses, e.g. \"generation gap\".";

pub fn prompt(word: &str, brief: Option<&str>, collocations: &str, count: usize, style: &Style) -> String {
    let mut p = format!("Headword: {word}\n");
    if let Some(b) = brief.filter(|b| !b.trim().is_empty()) {
        p.push_str(&format!("Dictionary gloss: {}\n", b.trim()));
    }
    if collocations.is_empty() {
        p.push_str("No COCA data for this word; use its most common collocations.\n");
    } else {
        p.push_str(&format!("COCA collocations (most frequent first):\n{collocations}\n"));
    }
    p.push_str(&format!("\nEach sentence should be {} long.", style.words()));
    if style.clauses.is_empty() {
        p.push_str(&format!("\nWrite {count} example sentences. Leave `clause` empty."));
    } else {
        p.push_str(&format!(
            "\nWrite {} example sentences, exactly one for each clause type below, in this order. \
Each sentence must really contain that type of clause, used correctly, and must use the headword. \
Set `clause` to the id before the colon.\n",
            style.clauses.len()
        ));
        for id in &style.clauses {
            let name = CLAUSES.iter().find(|(c, _)| c == id).map(|(_, n)| *n).unwrap_or_default();
            p.push_str(&format!("- {id}: {name}\n"));
        }
    }
    p
}

// —— 用量与花费 ——

/// 一次调用用掉的 token（输入里缓存命中的部分单独算，价格低得多）
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub input: u64,
    pub cached: u64,
    pub output: u64,
}

/// 每百万 token 的美元价格：(输入, 缓存命中的输入, 输出)。
/// 取自 api-docs.deepseek.com（高峰价，非高峰减半）。2026-10 核对。
fn price(model: &str) -> Option<(f64, f64, f64)> {
    Some(match model {
        "deepseek-flash" | "deepseek-v4-flash" => (0.30, 0.006, 1.20),
        "deepseek-v4-pro" => (1.32, 0.044, 3.96),
        _ => return None,
    })
}

/// DeepSeek 高峰时段：周一至周五 UTC 01:00–04:00、06:00–10:00；其余时间半价
pub fn deepseek_peak(ms: i64) -> bool {
    let secs = ms.div_euclid(1000);
    let day = secs.div_euclid(86_400);
    // 1970-01-01 是周四：0 = 周四 … 用 (day + 3) % 7 得到 0 = 周一
    let weekday = (day + 3).rem_euclid(7);
    let hour = secs.rem_euclid(86_400) / 3600;
    weekday < 5 && ((1..4).contains(&hour) || (6..10).contains(&hour))
}

/// 估算花费（美元）；不认识的模型返回 0
pub fn cost_usd(model: &str, u: Usage, at_ms: i64) -> f64 {
    let Some((input, cached, output)) = price(model) else { return 0.0 };
    let factor = if deepseek_peak(at_ms) { 1.0 } else { 0.5 };
    (u.input as f64 * input + u.cached as f64 * cached + u.output as f64 * output) / 1_000_000.0 * factor
}

/// 从响应里取 usage：prompt_cache_miss_tokens / prompt_cache_hit_tokens / completion_tokens
pub fn usage_of(v: &Value) -> Usage {
    let n = |p: &str| v.pointer(p).and_then(Value::as_u64).unwrap_or(0);
    let hit = n("/usage/prompt_cache_hit_tokens");
    let miss = v.pointer("/usage/prompt_cache_miss_tokens").and_then(Value::as_u64).unwrap_or_else(|| n("/usage/prompt_tokens").saturating_sub(hit));
    Usage { input: miss, cached: hit, output: n("/usage/completion_tokens") }
}

/// DeepSeek 的 JSON Output 要求提示里出现 "json" 并给出格式示例
const JSON_FORMAT: &str = "Reply with JSON only, in exactly this format:\n\
{\"examples\": [{\"en\": \"English sentence\", \"zh\": \"中文翻译\", \"collocation\": \"generation gap\", \"clause\": \"\"}]}";

pub fn request_body(model: &str, word: &str, brief: Option<&str>, collocations: &str, count: usize, style: &Style) -> Value {
    json!({
        "model": model,
        "max_tokens": 4000,
        "messages": [
            { "role": "system", "content": format!("{SYSTEM}\n\n{JSON_FORMAT}") },
            { "role": "user", "content": prompt(word, brief, collocations, count, style) }
        ],
        "response_format": { "type": "json_object" },
        "stream": false
    })
}

fn parse_examples(text: &str) -> Result<Vec<Example>> {
    #[derive(Deserialize)]
    struct Out {
        examples: Vec<Example>,
    }
    let out: Out = serde_json::from_str(text).map_err(|e| Error::Online(crate::tf!("无法解析模型输出：{}", "Could not parse the model output: {}", e)))?;
    Ok(out.examples.into_iter().filter(|e| !e.en.trim().is_empty()).collect())
}

/// 解析 OpenAI 兼容的 chat/completions 响应（正式调用走 settle；这里留给测试检查解析规则）
#[cfg(test)]
pub fn parse_chat_response(v: &Value) -> Result<Vec<Example>> {
    let choice = v.pointer("/choices/0").ok_or_else(|| Error::Online(crate::i18n::t("模型没有返回内容", "The model returned no content").into()))?;
    if choice.get("finish_reason").and_then(Value::as_str) == Some("length") {
        return Err(Error::Online(crate::i18n::t("输出被截断，请重试", "The output was cut off. Please try again").into()));
    }
    let text = choice
        .pointer("/message/content")
        .and_then(Value::as_str)
        .filter(|t| !t.trim().is_empty())
        // JSON Output 模式偶尔返回空内容（官方文档注明），提示重试
        .ok_or_else(|| Error::Online(crate::i18n::t("模型返回了空内容，请重试", "The model returned an empty reply. Please try again").into()))?;
    parse_examples(text)
}

fn http_error(name: &str, status: u16, body: &str) -> Error {
    let detail = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| v.pointer("/error/message").and_then(Value::as_str).map(str::to_string))
        // 没有标准的错误信息时带上返回内容的开头，方便排查
        .unwrap_or_else(|| body.trim().chars().take(200).collect());
    let msg = match status {
        401 => crate::i18n::t("API Key 无效，请在设置 › AI 服务里重新填写", "The API key is invalid. Re-enter it in Settings › AI").to_string(),
        402 => crate::i18n::t("账户余额不足，请先充值", "Insufficient balance. Please top up your account").to_string(),
        403 => crate::tf!("没有权限：{}", "Permission denied: {}", detail),
        404 => crate::tf!("找不到模型：{}", "Model not found: {}", detail),
        // OpenRouter 免费模型每天的次数用完了：说清楚什么时候恢复
        429 if detail.contains("per-day") => crate::tf!(
            "{} 今天的免费次数用完了（未充值的账户每天 50 次），北京时间 8 点（UTC 0 点）恢复；在 OpenRouter 充值 10 美元后每天 1000 次",
            "{} free requests for today are used up (50 a day without credit). They reset at 00:00 UTC; adding $10 of credit raises the limit to 1000 a day",
            name
        ),
        // 免费模型的每分钟、每天次数用完了也是 429
        429 => crate::tf!("{} 请求太频繁或今天的免费额度用完了，稍后再试：{}", "{} rate limit or today's free quota reached. Try again later: {}", name, detail),
        500..=599 => crate::tf!("{} 服务暂时不可用，稍后再试", "The {} service is temporarily unavailable. Try again later", name),
        _ => crate::tf!("请求失败（{}）：{}", "Request failed ({}): {}", status, detail),
    };
    Error::Online(msg)
}

/// AI 请求专用的网络客户端：免费服务、本机模型都可能慢，连接给 20 秒；
/// 空闲连接 15 秒就丢掉，免得复用一条已被服务器关掉的连接（第二次请求「error sending request」）
fn ai_client() -> &'static reqwest::Client {
    static CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .user_agent(concat!("Lens/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(Duration::from_secs(20))
            .pool_idle_timeout(Duration::from_secs(15))
            .build()
            .unwrap_or_default()
    })
}

/// 发请求：认证头（有 Key 时）和 JSON 正文。`.json()` 已经带了 Content-Type，不能再加一个——
/// 重复的 Content-Type 会被 DeepSeek 拒绝（415）
fn request(client: &reqwest::Client, conn: &Conn, body: &Value) -> reqwest::RequestBuilder {
    let r = client.post(&conn.endpoint).json(body);
    match &conn.key {
        Some(k) => r.bearer_auth(k),
        None => r,
    }
}

/// 错误连同它的原因一起写出来（reqwest 只说「error sending request」，真正的原因在 source 里）
pub fn error_chain(e: &dyn std::error::Error) -> String {
    let mut parts = vec![e.to_string()];
    let mut cur = e.source();
    while let Some(c) = cur {
        let t = c.to_string();
        if !parts.iter().any(|p| p.contains(&t)) {
            parts.push(t);
        }
        cur = c.source();
    }
    parts.join("：")
}

/// 是不是 Ollama：选了它，或者自定义地址用的是它的端口（比如局域网里另一台电脑）
fn is_ollama(conn: &Conn) -> bool {
    conn.service == "ollama" || conn.endpoint.contains(":11434/")
}

/// 按服务调整请求：DeepSeek 原样；其他服务的免费、本机模型常是推理模型，先写一长段思考，
/// 输出上限放宽到 2 倍（最多 16000；放得太宽，慢的推理模型会想好几分钟）；OpenRouter 再把推理压到最低；
/// Ollama 直接关掉思考（qwen3 这类模型默认开着，思考也算在上限里，常常没写到答案就满了）
pub fn tuned(conn: &Conn, body: &Value) -> Value {
    let mut b = body.clone();
    if conn.service == "deepseek" {
        return b;
    }
    if let Some(mt) = b.get("max_tokens").and_then(Value::as_u64).filter(|&m| m >= 1000) {
        b["max_tokens"] = json!((mt * 2).min(16000));
    }
    if conn.service == "openrouter" {
        b["reasoning"] = json!({ "effort": "low" });
    }
    if is_ollama(conn) {
        b["reasoning_effort"] = json!("none");
    }
    b
}

fn slow(conn: &Conn) -> Error {
    Error::Online(crate::tf!("{} 等太久没有回应，再试一次", "{} took too long to answer. Please try again", conn.name))
}

async fn post(conn: &Conn, body: &Value, timeout: Duration) -> Result<(u16, String)> {
    let client = ai_client();
    let mut sent = request(client, conn, body).timeout(timeout).send().await;
    // 连接没建立起来（或刚好用到一条断掉的连接）：马上重试一次
    if matches!(&sent, Err(e) if e.is_connect() || (e.is_request() && !e.is_timeout())) {
        sent = request(client, conn, body).timeout(timeout).send().await;
    }
    let resp = sent.map_err(|e| {
        if e.is_timeout() {
            return slow(conn);
        }
        Error::Online(crate::tf!("连不上 {}：{}", "Could not reach {}: {}", conn.name, error_chain(&e)))
    })?;
    let status = resp.status().as_u16();
    let text = resp.text().await.map_err(|e| if e.is_timeout() { slow(conn) } else { Error::Online(error_chain(&e)) })?;
    Ok((status, text))
}

/// 不是每家都认的参数：JSON 模式、翻译模型的采样参数、关掉思考
const OPTIONAL: [&str; 4] = ["response_format", "top_k", "repetition_penalty", "reasoning_effort"];

/// 发请求并取回 JSON 响应。有的服务或模型不支持 JSON 模式（response_format）：
/// 被拒绝时去掉这一项再试一次（提示里本来就写了要输出 JSON）
async fn send(conn: &Conn, body: &Value, timeout: Duration) -> Result<Value> {
    let body = tuned(conn, body);
    // 免费、本机模型慢得多：多等一半，最多两分钟（免费路由偶尔挑到卡住的模型，等再久也没用，不如重试换一个）
    let timeout = if conn.service == "deepseek" { timeout } else { (timeout * 3 / 2).min(Duration::from_secs(120)).max(timeout) };
    let (mut status, mut text) = post(conn, &body, timeout).await?;
    if matches!(status, 400 | 422) {
        let mut plain = body.clone();
        if let Some(o) = plain.as_object_mut() {
            let had = o.len();
            o.retain(|k, _| !OPTIONAL.contains(&k.as_str()));
            if o.len() < had {
                (status, text) = post(conn, &plain, timeout).await?;
            }
        }
    }
    if !(200..300).contains(&status) {
        return Err(http_error(&conn.name, status, &text));
    }
    serde_json::from_str(&text).map_err(|e| Error::Online(e.to_string()))
}

/// 发请求、记账、取出模型的文字。非 DeepSeek 服务被截断时自动再要一次（免费路由每次换模型，常常就好了）
async fn ask(db: &crate::db::Db, conn: &Conn, label: &str, body: &Value, timeout: Duration) -> Result<(String, f64)> {
    let mut tries = if conn.service == "deepseek" { 1 } else { 2 };
    loop {
        tries -= 1;
        let v = send(conn, body, timeout).await?;
        match db.with_conn(|c| settle_text(c, conn, label, &v, crate::db::now_ms())) {
            Err(e) if tries > 0 && is_truncated(&e) => continue,
            r => return r,
        }
    }
}

/// 不要 JSON 的调用（专门的翻译模型）：返回模型写的原文（去掉思考段）和这次花费
pub async fn complete_text(db: &crate::db::Db, conn: &Conn, label: &str, body: &Value, timeout: Duration) -> Result<(String, f64)> {
    let (text, cost) = ask(db, conn, label, body, timeout).await?;
    let text = text.rfind("</think>").map_or(text.as_str(), |i| &text[i + "</think>".len()..]);
    Ok((text.trim().to_string(), cost))
}

/// 地址是不是本机：第一次要先把模型读进内存，等得久
pub fn is_local(conn: &Conn) -> bool {
    ["//localhost", "//127.0.0.1", "//[::1]"].iter().any(|h| conn.endpoint.contains(h))
}

/// 连通性测试：用当前模型发一句最短的请求（输出最多 16 个 token），确认网络、API Key、模型名都没问题。返回用量
pub async fn ping(conn: &Conn) -> Result<Usage> {
    let body = json!({
        "model": conn.model,
        "max_tokens": 16,
        "messages": [{ "role": "user", "content": "Reply with the single word OK." }],
        "stream": false
    });
    let v = send(conn, &body, Duration::from_secs(60)).await?;
    Ok(usage_of(&v))
}

/// 发送请求（body 来自 request_body）并解析。用量当场记账（失败的调用也记，见 settle）
pub async fn generate(db: &crate::db::Db, conn: &Conn, label: &str, body: &Value) -> Result<Vec<Example>> {
    parse_examples(json_part(&ask(db, conn, label, body, TIMEOUT).await?.0))
}

/// 模型已经回话（钱已经花了）：先把这次用量记进 ai_usage，再检查有没有截断、是不是空内容。
/// 这样截断、空内容、后面解析失败的调用也都算进用量统计。返回模型输出的文本和这次花费（美元）
fn settle_text(db: &Connection, ai: &Conn, label: &str, v: &Value, now: i64) -> Result<(String, f64)> {
    let cost = record_for(db, &ai.name, &ai.model, label, usage_of(v), now)?;
    if v.pointer("/choices/0/finish_reason").and_then(Value::as_str) == Some("length") {
        return Err(truncated_error(ai, v));
    }
    let out = v
        .pointer("/choices/0/message/content")
        .and_then(Value::as_str)
        .filter(|t| !t.trim().is_empty())
        // JSON Output 模式偶尔返回空内容（官方文档注明），提示重试
        .ok_or_else(|| Error::Online(crate::i18n::t("模型返回了空内容，请重试", "The model returned an empty reply. Please try again").into()))?;
    Ok((out.to_string(), cost))
}

const CUT_OFF: (&str, &str) = ("输出被截断", "The output was cut off");

/// 写到上限还没写完：说清楚写了多少，是不是花在思考上了
fn truncated_error(ai: &Conn, v: &Value) -> Error {
    let msg = |p: &str| v.pointer(p).and_then(Value::as_str).unwrap_or_default();
    let thinking = !msg("/choices/0/message/reasoning").is_empty()
        || !msg("/choices/0/message/reasoning_content").is_empty()
        || msg("/choices/0/message/content").contains("<think>");
    let used = usage_of(v).output;
    let head = crate::i18n::t(CUT_OFF.0, CUT_OFF.1);
    let why = if thinking {
        crate::tf!(
            "模型在思考上用完了额度（{} token），没写完答案。请在 {} 里关掉思考，或换一个不带思考的模型",
            "the model spent its allowance ({} tokens) thinking and never finished the answer. Turn thinking off in {}, or pick a model without it",
            used,
            ai.name
        )
    } else {
        crate::tf!("写了 {} token 还没写完。请重试，或换一个模型", "it stopped after {} tokens. Try again, or pick another model", used)
    };
    Error::Online(format!("{head}{}{why}", crate::i18n::t("：", ": ")))
}

/// 是不是「输出超过 max_tokens 被截断」：调用方可以把请求拆小再试
pub fn is_truncated(e: &Error) -> bool {
    matches!(e, Error::Online(m) if m.starts_with(CUT_OFF.0) || m.starts_with(CUT_OFF.1))
}

/// 通用的 JSON 输出调用（读前导读、精读本、拆解、英文怎么说用）：`system`、`user` 两段提示，JSON 模式输出
/// （`json_format` 是提示里要给的格式示例）。用量以 `label` 当场记账（失败也记）。返回模型输出的 JSON 文本和这次花费（美元）
#[allow(clippy::too_many_arguments)]
pub async fn complete_json(
    db: &crate::db::Db,
    conn: &Conn,
    label: &str,
    system: &str,
    user: &str,
    json_format: &str,
    max_tokens: u32,
    timeout: Duration,
) -> Result<(String, f64)> {
    let body = json!({
        "model": conn.model,
        "max_tokens": max_tokens,
        "messages": [
            { "role": "system", "content": format!("{system}\n\n{json_format}") },
            { "role": "user", "content": user }
        ],
        "response_format": { "type": "json_object" },
        "stream": false
    });
    let (text, cost) = ask(db, conn, label, &body, timeout).await?;
    Ok((json_part(&text).to_string(), cost))
}

// —— 用量记账（迁移 0006 的 ai_usage 表）——

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelUsage {
    pub model: String,
    pub calls: u64,
    pub input: u64,
    pub cached: u64,
    pub output: u64,
    pub cost_usd: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageSummary {
    /// 全部（按模型）
    pub models: Vec<ModelUsage>,
    pub total: ModelUsage,
    /// 本月（since 之后）
    pub month: ModelUsage,
    /// 第一条记录的时间
    pub since: Option<i64>,
}

#[cfg(test)]
pub fn record(conn: &Connection, model: &str, word: &str, u: Usage, now: i64) -> Result<f64> {
    record_for(conn, "DeepSeek", model, word, u, now)
}

/// 记一次用量：`service` 是服务名；只有 DeepSeek 的模型能估出钱数，其余记 0
pub fn record_for(conn: &Connection, service: &str, model: &str, word: &str, u: Usage, now: i64) -> Result<f64> {
    let cost = if service == "DeepSeek" { cost_usd(model, u, now) } else { 0.0 };
    conn.execute(
        "INSERT INTO ai_usage (provider, model, word, input_tokens, cached_tokens, output_tokens, cost_usd, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![service.to_lowercase(), model, word, u.input as i64, u.cached as i64, u.output as i64, cost, now],
    )?;
    Ok(cost)
}

fn sum_row(model: String, r: &rusqlite::Row<'_>) -> rusqlite::Result<ModelUsage> {
    Ok(ModelUsage {
        model,
        calls: r.get::<_, i64>(0)?.max(0) as u64,
        input: r.get::<_, i64>(1)?.max(0) as u64,
        cached: r.get::<_, i64>(2)?.max(0) as u64,
        output: r.get::<_, i64>(3)?.max(0) as u64,
        cost_usd: r.get(4)?,
    })
}

const SUMS: &str = "COUNT(*), COALESCE(SUM(input_tokens), 0), COALESCE(SUM(cached_tokens), 0), COALESCE(SUM(output_tokens), 0), COALESCE(SUM(cost_usd), 0.0)";

/// month_start：本月 1 日 0 点（毫秒，前端按本地时间算好传进来）
pub fn summary(conn: &Connection, month_start: i64) -> Result<UsageSummary> {
    let mut st = conn.prepare(&format!("SELECT {SUMS}, model FROM ai_usage GROUP BY model ORDER BY SUM(cost_usd) DESC"))?;
    let models = st
        .query_map([], |r| {
            let m: String = r.get(5)?;
            sum_row(m, r)
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let total = conn.query_row(&format!("SELECT {SUMS} FROM ai_usage"), [], |r| sum_row(String::new(), r))?;
    let month = conn.query_row(&format!("SELECT {SUMS} FROM ai_usage WHERE created_at >= ?1"), params![month_start], |r| sum_row(String::new(), r))?;
    let since = conn.query_row("SELECT MIN(created_at) FROM ai_usage", [], |r| r.get::<_, Option<i64>>(0))?;
    Ok(UsageSummary { models, total, month, since })
}

pub fn clear_usage(conn: &Connection) -> Result<()> {
    conn.execute("DELETE FROM ai_usage", [])?;
    Ok(())
}

// —— 缓存（迁移 0004 的 ai_examples 表）——

/// 双语例句：有缓存直接返回；`force` 时重新生成；`cached_only` 时没有缓存就返回 None（不花钱）。
/// 右侧栏和中间栏的「AI 双语例句」词典共用。
pub async fn examples_for(
    state: &crate::app_state::AppState,
    word: &str,
    brief: Option<&str>,
    force: bool,
    cached_only: bool,
) -> Result<Option<Examples>> {
    use crate::coca;
    use crate::db::now_ms;
    let word = word.trim().to_lowercase();
    if word.is_empty() {
        return Ok(None);
    }
    let cfg = state.settings.get()?.ai;
    let model = cfg.active_model();
    let style = Style::new(&cfg.length, &cfg.clauses);
    let style_key = style.key();
    if !force {
        if let Some((examples, at)) = state.db.with_conn(|c| cached(c, &word, &model, &style_key))? {
            return Ok(Some(Examples { word, model, examples, cached_at: Some(at) }));
        }
    }
    if cached_only {
        return Ok(None);
    }
    let conn = conn(state)?;
    let hint = state.coca().map(|c| coca::collocation_hint(&c.lookup(&word), 8)).unwrap_or_default();
    let body = request_body(&model, &word, brief, &hint, cfg.count.clamp(1, 10), &style);
    let examples = generate(&state.db, &conn, &word, &body).await?;
    let now = now_ms();
    state.db.with_conn(|c| store(c, &word, &model, &style_key, &examples, now))?;
    Ok(Some(Examples { word, model, examples, cached_at: None }))
}

pub fn cached(conn: &Connection, word: &str, model: &str, style: &str) -> Result<Option<(Vec<Example>, i64)>> {
    let row: Option<(String, i64)> = conn
        .query_row("SELECT payload, created_at FROM ai_examples WHERE word = ?1 AND model = ?2 AND style = ?3", params![word, model, style], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .optional()?;
    Ok(row.and_then(|(p, t)| serde_json::from_str(&p).ok().map(|v| (v, t))))
}

pub fn store(conn: &Connection, word: &str, model: &str, style: &str, examples: &[Example], now: i64) -> Result<()> {
    conn.execute(
        "INSERT INTO ai_examples (word, model, style, payload, created_at) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (word, model, style) DO UPDATE SET payload = excluded.payload, created_at = excluded.created_at",
        params![word, model, style, serde_json::to_string(examples)?, now],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;

    fn cfg(json: &str) -> crate::settings::Ai {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn custom_service_without_address_is_not_ready() {
        assert!(!has_key(&cfg(r#"{"service":"custom","baseUrl":""}"#)));
        assert!(has_key(&cfg(r#"{"service":"custom","baseUrl":"http://localhost:8000/v1"}"#)));
        assert!(has_key(&cfg(r#"{"service":"ollama"}"#)));
    }

    /// 假的服务：依次回这些（状态码, 正文），返回地址和收到的请求正文
    fn fake_service(replies: Vec<(u16, String)>) -> (String, std::thread::JoinHandle<Vec<Value>>) {
        use std::io::{Read, Write};
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let at = format!("http://{}/v1", l.local_addr().unwrap());
        let t = std::thread::spawn(move || {
            let mut got = Vec::new();
            for (status, body) in replies {
                let (mut s, _) = l.accept().unwrap();
                let mut buf = Vec::new();
                let mut chunk = [0u8; 4096];
                loop {
                    let n = s.read(&mut chunk).unwrap();
                    buf.extend_from_slice(&chunk[..n]);
                    let text = String::from_utf8_lossy(&buf);
                    let Some(h) = text.find("\r\n\r\n") else { continue };
                    let len: usize = text[..h].lines().find_map(|l| l.to_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse().unwrap())).unwrap_or(0);
                    if buf.len() >= h + 4 + len {
                        got.push(serde_json::from_slice(&buf[h + 4..]).unwrap());
                        break;
                    }
                }
                write!(s, "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
            }
            got
        });
        (at, t)
    }

    fn said(text: &str) -> (u16, String) {
        (200, json!({"choices": [{"finish_reason": "stop", "message": {"content": text}}], "usage": {"prompt_tokens": 9, "completion_tokens": 9}}).to_string())
    }

    #[test]
    fn a_translation_model_gets_its_own_prompt_and_loses_parameters_the_service_refuses() -> Result<()> {
        let db = crate::db::Db::open_in_memory()?;
        let (url, server) = fake_service(vec![(400, r#"{"error":{"message":"unknown field top_k"}}"#.into()), said("他{没}来。\n")]);
        let conn = connect(&cfg(&format!(r#"{{"service":"custom","baseUrl":"{url}","serviceModel":"Hy-MT3-7B"}}"#)), None)?;
        assert!(is_local(&conn));
        let body = crate::translate_ai::mt_body(&conn.model, "He didn't come.", Some("We waited."), None);
        let (text, _) = tauri::async_runtime::block_on(complete_text(&db, &conn, "x", &body, Duration::from_secs(5)))?;
        assert_eq!(text, "他{没}来。");
        let got = server.join().unwrap();
        assert_eq!(got[0], body, "第一次原样发");
        assert!(got[1].get("top_k").is_none() && got[1].get("repetition_penalty").is_none());
        assert_eq!((&got[1]["messages"], &got[1]["temperature"]), (&body["messages"], &body["temperature"]));
        Ok(())
    }

    #[test]
    fn json_calls_still_drop_only_the_json_mode() -> Result<()> {
        let db = crate::db::Db::open_in_memory()?;
        let (url, server) = fake_service(vec![(400, "{}".into()), said("好的：{\"zh\":\"好\"}")]);
        let conn = connect(&cfg(&format!(r#"{{"service":"custom","baseUrl":"{url}","serviceModel":"m"}}"#)), None)?;
        let (text, _) = tauri::async_runtime::block_on(complete_json(&db, &conn, "x", "S", "U", "F", 500, Duration::from_secs(5)))?;
        assert_eq!(text, "{\"zh\":\"好\"}");
        let got = server.join().unwrap();
        assert_eq!(got[0], json!({"model": "m", "max_tokens": 500, "messages": [{"role": "system", "content": "S\n\nF"}, {"role": "user", "content": "U"}], "response_format": {"type": "json_object"}, "stream": false}));
        let mut plain = got[0].clone();
        plain.as_object_mut().unwrap().remove("response_format");
        assert_eq!(got[1], plain);
        Ok(())
    }

    #[test]
    fn translation_keys_are_shared_per_service_except_custom() {
        let id = |json: &str, t: bool| pick(&cfg(json), t).1;
        assert_eq!(id(r#"{"service":"openrouter"}"#, true), "ai-openrouter");
        assert_eq!(id(r#"{"service":"custom"}"#, true), "ai-custom");
        assert_eq!(id(r#"{"service":"openrouter","translateService":"siliconflow"}"#, true), "ai-siliconflow");
        assert_eq!(id(r#"{"service":"openrouter","translateService":"siliconflow"}"#, false), "ai-openrouter");
        assert_eq!(id(r#"{"service":"custom","translateService":"custom"}"#, true), "ai-custom-translate");
        assert_eq!(id(r#"{"service":"custom","translateService":"custom"}"#, false), "ai-custom");
    }

    #[test]
    fn deepseek_is_the_default_service() {
        let c = connect(&cfg("{}"), Some("k".into())).unwrap();
        assert_eq!((c.endpoint.as_str(), c.model.as_str(), c.name.as_str()), ("https://api.deepseek.com/chat/completions", "deepseek-flash", "DeepSeek"));
        assert_eq!(key_id("deepseek"), "ai-deepseek");
    }

    #[test]
    fn openrouter_uses_its_endpoint_and_free_router() {
        let c = connect(&cfg(r#"{"service":"openrouter"}"#), Some("k".into())).unwrap();
        assert_eq!(c.endpoint, "https://openrouter.ai/api/v1/chat/completions");
        assert_eq!(c.model, "openrouter/free");
        assert_eq!(key_id("openrouter"), "ai-openrouter");
    }

    #[test]
    fn services_that_need_a_key_refuse_to_run_without_one() {
        let e = connect(&cfg(r#"{"service":"openrouter"}"#), None).unwrap_err().to_string();
        assert!(e.contains("OpenRouter"), "{e}");
        // 本机的 Ollama 不要 Key
        let c = connect(&cfg(r#"{"service":"ollama","serviceModel":"qwen3:8b"}"#), None).unwrap();
        assert_eq!((c.endpoint.as_str(), c.model.as_str(), c.key.as_deref()), ("http://localhost:11434/v1/chat/completions", "qwen3:8b", None));
    }

    #[test]
    fn custom_service_needs_an_address_and_a_model() {
        assert!(connect(&cfg(r#"{"service":"custom","serviceModel":"m"}"#), None).is_err());
        assert!(connect(&cfg(r#"{"service":"custom","baseUrl":"https://x.test/v1"}"#), None).is_err());
        let c = connect(&cfg(r#"{"service":"custom","baseUrl":" https://x.test/v1/ ","serviceModel":"m"}"#), None).unwrap();
        assert_eq!(c.endpoint, "https://x.test/v1/chat/completions");
        // 填成了完整的 chat/completions 地址也认
        let c = connect(&cfg(r#"{"service":"custom","baseUrl":"https://x.test/v1/chat/completions","serviceModel":"m"}"#), None).unwrap();
        assert_eq!(c.endpoint, "https://x.test/v1/chat/completions");
    }

    #[test]
    fn json_is_cut_out_of_chatty_replies() {
        assert_eq!(json_part("{\"a\":1}"), "{\"a\":1}");
        assert_eq!(json_part("<think>想一想 {x}</think>
```json
{\"a\":1}
```"), "{\"a\":1}");
        assert_eq!(json_part("Sure! Here you go: {\"a\":{\"b\":2}} Hope it helps."), "{\"a\":{\"b\":2}}");
        assert_eq!(json_part("no json here"), "no json here");
    }

    #[test]
    fn only_deepseek_models_are_priced() {
        let u = Usage { input: 1_000_000, cached: 0, output: 0 };
        assert!(cost_usd("deepseek-flash", u, 0) > 0.0);
        assert_eq!(cost_usd("openrouter/free", u, 0), 0.0);
    }

    #[test]
    fn request_carries_one_content_type() {
        // 两个 Content-Type 会被 DeepSeek 拒绝（415）
        let c = reqwest::Client::new();
        let r = request(&c, &ds(), &json!({})).build().unwrap();
        assert_eq!(r.headers().get_all("content-type").iter().count(), 1);
        assert!(r.headers().get("authorization").is_some());
        // 本机服务没有 Key：不带认证头
        let local = Conn { key: None, ..ds() };
        assert!(request(&c, &local, &json!({})).build().unwrap().headers().get("authorization").is_none());
    }

    #[test]
    fn free_services_get_room_for_reasoning() {
        let body = json!({"model": "m", "max_tokens": 3000});
        // DeepSeek 原样
        assert_eq!(tuned(&ds(), &body), body);
        // OpenRouter：输出上限放宽，推理压到最低
        let or = connect(&cfg(r#"{"service":"openrouter"}"#), Some("k".into())).unwrap();
        let b = tuned(&or, &body);
        assert_eq!(b["max_tokens"], 6000);
        assert_eq!(b["reasoning"]["effort"], "low");
        // 其他服务只放宽上限，不加 OpenRouter 专有的参数
        let ol = connect(&cfg(r#"{"service":"ollama"}"#), None).unwrap();
        let b = tuned(&ol, &body);
        assert_eq!(b["max_tokens"], 6000);
        assert!(b.get("reasoning").is_none());
    }

    #[test]
    fn ollama_is_asked_not_to_think() -> Result<()> {
        let body = json!({"model": "m", "max_tokens": 1500});
        let effort = |json: &str| tuned(&connect(&cfg(json), Some("k".into())).unwrap(), &body).get("reasoning_effort").cloned();
        assert_eq!(effort(r#"{"service":"ollama"}"#), Some(json!("none")));
        // 自定义服务填的是 Ollama 的地址（比如局域网里另一台电脑）
        assert_eq!(effort(r#"{"service":"custom","baseUrl":"http://192.168.1.5:11434/v1","serviceModel":"m"}"#), Some(json!("none")));
        for other in [r#"{"service":"deepseek"}"#, r#"{"service":"openrouter"}"#, r#"{"service":"custom","baseUrl":"https://x.test/v1","serviceModel":"m"}"#] {
            assert_eq!(effort(other), None, "{other}");
        }
        // 不认这一项的旧版 Ollama：去掉再发
        let db = crate::db::Db::open_in_memory()?;
        let (url, server) = fake_service(vec![(400, "{}".into()), said("{\"zh\":\"好\"}")]);
        let conn = Conn { service: "ollama", ..connect(&cfg(&format!(r#"{{"service":"custom","baseUrl":"{url}","serviceModel":"m"}}"#)), None)? };
        tauri::async_runtime::block_on(complete_json(&db, &conn, "x", "S", "U", "F", 500, Duration::from_secs(5)))?;
        let got = server.join().unwrap();
        assert_eq!(got[0]["reasoning_effort"], "none");
        assert!(got[1].get("reasoning_effort").is_none());
        Ok(())
    }

    #[test]
    fn a_cut_off_reply_says_why() -> Result<()> {
        let db = crate::db::Db::open_in_memory()?;
        let conn = connect(&cfg(r#"{"service":"ollama"}"#), None)?;
        let fail = |message: Value| {
            let v = json!({"choices": [{"finish_reason": "length", "message": message}], "usage": {"prompt_tokens": 9, "completion_tokens": 3000}});
            db.with_conn(|c| settle_text(c, &conn, "x", &v, 0)).unwrap_err()
        };
        for thinking in [json!({"content": "", "reasoning": "想"}), json!({"content": "", "reasoning_content": "想"}), json!({"content": "<think>想"})] {
            let e = fail(thinking);
            assert!(is_truncated(&e) && e.to_string().contains("思考") && e.to_string().contains("3000"), "{e}");
        }
        let e = fail(json!({"content": "{", "reasoning": ""}));
        assert!(is_truncated(&e) && !e.to_string().contains("思考") && e.to_string().contains("3000"), "{e}");
        assert!(!is_truncated(&Error::Online("别的错".into())));
        Ok(())
    }

    #[test]
    fn network_errors_say_why() {
        #[derive(Debug)]
        struct Inner;
        impl std::fmt::Display for Inner {
            fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("operation timed out")
            }
        }
        impl std::error::Error for Inner {}
        #[derive(Debug)]
        struct Outer(Inner);
        impl std::fmt::Display for Outer {
            fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("error sending request")
            }
        }
        impl std::error::Error for Outer {
            fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
                Some(&self.0)
            }
        }
        assert_eq!(error_chain(&Outer(Inner)), "error sending request：operation timed out");
    }

    fn ds() -> Conn {
        connect(&cfg("{}"), Some("k".into())).unwrap()
    }

    #[test]
    fn request_and_response() -> Result<()> {
        let b = request_body("deepseek-flash", "generation", Some("一代人"), "noun (n): generation gap", 3, &Style::default());
        assert_eq!(b["response_format"]["type"], "json_object");
        let sys = b["messages"][0]["content"].as_str().unwrap_or_default();
        assert!(sys.to_lowercase().contains("json") && sys.contains("\"examples\""), "JSON Output 要求提示里有 json 和格式示例");
        let p = b["messages"][1]["content"].as_str().unwrap_or_default();
        assert!(p.contains("generation gap") && p.contains("一代人") && p.contains("Write 3"));
        let ok = json!({"choices": [{"finish_reason": "stop", "message": {"content": "{\"examples\":[{\"en\":\"Mind the gap.\",\"zh\":\"小心空隙。\",\"collocation\":\"mind the gap\"}]}"}}]});
        assert_eq!(parse_chat_response(&ok)?[0].zh, "小心空隙。");
        assert!(parse_chat_response(&json!({"choices": [{"finish_reason": "stop", "message": {"content": ""}}]})).is_err());
        assert!(parse_chat_response(&json!({"choices": [{"finish_reason": "length", "message": {"content": "{"}}]})).is_err());
        assert!(parse_chat_response(&json!({"choices": [{"finish_reason": "stop", "message": {"content": "not json"}}]})).is_err());
        assert!(matches!(http_error("DeepSeek", 401, ""), Error::Online(m) if m.contains("API Key")));
        let day = r#"{"error":{"message":"Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day"}}"#;
        assert!(matches!(http_error("OpenRouter", 429, day), Error::Online(m) if m.contains("今天的免费次数用完了") && m.contains("北京时间 8 点")));
        Ok(())
    }

    #[test]
    fn usage_and_cost() -> Result<()> {
        let ds = json!({"usage": {"prompt_tokens": 900, "prompt_cache_hit_tokens": 100, "prompt_cache_miss_tokens": 800, "completion_tokens": 500}});
        let u = usage_of(&ds);
        assert_eq!(u, Usage { input: 800, cached: 100, output: 500 });
        // 2026-10-21 是周三，UTC 07:00 高峰；同日 UTC 12:00 非高峰半价
        let peak = 1_792_566_000_000; // 2026-10-21T07:00:00Z
        assert!(deepseek_peak(peak));
        assert!(!deepseek_peak(peak + 5 * 3_600_000));
        let full = cost_usd("deepseek-flash", u, peak);
        assert!((cost_usd("deepseek-flash", u, peak + 5 * 3_600_000) * 2.0 - full).abs() < 1e-12);
        assert_eq!(cost_usd("unknown-model", u, 0), 0.0);

        let db = Db::open_in_memory()?;
        db.with_conn(|c| {
            let one = Usage { input: 1_000_000, cached: 0, output: 0 };
            record(c, "deepseek-flash", "a", one, peak - 100)?;
            record(c, "deepseek-flash", "b", one, peak)?;
            let s = summary(c, peak - 50)?;
            assert_eq!((s.total.calls, s.month.calls, s.models.len()), (2, 1, 1));
            assert!((s.total.cost_usd - 0.60).abs() < 1e-9);
            Ok(())
        })
    }

    #[test]
    fn caches_per_word_and_model() -> Result<()> {
        let db = Db::open_in_memory()?;
        db.with_conn(|c| {
            let ex = vec![Example { en: "a".into(), zh: "甲".into(), collocation: "x".into(), clause: String::new() }];
            store(c, "word", "m1", "", &ex, 1)?;
            store(c, "word", "m1", "", &ex, 2)?;
            assert_eq!(cached(c, "word", "m1", "")?.map(|(_, t)| t), Some(2));
            assert!(cached(c, "word", "m2", "")?.is_none());
            Ok(())
        })
    }

    #[test]
    fn style_key_is_empty_for_default_and_normalized() {
        assert_eq!(Style::default().key(), "");
        assert_eq!(Style::new("medium", &[]).key(), "");
        // 未知长度当适中；未知句型丢掉；按清单顺序、去重
        assert_eq!(Style::new("huge", &["bogus".into()]).key(), "");
        let s = Style::new("short", &["time".into(), "subject".into(), "time".into(), "x".into()]);
        assert_eq!(s.clauses, ["subject", "time"]);
        assert_eq!(s.key(), "short|subject,time");
        assert_eq!(Style::new("long", &[]).key(), "long|");
        assert_eq!(CLAUSES.len(), 15);
    }

    #[test]
    fn prompt_has_length_and_clauses() {
        let p = prompt("abroad", None, "", 5, &Style::default());
        assert!(p.contains("8–22 words") && p.contains("Write 5"));
        let p = prompt("abroad", None, "", 5, &Style::new("short", &[]));
        assert!(p.contains("5–10 words"));
        let p = prompt("abroad", None, "", 5, &Style::new("long", &["subject".into(), "concession".into()]));
        assert!(p.contains("20–35 words"));
        // 有句型时每种一句：句数 = 句型数，不再按 count
        assert!(p.contains("Write 2") && !p.contains("Write 5"));
        assert!(p.contains("subject") && p.contains("concession") && p.contains("subject clause"));
        let b = request_body("m", "abroad", None, "", 5, &Style::new("short", &["time".into()]));
        let sys = b["messages"][0]["content"].as_str().unwrap_or_default();
        assert!(sys.contains("\"clause\""), "格式示例里要有 clause 字段");
        assert!(!sys.contains("8–22"), "长度不再写死在系统提示里");
    }

    #[test]
    fn cache_is_keyed_by_style_and_old_payload_reads() -> Result<()> {
        let db = Db::open_in_memory()?;
        db.with_conn(|c| {
            let ex = vec![Example { en: "a".into(), zh: "甲".into(), collocation: String::new(), clause: "subject".into() }];
            store(c, "abroad", "m", "short|subject", &ex, 1)?;
            assert!(cached(c, "abroad", "m", "")?.is_none());
            assert_eq!(cached(c, "abroad", "m", "short|subject")?.map(|(v, _)| v[0].clause.clone()), Some("subject".into()));
            // 旧版存的 payload 没有 clause 字段
            c.execute("INSERT INTO ai_examples (word, model, style, payload, created_at) VALUES ('old', 'm', '', '[{\"en\":\"x\",\"zh\":\"y\",\"collocation\":\"z\"}]', 5)", [])?;
            assert_eq!(cached(c, "old", "m", "")?.map(|(v, _)| v[0].clause.clone()), Some(String::new()));
            Ok(())
        })
    }

    #[test]
    fn migration_0019_keeps_old_rows() -> Result<()> {
        let c = Connection::open_in_memory()?;
        c.execute_batch(include_str!("../migrations/0004_ai.sql"))?;
        c.execute("INSERT INTO ai_examples (word, model, payload, created_at) VALUES ('w', 'm', '[]', 3)", [])?;
        c.execute_batch(include_str!("../migrations/0019_ai_example_style.sql"))?;
        assert_eq!(cached(&c, "w", "m", "")?.map(|(_, t)| t), Some(3));
        store(&c, "w", "m", "long|", &[], 4)?;
        assert_eq!(cached(&c, "w", "m", "")?.map(|(_, t)| t), Some(3), "不同样式各存一份");
        Ok(())
    }

    #[test]
    fn failed_calls_are_still_charged() -> Result<()> {
        let db = Db::open_in_memory()?;
        let usage = json!({"prompt_tokens": 100, "prompt_cache_hit_tokens": 0, "prompt_cache_miss_tokens": 100, "completion_tokens": 3000});
        let rows = |c: &Connection| -> Result<i64> { Ok(c.query_row("SELECT COUNT(*) FROM ai_usage", [], |r| r.get(0))?) };
        db.with_conn(|c| {
            // 输出被截断：钱已经花了，要记账，同时报「截断」让调用方拆小重试
            let cut = json!({"choices": [{"finish_reason": "length", "message": {"content": "{"}}], "usage": usage});
            let e = settle_text(c, &ds(), "长句", &cut, 1).unwrap_err();
            assert!(is_truncated(&e));
            assert_eq!(rows(c)?, 1);
            // 返回空内容：同样记账
            let empty = json!({"choices": [{"finish_reason": "stop", "message": {"content": " "}}], "usage": usage});
            assert!(settle_text(c, &ds(), "空", &empty, 2).is_err());
            assert_eq!(rows(c)?, 2);
            // 正常：返回内容和花费
            let ok = json!({"choices": [{"finish_reason": "stop", "message": {"content": "{\"a\":1}"}}], "usage": usage});
            let (text, cost) = settle_text(c, &ds(), "好", &ok, 3)?;
            assert_eq!(text, "{\"a\":1}");
            assert!(cost > 0.0);
            assert_eq!(rows(c)?, 3);
            Ok(())
        })
    }
}
