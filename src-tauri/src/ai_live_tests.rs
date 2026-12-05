//! 真连 AI 服务的检查（默认跳过）：每项 AI 功能各问一次，看模型的回答能不能被解析。
//! 用设置里存的 Key（凭据管理器 Lens/online/ai-<服务>）：
//!   $env:LENS_LIVE_SERVICE="openrouter"; cargo test --lib ai_live -- --ignored --nocapture
//! 可选 LENS_LIVE_MODEL 指定模型、LENS_LIVE_ROUNDS 每项问几次（默认 1）。

use std::time::{Duration, Instant};

use crate::ai::{self, Conn};
use crate::db::Db;
use crate::error::Result;

fn live_conn() -> Conn {
    let service = std::env::var("LENS_LIVE_SERVICE").unwrap_or_else(|_| "openrouter".into());
    let model = std::env::var("LENS_LIVE_MODEL").unwrap_or_default();
    let cfg: crate::settings::Ai = serde_json::from_value(serde_json::json!({ "service": service, "serviceModel": model })).unwrap();
    let key = crate::online::credentials::read(&ai::key_id(&service)).unwrap();
    ai::connect(&cfg, key).expect("先在设置里存好这家服务的 Key")
}

type Check = fn(&str) -> Result<()>;

#[test]
#[ignore]
fn ai_live_every_feature_parses() {
    let conn = live_conn();
    let db = Db::open_in_memory().unwrap();
    let rounds: usize = std::env::var("LENS_LIVE_ROUNDS").ok().and_then(|s| s.parse().ok()).unwrap_or(1);
    let examples = format!("{}\n\nReply with JSON only, in exactly this format:\n{{\"examples\": [{{\"en\": \"English sentence\", \"zh\": \"中文翻译\", \"collocation\": \"generation gap\", \"clause\": \"\"}}]}}", ai::SYSTEM);
    let cases: Vec<(&str, String, String, &str, Check)> = vec![
        ("双语例句", examples, ai::prompt("reluctant", Some("不情愿的"), "", 3, &ai::Style::default()), "", |t| {
            let v: serde_json::Value = serde_json::from_str(t)?;
            let n = v["examples"].as_array().map_or(0, |a| a.len());
            if n == 0 { Err(crate::error::Error::Other("没有例句".into())) } else { Ok(()) }
        }),
        ("整句翻译", crate::translate_ai::SYSTEM.into(), crate::translate_ai::prompt("The committee deferred its decision until more data became available.", None, None), crate::translate_ai::JSON_FORMAT, |t| crate::translate_ai::parse(t).map(|_| ())),
        ("长难句拆解", crate::sentence_ai::SYSTEM.into(), crate::sentence_ai::prompt("What surprised me most was that the man who had built the company never once mentioned money.", None, None), crate::sentence_ai::JSON_FORMAT, |t| crate::sentence_ai::parse(t).map(|_| ())),
        ("英文怎么说·短词", crate::expression_ai::SYSTEM_USAGE.into(), crate::expression_ai::prompt_usage("敷衍", None), crate::expression_ai::JSON_FORMAT_USAGE, |t| crate::expression_ai::parse_usage(t).map(|_| ())),
        ("英文怎么说·句子", crate::expression_ai::SYSTEM.into(), crate::expression_ai::prompt("这周五之前请务必把报价发给我们，晚了就赶不上开标了", None), crate::expression_ai::JSON_FORMAT, |t| crate::expression_ai::parse(t).map(|_| ())),
        ("更多说法", crate::expression_entry::SYSTEM.into(), crate::expression_entry::prompt("气死我了"), crate::expression_entry::JSON_FORMAT, |t| crate::expression_entry::parse(t).map(|_| ())),
    ];
    println!("服务 {} · 模型 {}", conn.name, conn.model);
    let mut failed = 0;
    for (name, system, user, format, check) in &cases {
        for round in 1..=rounds {
            let t = Instant::now();
            let res = tauri::async_runtime::block_on(ai::complete_json(&db, &conn, name, system, user, format, 4000, Duration::from_secs(120)));
            let secs = t.elapsed().as_secs_f32();
            match res.and_then(|(text, _)| check(&text).map(|_| text)) {
                Ok(text) => println!("  ✓ {name} #{round}  {secs:.1}s  {}", text.chars().take(90).collect::<String>().replace('\n', " ")),
                Err(e) => {
                    failed += 1;
                    println!("  ✗ {name} #{round}  {secs:.1}s  {e}");
                }
            }
        }
    }
    println!("失败 {failed} / {}", cases.len() * rounds);
}
