//! 生词本、语境句用的原形（ran → run，convulsed → convulse）。
//! 很多词典把屈折形式也收成词条（多半是 `@@@LINK` 跳到原形），所以「词典里查得到」不能说明它就是原形。
//! 判断顺序：不规则表（内置 + WordNet）→ COCA 原形表（只收原形；没导入 COCA 时用 WordNet 词表）→ 词典里这个词跳转到的词头 → 原样。

use crate::app_state::AppState;
use crate::batch::parse::{irregular, suffix_candidates};
use crate::dict::index::normalize_key;
use crate::dict::LoadedDict;
use crate::query::normalize_query;

/// 由查询词得到原形（小写、归一化）。短语原样返回。
pub fn base_form(state: &AppState, query: &str) -> String {
    let word = normalize_key(&normalize_query(query));
    let coca = state.coca();
    let wordnet = state.wordnet();
    if irregular(&word).is_none() {
        if let Some(base) = wordnet.as_ref().and_then(|wn| wn.irregular(&word)) {
            return base.to_string();
        }
    }
    let dicts = state.dicts.all().unwrap_or_default();
    resolve(
        &word,
        &|w| match (&coca, &wordnet) {
            (Some(c), _) => c.has_lemma(w),
            // WordNet 把 rusted、tired 这类分词形容词也收成词：只当形容词、又有更短的原形（rust、tire）时不算原形；
            // building、meeting 这种还能当名词的照常算
            (None, Some(wn)) => {
                wn.has(w)
                    && !(w == word.as_str()
                        && (w.ends_with("ed") || w.ends_with("ing"))
                        && wn.poses(w) == crate::wordnet::ADJ
                        && suffix_candidates(w).iter().any(|c| c != w && wn.has(c)))
            }
            (None, None) => false,
        },
        &|w| redirect_targets(&dicts, w),
    )
}

/// 各本词典里这个词的词条所显示的词头（跟随 `@@@LINK` 之后），小写
fn redirect_targets(dicts: &[LoadedDict], word: &str) -> Vec<String> {
    let mut out = Vec::new();
    for d in dicts {
        let Ok(hits) = d.source.lookup(word) else { continue };
        for h in hits {
            let hw = normalize_key(&h.headword);
            if !hw.is_empty() && !out.contains(&hw) {
                out.push(hw);
            }
        }
    }
    out
}

/// is_lemma：COCA 原形表里有没有；headwords：词典里查这个词得到的词头
pub fn resolve(word: &str, is_lemma: &dyn Fn(&str) -> bool, headwords: &dyn Fn(&str) -> Vec<String>) -> String {
    if word.is_empty() || word.contains(' ') {
        return word.to_string();
    }
    if let Some(l) = irregular(word) {
        return l.to_string();
    }
    if is_lemma(word) {
        return word.to_string();
    }
    let candidates = suffix_candidates(word);
    if let Some(c) = candidates.iter().find(|c| is_lemma(c)) {
        return c.clone();
    }
    // 词典里这个词跳到了某个候选原形（convulsed → convulse）
    let targets = headwords(word);
    if let Some(c) = candidates.iter().find(|c| targets.contains(c)) {
        return c.clone();
    }
    word.to_string()
}

/// 简释像不像释义：字母和汉字至少占四成（以前会把 COCA 词频表的一串数字存成简释）
pub fn looks_like_gloss(s: &str) -> bool {
    let chars: Vec<char> = s.chars().filter(|c| !c.is_whitespace()).collect();
    if chars.is_empty() {
        return false;
    }
    let letters = chars.iter().filter(|c| c.is_alphabetic()).count();
    letters * 5 >= chars.len() * 2
}

/// 查词用的后备原形：-ed / -ing 词自己在 COCA 里就是原形（acknowledged、interesting 当形容词收了），
/// 但它也是某个动词的分词时，返回那个动词。只给「查不到这个词的词典」再查一次用（牛津高阶没有 acknowledged），
/// 不改生词本按什么原形收词。
pub fn participle_verb(word: &str, is_lemma: &dyn Fn(&str) -> bool) -> Option<String> {
    // 太短的 -ed / -ing（red、need、seed、bring）多半不是分词
    if word.chars().count() < 5 || !(word.ends_with("ed") || word.ends_with("ing")) {
        return None;
    }
    suffix_candidates(word).into_iter().find(|c| c != word && c.chars().count() >= 3 && is_lemma(c))
}

/// [`participle_verb`]，用 COCA 原形表（没导入时用 WordNet）判断
pub fn participle_base(state: &AppState, word: &str) -> Option<String> {
    let word = normalize_key(&normalize_query(word));
    let coca = state.coca();
    let wordnet = state.wordnet();
    participle_verb(&word, &|w| match (&coca, &wordnet) {
        (Some(c), _) => c.has_lemma(w),
        (None, Some(wn)) => wn.has(w),
        (None, None) => false,
    })
}

