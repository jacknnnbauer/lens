//! 整句翻译：外文句子 → 简体中文，前后句只作参考。按 句子 + 模型 缓存，同一句不再花钱。

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};

/// 一次最多翻多少字（和前端 translate/detect.ts 一致）
pub const MAX_CHARS: usize = 600;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Translation {
    pub zh: String,
}

pub const SYSTEM: &str = "你是翻译。把用户给的外文句子译成通顺、准确的简体中文：意思完整，符合中文表达习惯，不要逐词硬译，也不要添加原文没有的内容。专有名词、书名可保留原文。前后句只用来判断指代和语境，不要翻译。";

pub const JSON_FORMAT: &str = r#"只输出 JSON，格式：{"zh": "中文译文"}"#;

/// 用户消息：要翻译的句子，加上前后句（可选）
pub fn prompt(sentence: &str, before: Option<&str>, after: Option<&str>) -> String {
    let mut out = format!("要翻译的句子：\n{}\n", sentence.trim());
    let ctx: Vec<String> = [("前一句", before), ("后一句", after)]
        .into_iter()
        .filter_map(|(k, v)| v.map(str::trim).filter(|v| !v.is_empty()).map(|v| format!("{k}：{v}")))
        .collect();
    if !ctx.is_empty() {
        out.push_str(&format!("\n上下文（仅供参考，不要翻译）：\n{}\n", ctx.join("\n")));
    }
    out
}

/// 专门的翻译模型（腾讯 Hy-MT 系列）：不会按格式输出，要用它自己的提示词
pub fn is_mt(model: &str) -> bool {
    let m = model.to_ascii_lowercase().replace('_', "-");
    m.contains("hy-mt") || m.contains("hunyuan-mt")
}

/// 按它的模型说明写的请求：没有 system，前后句放在「背景信息」里，采样参数用推荐值
pub fn mt_body(model: &str, sentence: &str, before: Option<&str>, after: Option<&str>) -> serde_json::Value {
    let ctx: Vec<&str> = [before, after].into_iter().flatten().map(str::trim).filter(|s| !s.is_empty()).collect();
    let sentence = sentence.trim();
    let content = if ctx.is_empty() {
        format!("将以下文本翻译为中文，注意只需要输出翻译后的结果，不要额外解释：\n\n{sentence}")
    } else {
        format!("【背景信息】\n{}\n\n请结合背景信息将以下文本翻译为中文。\n\n【待翻译文本】\n{sentence}", ctx.join("\n"))
    };
    serde_json::json!({
        "model": model,
        "max_tokens": 900,
        "messages": [{ "role": "user", "content": content }],
        "temperature": 0.7,
        "top_p": 0.6,
        "top_k": 20,
        "repetition_penalty": 1.05,
        "stream": false
    })
}

/// 解析模型输出：容忍 ```json 包裹；译文为空算失败
pub fn parse(text: &str) -> Result<Translation> {
    let t = text.trim();
    let t = t.strip_prefix("```json").or_else(|| t.strip_prefix("```")).unwrap_or(t);
    let t = t.strip_suffix("```").unwrap_or(t).trim();
    let bad = || Error::Online(crate::i18n::t("这次没翻好，再试一次", "That translation didn't come out right. Please try again").into());
    let raw: Translation = serde_json::from_str(t).map_err(|_| bad())?;
    let zh = raw.zh.trim().to_string();
    if zh.is_empty() {
        return Err(bad());
    }
    Ok(Translation { zh })
}

pub fn cached(conn: &Connection, sentence: &str, model: &str) -> Result<Option<(Translation, i64)>> {
    Ok(conn
        .query_row(
            "SELECT zh, created_at FROM translation WHERE sentence = ?1 AND model = ?2",
            params![sentence, model],
            |r| Ok((Translation { zh: r.get(0)? }, r.get(1)?)),
        )
        .optional()?)
}

pub fn store(conn: &Connection, sentence: &str, model: &str, t: &Translation, now: i64) -> Result<()> {
    conn.execute(
        "INSERT INTO translation (sentence, model, zh, created_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(sentence, model) DO UPDATE SET zh = excluded.zh, created_at = excluded.created_at",
        params![sentence, model, t.zh, now],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;

    #[test]
    fn parses_plain_and_fenced_reply() -> Result<()> {
        assert_eq!(parse(r#"{"zh": " 他来了。 "}"#)?.zh, "他来了。");
        assert_eq!(parse("```json\n{\"zh\": \"好\"}\n```")?.zh, "好");
        Ok(())
    }

    #[test]
    fn translation_models_are_recognised_and_prompted_their_way() {
        for m in ["hf.co/tencent/Hy-MT3-7B-GGUF:Q4_K_M", "tencent/HY-MT1.5-7B", "tencent/Hunyuan-MT-7B", "hy_mt3"] {
            assert!(is_mt(m), "{m}");
        }
        assert!(!is_mt("deepseek-flash") && !is_mt("tencent/Hunyuan-A13B"));
        let b = mt_body("m", " It rained. ", None, Some(" "));
        assert_eq!(b["messages"], serde_json::json!([{ "role": "user", "content": "将以下文本翻译为中文，注意只需要输出翻译后的结果，不要额外解释：\n\nIt rained." }]));
        let b = mt_body("m", "It rained.", Some("We stayed in."), Some("Then it stopped."));
        assert_eq!(b["messages"][0]["content"], "【背景信息】\nWe stayed in.\nThen it stopped.\n\n请结合背景信息将以下文本翻译为中文。\n\n【待翻译文本】\nIt rained.");
        assert_eq!((&b["top_k"], &b["top_p"]), (&serde_json::json!(20), &serde_json::json!(0.6)));
        assert!(b.get("response_format").is_none());
    }

    #[test]
    fn rejects_empty_or_broken_reply() {
        assert!(parse(r#"{"zh": "  "}"#).is_err());
        assert!(parse(r#"{"en": "x"}"#).is_err());
        assert!(parse("not json").is_err());
    }

    #[test]
    fn prompt_adds_context_only_when_given() {
        let p = prompt(" It rained. ", None, Some("  "));
        assert!(p.contains("It rained."));
        assert!(!p.contains("前一句") && !p.contains("后一句"));
        let p = prompt("It rained.", Some("We stayed in."), Some("Then it stopped."));
        assert!(p.contains("前一句：We stayed in.") && p.contains("后一句：Then it stopped."));
    }

    #[test]
    fn cache_is_keyed_by_sentence_and_model() -> Result<()> {
        let db = Db::open_in_memory()?;
        let t = Translation { zh: "下雨了。".into() };
        db.with_conn(|c| store(c, "It rained.", "m", &t, 1))?;
        assert!(db.with_conn(|c| cached(c, "It rained.", "other"))?.is_none());
        assert_eq!(db.with_conn(|c| cached(c, "It rained.", "m"))?, Some((t.clone(), 1)));
        // 重翻覆盖旧的
        let t2 = Translation { zh: "下过雨。".into() };
        db.with_conn(|c| store(c, "It rained.", "m", &t2, 2))?;
        assert_eq!(db.with_conn(|c| cached(c, "It rained.", "m"))?, Some((t2, 2)));
        Ok(())
    }
}
