//! 英文怎么说（DeepSeek）：给一个中文意思（或一句英文），按五种风格给出英文说法；可选对象。
//! 短的中文词或短语（如「敷衍」）不套五种风格：按常见用法给英文说法、例句和几句实用整句。
//! 按 输入 + 对象描述 + 模型 缓存，同样的请求不再花钱。

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};

/// 五种风格，固定顺序
pub const STYLES: [&str; 5] = ["简单", "地道", "母语级", "幽默", "含蓄"];

/// 输入最长多少字（再长让用户挑一两句）
pub const MAX_CHARS: usize = 600;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Item {
    pub style: String,
    #[serde(default)]
    pub en: String,
    #[serde(default)]
    pub note: String,
}

/// 短词的一种用法：中文搭配 → 英文说法 + 例句
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Usage {
    #[serde(default)]
    pub usage: String,
    #[serde(default)]
    pub en: String,
    #[serde(default)]
    pub example: String,
    #[serde(default, rename = "exampleZh", alias = "example_zh")]
    pub example_zh: String,
}

/// 「如果你想说……」：一句中文原话和它的英文
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Tip {
    #[serde(default)]
    pub zh: String,
    #[serde(default)]
    pub en: String,
}

/// 两种结果二选一：句子给 items（五种风格），短词给 usages（按用法）+ tips
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Expression {
    #[serde(default)]
    pub items: Vec<Item>,
    #[serde(default)]
    pub usages: Vec<Usage>,
    #[serde(default)]
    pub tips: Vec<Tip>,
}

/// 短词按用法给几条
pub const MAX_USAGES: usize = 6;
/// 多短算「短词」：去掉标点、符号、空白后的字数（和前端 isShortPhrase 一致）
pub const SHORT_MAX: usize = 12;

fn is_han(c: char) -> bool {
    matches!(c as u32, 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xF900..=0xFAFF | 0x20000..=0x2FA1F)
}

/// 含汉字、去掉标点空白后 1–12 个字：按用法给，不套五种风格
pub fn is_usage_input(input: &str) -> bool {
    if !input.chars().any(is_han) {
        return false;
    }
    let n = input.chars().filter(|c| c.is_alphanumeric()).count();
    (1..=SHORT_MAX).contains(&n)
}

pub const SYSTEM: &str = "你帮中国人把想说的意思用英文说出来。用户给的通常是一个中文意思：可能是一个短语（如「气死我了」）、一句话，或带着目的和顾虑的几句话。请意译：意思完整、语气合适比贴着中文字面重要，绝不要逐字直译。如果用户给的是英文，就把它改写成下面五种风格。\n\n注意：\n1. 用户附带的语气要求和背景（如「语气别太硬」「毕竟上次是我们晚了」）是写给你的说明，用来决定怎么说；不要把这些要求本身写进英文（不要说 no pressure、I'm being gentle 这类话）。背景里对方需要知道的事实可以自然地提到。\n2. 核心诉求（要对方做什么、截止时间、拒绝什么）在五种说法里都必须保留，不能被弱化成可有可无，也不能反过来给对方开口子。\n3. 不要添加原文没有的具体信息（日期、数字、事实）。\n\n五种风格（每种都要给，而且要有实际区别，不能只是换几个同义词）：\n- 简单：最基础的词和句型，英语一般的人也能看懂。\n- 地道：母语者日常最常用的自然说法。\n- 母语级：更有味道的地道表达，习语、短语动词都可以用。\n- 幽默：轻松、自嘲或俏皮，缓和气氛。\n- 含蓄：委婉、留余地，适合职场或敏感场合。\n\n每种给一句（或两三句）英文 en，再用一句简体中文 note 说明怎么处理的、适合什么场合，不超过 30 字。";

pub const JSON_FORMAT: &str = r#"只输出 JSON，格式（五项，style 依次为 简单、地道、母语级、幽默、含蓄）：
{"items": [{"style": "简单", "en": "英文说法", "note": "一句中文说明"}]}"#;

pub const SYSTEM_USAGE: &str = "你帮中国的英语学习者弄清楚：一个中文词或短语，在不同用法里英语怎么说。\n\n要求：\n1. 先想这个中文说法最常见的 3–5 种用法或搭配（比如「敷衍」：敷衍了事、敷衍某人、很敷衍的回复），每种给出母语者今天最常用的英文说法。短语动词、固定搭配优先；不要冷僻、过时、只在书面里见到的说法；正式说法只有确实常用时才给。\n2. usage 写中文搭配，不超过 10 个字。en 写英文说法：动词短语用原形，要带宾语时用 someone / something（如 brush someone off）；形容词搭配带上常配的名词（如 a half-hearted reply）。\n3. example 写一句日常会说的完整英文例句，必须用上 en；example_zh 是例句的中文翻译，要像中国人平时会说的话。\n4. 各条英文要真的不同，不能只是同一个说法换个词形凑数。\n5. tips：1–2 句「如果你想说……」的实用整句，zh 是中文原话（如「别敷衍我」），en 是对应的英文。\n6. 不要解释语法，不要编出处。";

