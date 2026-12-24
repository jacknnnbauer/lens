//! 词汇网络的在线 AI 版：点「词汇网络」标题才生成，按 词 + 模型 缓存，以后打开不再花钱。
//! 还是四组（派生词、同根词、易混词、近义词），另外本词和每个词带词性和中文释义，词根带含义，易混词带一句怎么区分。
//! 模型偶尔会编出不存在的词：只留下本地词典、COCA 或 WordNet 里查得到的。

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};
use crate::word_family::{FamilyGroup, WordFamily, WordNote};

/// 每组最多几个词（和规则版一样）
const MAX_PER_GROUP: usize = 10;
const KINDS: [&str; 4] = ["derived", "root", "confusable", "synonym"];

pub const SYSTEM: &str = "你帮中国的英语学习者把一个英文单词放进它的「词汇网络」里，分四组：\n\
- derived 派生词：同一个词干加前后缀变出来的词（rust → rusty, rustproof）；不要单纯的词形变化（复数、过去式、比较级）；-ed、-ing 形式只有在词典里能单独当形容词或名词用的才收（rusted, rusting）。\n\
- root 同根词：词根相同、前缀不同的词（convulse → revulsion, avulsion）；给出词根和它的中文含义。没有可拆的词根就留空。\n\
- confusable 易混词：拼写或读音相近、学习者容易用错的词（affect / effect）；每个给一句中文说明和本词怎么区分，不超过 30 字。\n\
- synonym 近义词：意思相近、日常常用的词。\n\n\
要求：只给真实存在、常见词典里查得到的单个英文词（可以带连字符），全部小写；每组最多 8 个，宁缺毋滥，不确定的不要给；\
本词和每个相关词都配一条 gloss：先写词性（n. / v. / adj. / adv.），再写简体中文释义，最多两个意思，用「；」隔开，中文不超过 14 字；\
相关词取和本词相关的意思；有两种词性就写成「adj. 防锈的；v. 使防锈」；很少用的词在末尾加「（罕用）」。";

pub const JSON_FORMAT: &str = r#"只输出 JSON，格式：
{"gloss": "n. 铁锈；v. 生锈", "root": "词根（没有就空字符串）", "rootMeaning": "词根的中文含义",
 "derived": [{"word": "rusty", "gloss": "adj. 生锈的；荒疏的"}],
 "rootWords": [{"word": "...", "gloss": "..."}],
 "confusable": [{"word": "...", "gloss": "...", "note": "和本词的区别"}],
 "synonym": [{"word": "...", "gloss": "..."}]}"#;

pub fn prompt(word: &str) -> String {
    format!("单词：{word}")
}

#[derive(Debug, Clone, Default, Deserialize)]
struct RawWord {
    #[serde(default)]
    word: String,
    #[serde(default)]
    gloss: String,
    #[serde(default)]
    note: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Raw {
    #[serde(default)]
    gloss: String,
    #[serde(default)]
    root: String,
    #[serde(default)]
    root_meaning: String,
    #[serde(default)]
    derived: Vec<RawWord>,
    #[serde(default)]
    root_words: Vec<RawWord>,
    #[serde(default)]
    confusable: Vec<RawWord>,
    #[serde(default)]
    synonym: Vec<RawWord>,
}

/// 缓存里存的样子
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    pub root: Option<String>,
    pub root_meaning: Option<String>,
    /// 本词的词性和释义；早先存下的没有
    #[serde(default)]
    pub gloss: Option<String>,
    /// 按 KINDS 的顺序，每组的词
    pub groups: Vec<(String, Vec<String>)>,
    pub notes: Vec<WordNote>,
}

impl Saved {
    pub fn into_family(self, word: &str) -> WordFamily {
        let groups = self
            .groups
            .into_iter()
            .filter_map(|(k, words)| KINDS.iter().find(|x| **x == k).map(|kind| FamilyGroup { kind, words }))
            .filter(|g| !g.words.is_empty())
            .collect();
        WordFamily {
            word: word.to_string(),
            stem: word.to_string(),
            root: self.root,
            groups,
            root_meaning: self.root_meaning,
            gloss: self.gloss,
            notes: self.notes,
            ai: true,
        }
    }
}

fn bad() -> Error {
    Error::Online(crate::i18n::t("这次没整理好，再点一下试试", "That didn't come out right. Click again to retry").into())
}