/// 启动时清掉不像释义的简释（下次收藏、或在列表里手动补上）。返回清掉的条数。
pub fn clear_bad_briefs(state: &AppState) -> crate::error::Result<usize> {
    let rows = state.db.with_conn(crate::db::words::all_briefs)?;
    let bad: Vec<i64> = rows.into_iter().filter(|(_, b)| !looks_like_gloss(b)).map(|(id, _)| id).collect();
    for id in &bad {
        state.db.with_conn(|c| {
            c.execute("UPDATE word SET brief = NULL WHERE id = ?1", rusqlite::params![id])?;
            Ok(())
        })?;
    }
    if !bad.is_empty() {
        tracing::info!(n = bad.len(), "生词本：清掉不像释义的简释");
    }
    Ok(bad.len())
}

/// 启动时整理：以前按屈折形式收藏的词（convulsed、recaptured）并到原形下，语境句的 lemma 一并改正。返回合并 / 改名的词数。
pub fn normalize_saved(state: &AppState) -> crate::error::Result<usize> {
    let words = state.db.with_conn(crate::db::words::all_lemmas)?;
    let mut changed = 0;
    for (id, lemma) in words {
        let base = base_form(state, &lemma);
        if base.is_empty() || base == lemma {
            continue;
        }
        state.db.with_conn(|c| {
            crate::db::words::merge_into(c, id, &base)?;
            c.execute("UPDATE context SET lemma = ?2 WHERE lemma = ?1", rusqlite::params![lemma, base])?;
            Ok(())
        })?;
        tracing::info!(from = %lemma, to = %base, "生词本：并到原形");
        changed += 1;
    }
    Ok(changed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn participle_adjectives_fall_back_to_their_verb() {
        let lemmas = ["acknowledged", "acknowledge", "interesting", "interest", "tired", "tire", "red", "bring"];
        let is = |w: &str| lemmas.contains(&w);
        assert_eq!(participle_verb("acknowledged", &is).as_deref(), Some("acknowledge"));
        assert_eq!(participle_verb("interesting", &is).as_deref(), Some("interest"));
        assert_eq!(participle_verb("tired", &is).as_deref(), Some("tire"));
    }

    #[test]
    fn other_words_have_no_participle_fallback() {
        let lemmas = ["red", "bring", "need", "seed"];
        let is = |w: &str| lemmas.contains(&w);
        // 不是 -ed / -ing、或者去掉词尾后不是词：没有后备
        assert_eq!(participle_verb("red", &is), None);
        assert_eq!(participle_verb("bring", &is), None);
        assert_eq!(participle_verb("need", &is), None);
        assert_eq!(participle_verb("seed", &is), None);
        assert_eq!(participle_verb("acknowledged", &is), None);
        assert_eq!(participle_verb("", &is), None);
    }

    #[test]
    fn spots_number_soup_briefs() {
        assert!(!looks_like_gloss("v11677127815067827115425n15725733154211193147 28"));
        assert!(looks_like_gloss("to hit hard"));
        assert!(looks_like_gloss("v. 猛击；重击"));
        assert!(looks_like_gloss("1. 一代人 (pl. 2)"));
    }

    #[test]
    fn prefers_irregulars_coca_then_redirects() {
        let coca = |w: &str| ["run", "capture", "thing", "news", "feed"].contains(&w);
        let dict = |w: &str| match w {
            "convulsed" => vec!["convulse".to_string()],
            "recaptured" => vec!["recapture".to_string()],
            "blorbed" => vec!["blorbed".to_string()],
            _ => vec![w.to_string()],
        };
        assert_eq!(resolve("ran", &coca, &dict), "run");
        assert_eq!(resolve("running", &coca, &dict), "run");
        assert_eq!(resolve("captured", &coca, &dict), "capture");
        assert_eq!(resolve("convulsed", &coca, &dict), "convulse");
        assert_eq!(resolve("recaptured", &coca, &dict), "recapture");
        // 本身就是原形的词不被词尾规则误伤（thing ≠ th + ing，news ≠ new + s，feed ≠ fee + d）
        assert_eq!(resolve("thing", &coca, &dict), "thing");
        assert_eq!(resolve("news", &coca, &dict), "news");
        assert_eq!(resolve("feed", &coca, &dict), "feed");
        // 词典里是独立词条、没有跳转：保持原样
        assert_eq!(resolve("blorbed", &coca, &dict), "blorbed");
        assert_eq!(resolve("take off", &coca, &dict), "take off");
    }
}
