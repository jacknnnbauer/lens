//! 词头用的数据（`scripts/build_headword.py` 生成）：音标、音节和重音、构词。
//! 每行 词 \t 音标 \t 音节（re-LUC-tant-ly，大写的是重读）\t 构词（reluctant=不情愿的+ly=…地），没有的留空。

use serde::Serialize;
use std::collections::HashMap;
use std::io::Read;
use std::sync::OnceLock;

const DATA: &[u8] = include_bytes!("../data/headword.tsv.gz");

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Part {
    pub text: String,
    pub gloss: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Headword {
    /// 音标，不带斜线；没有为空
    pub ipa: String,
    /// 字母按音节分好，连起来就是这个词；对不上的为空
    pub syllables: Vec<String>,
    /// 重读的是第几个音节
    pub stress: Option<usize>,
    /// 构词；拆不了的为空
    pub parts: Vec<Part>,
}

/// 词 → 后三列；第一次用时解压（几毫秒），用到哪个词才拆哪一行
fn table() -> &'static HashMap<String, String> {
    static TABLE: OnceLock<HashMap<String, String>> = OnceLock::new();
    TABLE.get_or_init(|| {
        let mut text = String::new();
        if let Err(e) = flate2::read::GzDecoder::new(DATA).read_to_string(&mut text) {
            tracing::warn!(error = %e, "词头数据损坏");
        }
        text.lines().filter_map(|l| l.split_once('\t')).map(|(w, rest)| (w.to_string(), rest.to_string())).collect()
    })
}

pub fn get(word: &str) -> Option<Headword> {
    let row = table().get(&word.trim().to_lowercase())?;
    let mut cols = row.split('\t');
    let ipa = cols.next().unwrap_or_default().to_string();
    let raw: Vec<&str> = cols.next().unwrap_or_default().split('-').filter(|s| !s.is_empty()).collect();
    let stress = raw.iter().position(|s| s.chars().any(char::is_uppercase));
    let parts = cols
        .next()
        .unwrap_or_default()
        .split('+')
        .filter_map(|p| p.split_once('='))
        .map(|(text, gloss)| Part { text: text.into(), gloss: gloss.into() })
        .collect();
    let syllables = if stress.is_some() { raw.iter().map(|s| s.to_lowercase()).collect() } else { Vec::new() };
    Some(Headword { ipa, syllables, stress, parts })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_ipa_syllables_and_parts() {
        let h = get("Reluctantly").unwrap();
        assert_eq!(h.ipa, "rɪˈlʌktəntli");
        assert_eq!(h.syllables, ["re", "luc", "tant", "ly"]);
        assert_eq!(h.stress, Some(1));
        assert_eq!(h.parts, [Part { text: "reluctant".into(), gloss: "不情愿的".into() }, Part { text: "ly".into(), gloss: "…地".into() }]);
    }

    #[test]
    fn words_that_should_not_be_split_have_no_parts() {
        for w in ["display", "refuse", "disease", "understand", "supper"] {
            assert!(get(w).is_some_and(|h| h.parts.is_empty()), "{w}");
        }
        assert!(get("词典").is_none() && get("").is_none() && get("zzzz").is_none());
    }

    #[test]
    fn every_row_adds_up_to_its_word() {
        let mut n = 0;
        for w in table().keys() {
            let h = get(w).unwrap();
            assert!(h.syllables.is_empty() || h.syllables.concat() == *w, "{w} {:?}", h.syllables);
            assert!(h.parts.is_empty() || h.parts.iter().map(|p| p.text.as_str()).collect::<String>() == *w, "{w} {:?}", h.parts);
            assert_eq!(h.syllables.is_empty(), h.stress.is_none(), "{w}");
            n += usize::from(!h.parts.is_empty());
        }
        assert!(table().len() > 25_000 && n > 3_000, "{n}");
    }
}