pub const JSON_FORMAT_USAGE: &str = r#"只输出 JSON，格式：
{"usages": [{"usage": "中文搭配", "en": "英文说法", "example": "英文例句", "example_zh": "例句中文"}],
 "tips": [{"zh": "中文原话", "en": "英文"}]}"#;

/// 短词的用户消息：要查的词，加上对象（可选，只影响例句）
pub fn prompt_usage(input: &str, audience: Option<&str>) -> String {
    let mut out = format!("中文：{}\n", input.trim());
    if let Some(a) = audience.map(str::trim).filter(|a| !a.is_empty()) {
        out.push_str(&format!("\n平时说话的对象：{a}\n例句和实用整句按这个对象来写。\n"));
    }
    out
}

/// 用户消息：要表达的意思，加上对象（可选）
pub fn prompt(input: &str, audience: Option<&str>) -> String {
    let mut out = format!("要表达的意思：\n{}\n", input.trim());
    if let Some(a) = audience.map(str::trim).filter(|a| !a.is_empty()) {
        out.push_str(&format!("\n说话的对象：{a}\n五种说法都按这个对象调整用词、长度、礼貌程度和先说什么。\n"));
    }
    out
}

fn bad() -> Error {
    Error::Online(crate::i18n::t("这次没写好，再试一次", "That didn't come out right. Please try again").into())
}

/// 去掉 ```json 包裹后解析
fn raw(text: &str) -> Result<Expression> {
    let t = text.trim();
    let t = t.strip_prefix("```json").or_else(|| t.strip_prefix("```")).unwrap_or(t);
    let t = t.strip_suffix("```").unwrap_or(t).trim();
    serde_json::from_str(t).map_err(|_| bad())
}

/// 解析短词的回答：至少两种用法、每条英文不为空；最多留 MAX_USAGES 条；tips 去掉空的
pub fn parse_usage(text: &str) -> Result<Expression> {
    let raw = raw(text)?;
    let mut usages = Vec::new();
    for u in raw.usages.iter().take(MAX_USAGES) {
        let en = u.en.trim().to_string();
        if en.is_empty() {
            return Err(bad());
        }
        usages.push(Usage {
            usage: u.usage.trim().to_string(),
            en,
            example: u.example.trim().to_string(),
            example_zh: u.example_zh.trim().to_string(),
        });
    }
    if usages.len() < 2 {
        return Err(bad());
    }
    let tips = raw
        .tips
        .iter()
        .map(|t| Tip { zh: t.zh.trim().to_string(), en: t.en.trim().to_string() })
        .filter(|t| !t.en.is_empty())
        .take(3)
        .collect();
    Ok(Expression { items: Vec::new(), usages, tips })
}

/// 解析模型输出：容忍 ```json 包裹；按 STYLES 排好；缺一种或英文为空算失败
pub fn parse(text: &str) -> Result<Expression> {
    let raw = raw(text)?;
    let mut items = Vec::with_capacity(STYLES.len());
    for style in STYLES {
        let it = raw.items.iter().find(|i| i.style.trim() == style).ok_or_else(bad)?;
        let en = it.en.trim().to_string();
        if en.is_empty() {
            return Err(bad());
        }
        items.push(Item { style: style.to_string(), en, note: it.note.trim().to_string() });
    }
    Ok(Expression { items, usages: Vec::new(), tips: Vec::new() })
}