/// 解析模型输出：只留单个小写英文词、不是本词、查得到（known）的；每组去重、最多 MAX_PER_GROUP 个；一个词都没留下算失败
pub fn parse(word: &str, text: &str, known: &dyn Fn(&str) -> bool) -> Result<Saved> {
    let raw: Raw = serde_json::from_str(crate::ai::json_part(text)).map_err(|_| bad())?;
    let word = word.trim().to_lowercase();
    let mut notes = Vec::new();
    let mut seen = std::collections::BTreeSet::new();
    let mut groups = Vec::new();
    for (kind, list) in [("derived", &raw.derived), ("root", &raw.root_words), ("confusable", &raw.confusable), ("synonym", &raw.synonym)] {
        let mut words = Vec::new();
        for w in list {
            let lw = w.word.trim().to_lowercase();
            let clean = !lw.is_empty() && lw.len() <= 24 && lw.chars().all(|c| c.is_ascii_lowercase() || c == '-');
            if !clean || lw == word || words.contains(&lw) || !known(&lw) || words.len() >= MAX_PER_GROUP {
                continue;
            }
            // 同一个词只在第一次出现的组里给释义
            if seen.insert(lw.clone()) {
                notes.push(WordNote { word: lw.clone(), gloss: w.gloss.trim().to_string(), note: w.note.trim().to_string() });
            } else if kind == "confusable" && !w.note.trim().is_empty() {
                if let Some(n) = notes.iter_mut().find(|n| n.word == lw) {
                    n.note = w.note.trim().to_string();
                }
            }
            words.push(lw);
        }
        groups.push((kind.to_string(), words));
    }
    if groups.iter().all(|(_, w)| w.is_empty()) {
        return Err(bad());
    }
    let root = Some(raw.root.trim().to_lowercase()).filter(|r| !r.is_empty() && groups[1].1.len() + groups[0].1.len() > 0);
    let root_meaning = root.as_ref().and(Some(raw.root_meaning.trim().to_string())).filter(|m| !m.is_empty());
    let gloss = Some(raw.gloss.trim().to_string()).filter(|g| !g.is_empty());
    Ok(Saved { root, root_meaning, gloss, groups, notes })
}

pub fn cached(conn: &Connection, word: &str, model: &str) -> Result<Option<Saved>> {
    let row: Option<String> = conn
        .query_row("SELECT payload FROM word_family_ai WHERE word = ?1 AND model = ?2", params![word, model], |r| r.get(0))
        .optional()?;
    Ok(row.and_then(|p| serde_json::from_str(&p).ok()))
}

pub fn store(conn: &Connection, word: &str, model: &str, saved: &Saved, now: i64) -> Result<()> {
    conn.execute(
        "INSERT INTO word_family_ai (word, model, payload, created_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(word, model) DO UPDATE SET payload = excluded.payload, created_at = excluded.created_at",
        params![word, model, serde_json::to_string(saved)?, now],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;

    const REPLY: &str = r#"```json
{"gloss": " v. 抽搐；使震动 ", "root": "VULS", "rootMeaning": "拉扯",
 "derived": [{"word": "Convulsion", "gloss": "抽搐"}, {"word": "convulsive", "gloss": "痉挛的"}, {"word": "convulse", "gloss": "本词"}],
 "rootWords": [{"word": "revulsion", "gloss": "厌恶"}, {"word": "flimbulsion", "gloss": "编的"}],
 "confusable": [{"word": "compulsion", "gloss": "强迫", "note": "com- 是「强迫」，con- 是「一起拉扯」"}, {"word": "two words", "gloss": "x"}],
 "synonym": [{"word": "spasm", "gloss": "痉挛"}, {"word": "convulsion", "gloss": "重复"}]}
```"#;

    fn known(w: &str) -> bool {
        w != "flimbulsion"
    }

    #[test]
    fn keeps_only_real_single_words_and_drops_the_word_itself() -> Result<()> {
        let s = parse("convulse", REPLY, &known)?;
        let f = s.into_family("convulse");
        let words = |k: &str| f.groups.iter().find(|g| g.kind == k).map(|g| g.words.clone()).unwrap_or_default();
        assert_eq!(words("derived"), ["convulsion", "convulsive"]);
        assert_eq!(words("root"), ["revulsion"]);
        assert_eq!(words("confusable"), ["compulsion"]);
        assert_eq!(words("synonym"), ["spasm", "convulsion"]);
        assert_eq!((f.root.as_deref(), f.root_meaning.as_deref()), (Some("vuls"), Some("拉扯")));
        assert!(f.ai);
        assert_eq!(f.gloss.as_deref(), Some("v. 抽搐；使震动"));
        let note = f.notes.iter().find(|n| n.word == "compulsion").unwrap();
        assert_eq!((note.gloss.as_str(), note.note.as_str()), ("强迫", "com- 是「强迫」，con- 是「一起拉扯」"));
        // 两组都有的词只给一次释义，取第一次的
        assert_eq!(f.notes.iter().filter(|n| n.word == "convulsion").count(), 1);
        assert_eq!(f.notes.iter().find(|n| n.word == "convulsion").unwrap().gloss, "抽搐");
        Ok(())
    }

    #[test]
    fn nothing_usable_or_not_json_is_an_error() {
        assert!(parse("x", "not json", &known).is_err());
        assert!(parse("convulse", r#"{"derived": [{"word": "flimbulsion"}]}"#, &known).is_err());
    }

    #[test]
    fn replies_saved_before_the_word_itself_had_a_gloss_still_open() -> Result<()> {
        let old = r#"{"root":null,"rootMeaning":null,"groups":[["derived",["trucker"]]],"notes":[]}"#;
        let f = serde_json::from_str::<Saved>(old)?.into_family("truck");
        assert_eq!((f.gloss, f.groups.len()), (None, 1));
        Ok(())
    }

    #[test]
    fn cache_round_trips_by_word_and_model() -> Result<()> {
        let db = Db::open_in_memory()?;
        let s = parse("convulse", REPLY, &known)?;
        db.with_conn(|c| store(c, "convulse", "deepseek-chat", &s, 1))?;
        assert_eq!(db.with_conn(|c| cached(c, "convulse", "deepseek-chat"))?, Some(s));
        assert_eq!(db.with_conn(|c| cached(c, "convulse", "other"))?, None);
        Ok(())
    }
}
