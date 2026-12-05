//! 语境释义（DeepSeek）：本地判断没把握时，把整句和词典义项交给模型，挑出这句里的义项，并写出这句里的中文意思。
//! 按 词 + 标好位置的句子 + 模型 缓存，同一句不再花钱。

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::context_sense::Candidate;
use crate::error::{Error, Result};

/// 最多给模型看多少个义项
pub const MAX_CANDIDATES: usize = 24;
/// 句子最多多少字（和整句翻译一致）
pub const MAX_CHARS: usize = 600;

/// 模型挑中的词典义项（存标签和出处，不存序号：换了词典，序号就对不上了）
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedSense {
    pub label: String,
    pub first_dict: String,
    pub sense_no: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiSense {
    /// 这句里的中文意思
    pub zh: String,
    /// 依据（一句话）
    pub why: String,
    /// 对应的词典义项；词典里没有贴切的为 None
    pub sense: Option<PickedSense>,
}

pub const SYSTEM: &str = "你是英语老师，帮中国学习者理解一个词在句子里的意思。用户给出一句英文，要理解的词用【】标出，后面列出词典里这个词的义项（带编号）。\n\
请判断这个词在这句里的意思：\n\
1. pick：从义项里挑最贴切的一个，写它的编号；都不贴切写 0。\n\
2. zh：用简体中文写出它在这句里的意思，简短，能直接代入句子去理解，不超过 20 个字。\n\
3. why：用一句中文说明依据，比如它的主语、宾语、搭配或上下文，不超过 40 个字。\n\
只判断【】里的词，不要翻译整句。";

pub const JSON_FORMAT: &str = r#"只输出 JSON，格式：{"pick": 2, "zh": "这句里的中文意思", "why": "依据"}"#;

/// 在句子里用【】标出所查的词（区间是 UTF-16，与语境句的高亮一致）；区间不合法时原样返回
pub fn mark(sentence: &str, hl_start: usize, hl_end: usize) -> String {
    let units: Vec<u16> = sentence.encode_utf16().collect();
    if hl_start >= hl_end || hl_end > units.len() {
        return sentence.to_string();
    }
    let part = |a: usize, b: usize| String::from_utf16_lossy(&units[a..b]);
    format!("{}【{}】{}", part(0, hl_start), part(hl_start, hl_end), part(hl_end, units.len()))
}

/// 用户消息：标好的句子、词典原形、义项列表
pub fn prompt(word: &str, marked: &str, candidates: &[Candidate]) -> String {
    let mut out = format!("句子：\n{}\n\n词典原形：{}\n\n词典义项：\n", marked.trim(), word.trim());
    if candidates.is_empty() {
        out.push_str("（没有可用的义项，pick 写 0）\n");
    }
    for (i, c) in candidates.iter().enumerate() {
        let pos = c.pos.as_deref().map(|p| format!("{p} ")).unwrap_or_default();
        out.push_str(&format!("{}. {pos}{}\n", i + 1, c.label.trim()));
    }
    out
}

#[derive(Deserialize)]
struct Raw {
    #[serde(default)]
    pick: Option<serde_json::Value>,
    #[serde(default)]
    zh: String,
    #[serde(default)]
    why: String,
}

/// 解析模型输出：容忍 ```json 包裹；中文意思为空算失败；编号越界当作没挑
pub fn parse(text: &str, candidates: &[Candidate]) -> Result<AiSense> {
    let t = text.trim();
    let t = t.strip_prefix("```json").or_else(|| t.strip_prefix("```")).unwrap_or(t);
    let t = t.strip_suffix("```").unwrap_or(t).trim();
    let bad = || Error::Online(crate::i18n::t("这次没判断好，再试一次", "That didn't come out right. Please try again").into());
    let raw: Raw = serde_json::from_str(t).map_err(|_| bad())?;
    let zh = raw.zh.trim().to_string();
    if zh.is_empty() {
        return Err(bad());
    }
    // 模型有时把编号写成字符串
    let pick = match raw.pick {
        Some(serde_json::Value::Number(n)) => n.as_u64(),
        Some(serde_json::Value::String(s)) => s.trim().parse().ok(),
        _ => None,
    }
    .unwrap_or(0) as usize;
    let sense = (pick >= 1)
        .then(|| candidates.get(pick - 1))
        .flatten()
        .map(|c| PickedSense { label: c.label.clone(), first_dict: c.first_dict.clone(), sense_no: c.sense_no });
    Ok(AiSense { zh, why: raw.why.trim().to_string(), sense })
}

pub fn cached(conn: &Connection, word: &str, marked: &str, model: &str) -> Result<Option<(AiSense, i64)>> {
    let row: Option<(String, i64)> = conn
        .query_row(
            "SELECT data, created_at FROM context_ai WHERE word = ?1 AND sentence = ?2 AND model = ?3",
            params![word, marked, model],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    // 存的格式坏了就当没有，重新问
    Ok(row.and_then(|(data, at)| serde_json::from_str(&data).ok().map(|s| (s, at))))
}

pub fn store(conn: &Connection, word: &str, marked: &str, model: &str, s: &AiSense, now: i64) -> Result<()> {
    let data = serde_json::to_string(s).map_err(|e| Error::Other(e.to_string()))?;
    conn.execute(
        "INSERT INTO context_ai (word, sentence, model, data, created_at) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(word, sentence, model) DO UPDATE SET data = excluded.data, created_at = excluded.created_at",
        params![word, marked, model, data, now],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;

    fn cand(label: &str, dict: &str, no: usize) -> Candidate {
        Candidate { label: label.into(), pos: Some("v.".into()), dicts: vec![dict.into()], first_dict: dict.into(), sense_no: no, score: 0.0 }
    }

    #[test]
    fn marks_the_word_by_utf16_range() {
        assert_eq!(mark("They addressed it.", 5, 14), "They 【addressed】 it.");
        // 前面有表情（两个 UTF-16 单位）时区间照样对得上
        assert_eq!(mark("😀 run fast", 3, 6), "😀 【run】 fast");
        // 区间不合法：原样
        assert_eq!(mark("abc", 2, 9), "abc");
        assert_eq!(mark("abc", 2, 2), "abc");
    }

    #[test]
    fn prompt_lists_numbered_senses() {
        let p = prompt("address", "They 【addressed】 it.", &[cand("to deal with a problem", "牛津", 3), cand("to speak to", "牛津", 1)]);
        assert!(p.contains("They 【addressed】 it."));
        assert!(p.contains("1. v. to deal with a problem\n2. v. to speak to"));
        assert!(prompt("x", "【x】", &[]).contains("pick 写 0"));
    }

    #[test]
    fn parses_pick_and_maps_to_dictionary_sense() -> Result<()> {
        let cs = [cand("speak to", "牛津", 1), cand("deal with", "牛津", 3)];
        let s = parse(r#"{"pick": 2, "zh": " 处理；解决 ", "why": "宾语是问题"}"#, &cs)?;
        assert_eq!(s.zh, "处理；解决");
        assert_eq!(s.sense, Some(PickedSense { label: "deal with".into(), first_dict: "牛津".into(), sense_no: 3 }));
        // 字符串编号、代码块包裹
        assert_eq!(parse("```json\n{\"pick\": \"1\", \"zh\": \"对…说话\"}\n```", &cs)?.sense.map(|p| p.sense_no), Some(1));
        Ok(())
    }

    #[test]
    fn zero_or_out_of_range_pick_means_no_sense() -> Result<()> {
        let cs = [cand("speak to", "牛津", 1)];
        assert_eq!(parse(r#"{"pick": 0, "zh": "称呼"}"#, &cs)?.sense, None);
        assert_eq!(parse(r#"{"pick": 7, "zh": "称呼"}"#, &cs)?.sense, None);
        assert_eq!(parse(r#"{"zh": "称呼"}"#, &cs)?.sense, None);
        Ok(())
    }

    #[test]
    fn rejects_empty_or_broken_reply() {
        assert!(parse(r#"{"pick": 1, "zh": "  "}"#, &[]).is_err());
        assert!(parse("not json", &[]).is_err());
    }

    #[test]
    fn cache_is_keyed_by_word_sentence_and_model() -> Result<()> {
        let db = Db::open_in_memory()?;
        let s = AiSense { zh: "处理".into(), why: "宾语是问题".into(), sense: None };
        db.with_conn(|c| store(c, "address", "They 【addressed】 it.", "m", &s, 1))?;
        assert!(db.with_conn(|c| cached(c, "address", "They 【addressed】 it.", "other"))?.is_none());
        assert!(db.with_conn(|c| cached(c, "address", "【They】 addressed it.", "m"))?.is_none());
        assert_eq!(db.with_conn(|c| cached(c, "address", "They 【addressed】 it.", "m"))?, Some((s.clone(), 1)));
        let s2 = AiSense { zh: "对付".into(), ..s };
        db.with_conn(|c| store(c, "address", "They 【addressed】 it.", "m", &s2, 2))?;
        assert_eq!(db.with_conn(|c| cached(c, "address", "They 【addressed】 it.", "m"))?, Some((s2, 2)));
        Ok(())
    }
}