pub fn cached(conn: &Connection, input: &str, audience: &str, model: &str) -> Result<Option<(Expression, i64)>> {
    let row: Option<(String, i64)> = conn
        .query_row(
            "SELECT payload, created_at FROM expression WHERE input = ?1 AND audience = ?2 AND model = ?3",
            params![input, audience, model],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    // 短词以前也按五种风格存过：那种旧结果不再拿出来，点开时按用法重新生成
    let usage = is_usage_input(input);
    Ok(row
        .and_then(|(p, at)| serde_json::from_str::<Expression>(&p).ok().map(|e| (e, at)))
        .filter(|(e, _)| usage != e.usages.is_empty()))
}

pub fn store(conn: &Connection, input: &str, audience: &str, model: &str, e: &Expression, now: i64) -> Result<()> {
    conn.execute(
        "INSERT INTO expression (input, audience, model, payload, created_at) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(input, audience, model) DO UPDATE SET payload = excluded.payload, created_at = excluded.created_at",
        params![input, audience, model, serde_json::to_string(e)?, now],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;

    fn reply(styles: &[&str]) -> String {
        let items: Vec<String> = styles.iter().map(|s| format!(r#"{{"style":"{s}","en":" {s} en ","note":" {s} 说明 "}}"#)).collect();
        format!(r#"{{"items":[{}]}}"#, items.join(","))
    }

    #[test]
    fn parses_five_styles_in_order() -> Result<()> {
        let e = parse(&reply(&["含蓄", "简单", "幽默", "地道", "母语级"]))?;
        assert_eq!(e.items.iter().map(|i| i.style.as_str()).collect::<Vec<_>>(), STYLES);
        assert_eq!((e.items[0].en.as_str(), e.items[0].note.as_str()), ("简单 en", "简单 说明"));
        Ok(())
    }

    #[test]
    fn rejects_missing_or_unknown_style() {
        assert!(parse(&reply(&["简单", "地道", "母语级", "幽默"])).is_err());
        assert!(parse(&reply(&["简单", "地道", "母语级", "幽默", "正式"])).is_err());
        assert!(parse("not json").is_err());
    }

    #[test]
    fn parses_fenced_reply() -> Result<()> {
        let e = parse(&format!("```json\n{}\n```", reply(&STYLES)))?;
        assert_eq!(e.items.len(), 5);
        Ok(())
    }

    fn usage_reply(n: usize, tips: usize) -> String {
        let us: Vec<String> = (0..n)
            .map(|i| format!(r#"{{"usage":" 用法{i} ","en":" en{i} ","example":" Ex {i}. ","example_zh":" 例{i} "}}"#))
            .collect();
        let ts: Vec<String> = (0..tips).map(|i| format!(r#"{{"zh":"中{i}","en":"En {i}."}}"#)).collect();
        format!(r#"{{"usages":[{}],"tips":[{}]}}"#, us.join(","), ts.join(","))
    }

    #[test]
    fn short_chinese_phrases_get_usages() {
        assert!(is_usage_input("敷衍"));
        assert!(is_usage_input("气死我了！"));
        assert!(is_usage_input("一二三四五六七八九十一二"));
        assert!(!is_usage_input("一二三四五六七八九十一二三"));
        assert!(!is_usage_input("I'm so tired."));
        assert!(!is_usage_input("！？"));
    }

    #[test]
    fn parses_usages_and_tips() -> Result<()> {
        let e = parse_usage(&usage_reply(3, 2))?;
        assert!(e.items.is_empty());
        assert_eq!(e.usages.len(), 3);
        let u = &e.usages[0];
        assert_eq!((u.usage.as_str(), u.en.as_str(), u.example.as_str(), u.example_zh.as_str()), ("用法0", "en0", "Ex 0.", "例0"));
        assert_eq!((e.tips[1].zh.as_str(), e.tips[1].en.as_str()), ("中1", "En 1."));
        Ok(())
    }

    #[test]
    fn usages_need_at_least_two_and_keep_at_most_six() -> Result<()> {
        assert!(parse_usage(&usage_reply(1, 0)).is_err());
        assert!(parse_usage(r#"{"usages":[{"usage":"a","en":" "},{"usage":"b","en":"x"}]}"#).is_err());
        assert_eq!(parse_usage(&usage_reply(9, 0))?.usages.len(), 6);
        Ok(())
    }

    #[test]
    fn usage_cache_ignores_old_five_style_results() -> Result<()> {
        let db = Db::open_in_memory()?;
        let five = parse(&reply(&STYLES))?;
        db.with_conn(|c| store(c, "敷衍", "", "m", &five, 1))?;
        assert!(db.with_conn(|c| cached(c, "敷衍", "", "m"))?.is_none());
        let u = parse_usage(&usage_reply(3, 1))?;
        db.with_conn(|c| store(c, "敷衍", "", "m", &u, 2))?;
        assert_eq!(db.with_conn(|c| cached(c, "敷衍", "", "m"))?.map(|(x, _)| x.usages.len()), Some(3));
        // 长句子仍是五种风格
        db.with_conn(|c| store(c, "这周五之前请把报价发给我们", "", "m", &five, 3))?;
        assert!(db.with_conn(|c| cached(c, "这周五之前请把报价发给我们", "", "m"))?.is_some());
        Ok(())
    }

    #[test]
    fn prompt_mentions_audience_only_when_given() {
        assert!(!prompt("气死我了", None).contains("对象"));
        assert!(!prompt("气死我了", Some("  ")).contains("对象"));
        assert!(prompt("x", Some("约旦分包商：英语一般")).contains("约旦分包商：英语一般"));
    }

    #[test]
    fn cache_is_keyed_by_audience() -> Result<()> {
        let db = Db::open_in_memory()?;
        let e = parse(&reply(&STYLES))?;
        let input = "我们这周五之前必须收到报价";
        db.with_conn(|c| store(c, input, "", "m", &e, 1))?;
        assert!(db.with_conn(|c| cached(c, input, "约旦分包商", "m"))?.is_none());
        assert_eq!(db.with_conn(|c| cached(c, input, "", "m"))?.map(|(x, at)| (x.items.len(), at)), Some((5, 1)));
        Ok(())
    }
}
