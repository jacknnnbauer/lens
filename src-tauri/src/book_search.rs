//! 书内搜索：在一本书（或一篇文章）的正文里逐章找，不用书库例句的索引（它不收太短、太长的句子）。
//! 单个英文单词连变形一起找；短语、带引号的、中文按原样找。都不分大小写，弯引号当直引号。
//! 以 `/` 开头的是正则（见 `book_regex`）。

use std::sync::{Arc, Mutex};

use serde::Serialize;

use crate::app_state::AppState;
use crate::error::{Error, Result};

/// 最多列这么多处
pub const MAX_FOUND: usize = 500;
/// 前后各带大约这么多字
const AROUND: usize = 40;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub chapter: i64,
    /// 这一章里的第几处（从 0 起）
    pub nth: usize,
    /// 在这一章里的位置（0–1），大概值
    pub pos: f64,
    pub before: String,
    pub text: String,
    pub after: String,
}

/// 怎么找：前端用同一套规则在排好的正文里标出来
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Matcher {
    /// 要找的写法：小写、直引号、空白并成一个空格
    pub terms: Vec<String>,
    /// 整词才算；否则只要求从词头开始（边打字边找时后半个词还没打完）
    pub whole: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Results {
    #[serde(flatten)]
    pub matcher: Matcher,
    pub hits: Vec<Found>,
    /// 一共几处（可能比列出来的多）
    pub total: usize,
    /// 按正则找的：写法（不带两头的 `/`）
    pub regex: Option<String>,
    /// 正则写错了：哪里不对
    pub error: Option<String>,
}

fn fold(c: char) -> char {
    match c {
        '’' | '‘' | '＇' => '\'',
        '“' | '”' => '"',
        c if c.is_whitespace() => ' ',
        c => {
            let mut low = c.to_lowercase();
            // 小写后变成两个字的（İ）保持原样，好让位置一一对应
            match (low.next(), low.next()) {
                (Some(l), None) => l,
                _ => c,
            }
        }
    }
}

/// 空白并成一个空格；返回原文和折叠后的，字数一样
fn flat(text: &str) -> (Vec<char>, Vec<char>) {
    let (mut raw, mut low) = (Vec::with_capacity(text.len()), Vec::with_capacity(text.len()));
    for c in text.chars() {
        let f = fold(c);
        if f == ' ' && low.last().is_none_or(|&l| l == ' ') {
            continue;
        }
        raw.push(if f == ' ' { ' ' } else { c });
        low.push(f);
    }
    (raw, low)
}

/// 中日韩文字一个字挨一个字，没有词的边界
fn joins(c: char) -> bool {
    c.is_alphanumeric() && !('\u{2e80}'..='\u{9fff}').contains(&c) && !('\u{ac00}'..='\u{d7af}').contains(&c)
}

/// 按输入定怎么找；`base` 给出一个词的原形。输入是空的返回 None
pub fn matcher(query: &str, base: impl Fn(&str) -> String) -> Option<Matcher> {
    let q: String = flat(query.trim()).1.into_iter().collect();
    let quoted = q.len() > 2 && q.starts_with('"') && q.ends_with('"');
    let q = if quoted { q[1..q.len() - 1].trim().to_string() } else { q };
    if q.is_empty() {
        return None;
    }
    let word = q.chars().all(|c| c.is_ascii_alphabetic());
    if !word || quoted {
        return Some(Matcher { whole: quoted, terms: vec![q] });
    }
    let mut terms = crate::corpus::forms(&q);
    for f in crate::corpus::forms(&base(&q).to_lowercase()) {
        if !f.is_empty() && f.chars().all(|c| c.is_ascii_alphabetic()) && !terms.contains(&f) {
            terms.push(f);
        }
    }
    Some(Matcher { terms, whole: true })
}

/// 折叠后的正文里所有命中的起止（按字数），互不重叠
fn matches(low: &[char], m: &Matcher) -> Vec<(usize, usize)> {
    let mut terms: Vec<Vec<char>> = m.terms.iter().map(|t| t.chars().collect()).filter(|t: &Vec<char>| !t.is_empty()).collect();
    terms.sort_by_key(|t| std::cmp::Reverse(t.len()));
    let mut out = Vec::new();
    let mut i = 0;
    while i < low.len() {
        let hit = terms.iter().find(|t| {
            let end = i + t.len();
            end <= low.len()
                && low[i] == t[0]
                && low[i..end] == t[..]
                && !(i > 0 && joins(low[i - 1]) && joins(t[0]))
                && !(m.whole && end < low.len() && joins(low[end]) && joins(t[t.len() - 1]))
        });
        match hit {
            Some(t) => {
                out.push((i, i + t.len()));
                i += t.len();
            }
            None => i += 1,
        }
    }
    out
}

/// 前后文：约 AROUND 字，英文不从词中间断开
fn around(raw: &[char], from: usize, to: usize) -> (String, String) {
    let mut a = from.saturating_sub(AROUND);
    while a > 0 && a < from && joins(raw[a - 1]) && joins(raw[a]) {
        a += 1;
    }
    let mut z = (to + AROUND).min(raw.len());
    while z < raw.len() && z > to && joins(raw[z - 1]) && joins(raw[z]) {
        z -= 1;
    }
    let text = |s: &[char]| s.iter().collect::<String>();
    let mut before = text(&raw[a..from]).trim_start().to_string();
    let mut after = text(&raw[to..z]).trim_end().to_string();
    if a > 0 {
        before.insert(0, '…');
    }
    if z < raw.len() {
        after.push('…');
    }
    (before, after)
}

pub fn search(chapters: &[(i64, String)], m: &Matcher) -> (Vec<Found>, usize) {
    let (mut hits, mut total) = (Vec::new(), 0);
    for (chapter, text) in chapters {
        let (raw, low) = flat(text);
        let found = matches(&low, m);
        total += found.len();
        for (nth, (a, z)) in found.into_iter().enumerate() {
            if hits.len() >= MAX_FOUND {
                break;
            }
            let (before, after) = around(&raw, a, z);
            hits.push(Found { chapter: *chapter, nth, pos: a as f64 / raw.len().max(1) as f64, before, text: raw[a..z].iter().collect(), after });
        }
    }
    (hits, total)
}

/// 按正则找，规则见 `book_regex`
fn search_regex(chapters: &[(i64, String)], re: &regex::Regex) -> (Vec<Found>, usize) {
    let (mut hits, mut total) = (Vec::new(), 0);
    for (chapter, text) in chapters {
        let lines = crate::book_regex::lines(text);
        let found: Vec<(usize, usize)> = crate::book_regex::find(re, &lines).collect();
        total += found.len();
        if found.is_empty() || hits.len() >= MAX_FOUND {
            continue;
        }
        let raw: Vec<char> = lines.chars().map(|c| if c == '\n' { ' ' } else { c }).collect();
        let (mut byte, mut at) = (0, 0);
        let mut to = |b: usize| {
            at += lines[byte..b].chars().count();
            byte = b;
            at
        };
        for (nth, (a, z)) in found.into_iter().enumerate().take(MAX_FOUND - hits.len()) {
            let (a, z) = (to(a), to(z));
            let (before, after) = around(&raw, a, z);
            hits.push(Found { chapter: *chapter, nth, pos: a as f64 / raw.len().max(1) as f64, before, text: raw[a..z].iter().collect(), after });
        }
    }
    (hits, total)
}

type Texts = Arc<Vec<(i64, String)>>;
/// 上次搜的那本书的正文：接着打字、换词再搜时不用重新解压
static LAST: Mutex<Option<(i64, i64, Texts)>> = Mutex::new(None);

fn texts(state: &AppState, id: i64) -> Result<Option<Texts>> {
    let version: Option<i64> = state.db.with_conn(|c| Ok(c.query_row("SELECT updated_at FROM article WHERE id = ?1", [id], |r| r.get(0)).ok()))?;
    let Some(version) = version else { return Ok(None) };
    let lock = || LAST.lock().map_err(|_| Error::Other("search lock".into()));
    if let Some((i, v, t)) = lock()?.as_ref() {
        if *i == id && *v == version {
            return Ok(Some(t.clone()));
        }
    }
    let article = state.db.with_conn(|c| if crate::db::articles::book_hash(c, id)?.is_none() { crate::db::articles::get(c, id) } else { Ok(None) })?;
    let chapters = match article {
        Some(a) => vec![(0, crate::book_regex::article_text(&a.body))],
        None => match crate::corpus::chapters_of(state, id, crate::epub::joined_text_of_html)? {
            Some(c) => c,
            None => return Ok(None),
        },
    };
    let t: Texts = Arc::new(chapters);
    *lock()? = Some((id, version, t.clone()));
    Ok(Some(t))
}

pub fn run(state: &AppState, id: i64, query: &str) -> Result<Option<Results>> {
    if let Some(p) = crate::book_regex::pattern(query) {
        if p.is_empty() {
            return Ok(None);
        }
        let (hits, total, error) = match crate::book_regex::compile(p) {
            Err(e) => (Vec::new(), 0, Some(e)),
            Ok(re) => {
                let Some(t) = texts(state, id)? else { return Ok(None) };
                let (hits, total) = search_regex(&t, &re);
                (hits, total, None)
            }
        };
        return Ok(Some(Results { matcher: Matcher { terms: Vec::new(), whole: false }, hits, total, regex: Some(p.to_string()), error }));
    }
    let Some(mut m) = matcher(query, |w| crate::lemma::base_form(state, w)) else { return Ok(None) };
    let Some(t) = texts(state, id)? else { return Ok(None) };
    let (mut hits, mut total) = search(&t, &m);
    // 词还没打完（spou…）：按词头找
    if total == 0 && m.whole && m.terms.len() > 1 {
        let part = Matcher { terms: vec![m.terms[0].clone()], whole: false };
        (hits, total) = search(&t, &part);
        m = part;
    }
    Ok(Some(Results { matcher: m, hits, total, regex: None, error: None }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn find(text: &str, q: &str) -> Vec<String> {
        let m = matcher(q, |w| w.to_string()).unwrap();
        search(&[(0, text.to_string())], &m).0.into_iter().map(|h| h.text).collect()
    }

    #[test]
    fn a_single_word_finds_its_inflections_and_nothing_inside_other_words() {
        assert_eq!(find("Go on. She went, he goes; the good goat has gone. ago", "go"), ["Go", "went", "goes", "gone"]);
        // 查变形时连原形一起找
        let m = matcher("went", |_| "go".into()).unwrap();
        assert_eq!(search(&[(0, "They go and went.".into())], &m).1, 2);
    }

    #[test]
    fn phrases_quotes_and_chinese_are_literal() {
        assert_eq!(find("He gave\n up. She gave up", "gave up"), ["gave up", "gave up"]);
        assert_eq!(find("within the box, in the box", "in the"), ["in the"]);
        // 后半个词还没打完也算
        assert_eq!(find("He gave upwards", "gave up"), ["gave up"]);
        assert_eq!(find("go went gopher go", "\"go\""), ["go", "go"]);
        assert_eq!(find("It’s “fine”, isn't it", "it's"), ["It’s"]);
        assert_eq!(find("白鲸是鲸，不是鱼。", "鲸"), ["鲸", "鲸"]);
        assert!(matcher("  ", |w| w.into()).is_none());
        assert!(matcher("\"\"", |w| w.into()).is_some());
    }

    #[test]
    fn snippets_cut_at_words_and_hits_are_counted_per_chapter() {
        let long = format!("{} whale {}", "alpha bravo ".repeat(10), "charlie delta ".repeat(10));
        let m = matcher("whale", |w| w.into()).unwrap();
        let (hits, total) = search(&[(2, long), (5, "Whale. whales".into())], &m);
        assert_eq!(total, 3);
        assert_eq!((hits[0].chapter, hits[0].nth), (2, 0));
        assert!(hits[0].before.starts_with('…') && hits[0].before.ends_with(' '), "{:?}", hits[0].before);
        assert!(hits[0].before.trim_start_matches('…').split_whitespace().all(|w| w == "alpha" || w == "bravo"));
        assert!(hits[0].after.ends_with('…'));
        assert_eq!((hits[2].chapter, hits[2].nth, hits[2].before.as_str(), hits[2].after.as_str()), (5, 1, "Whale. ", ""));
        assert!((hits[0].pos - 0.46).abs() < 0.05);
    }

    #[test]
    fn words_split_by_inline_tags_are_whole_and_note_marks_are_not_part_of_them() {
        let text = crate::epub::joined_text_of_html("<p><span>S</span>EA was</p><p>calm sea<sup>1</sup> and sea<a href=\"#n\"><sup>2</sup></a></p><p>sea</p>go");
        assert_eq!(find(&text, "sea"), ["SEA", "sea", "sea", "sea"], "{text:?}");
    }

    #[test]
    fn patterns_give_the_same_kind_of_hits() {
        let text = crate::epub::joined_text_of_html("<p>It was as\n large as life.</p><p>“She had just\nbegun,” he said, as well as she could.</p>");
        let re = crate::book_regex::compile(r"\bas \w+ as\b").unwrap();
        let (hits, total) = search_regex(&[(3, text)], &re);
        assert_eq!(total, 2);
        assert_eq!((hits[0].chapter, hits[0].nth, hits[0].before.as_str(), hits[0].text.as_str()), (3, 0, "It was ", "as large as"));
        assert_eq!((hits[1].nth, hits[1].text.as_str(), hits[1].after.as_str()), (1, "as well as", " she could."));
        assert!(hits[1].before.contains("life.") || hits[1].before.starts_with('…'));
        assert!(hits[0].pos < hits[1].pos);
        let (hits, total) = search_regex(&[(0, "sea ".repeat(700)), (1, "sea".into())], &crate::book_regex::compile("sea").unwrap());
        assert_eq!((hits.len(), total), (MAX_FOUND, 701));
    }

    /// 真书跑一遍，看耗时：`LENS_BOOKS=<文件夹> cargo test --release pattern_speed -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn pattern_speed() {
        let Ok(dir) = std::env::var("LENS_BOOKS") else { return };
        for f in std::fs::read_dir(dir).unwrap().flatten() {
            let mut chapters = Vec::new();
            let Ok(file) = std::fs::File::open(f.path()) else { continue };
            let Ok(mut zip) = zip::ZipArchive::new(file) else { continue };
            for i in 0..zip.len() {
                let mut e = zip.by_index(i).unwrap();
                if e.name().is_ok_and(|n| n.ends_with("html") || n.ends_with("htm")) {
                    let mut s = String::new();
                    if std::io::Read::read_to_string(&mut e, &mut s).is_ok() {
                        chapters.push((i as i64, crate::epub::joined_text_of_html(&s)));
                    }
                }
            }
            let size: usize = chapters.iter().map(|c| c.1.len()).sum();
            if size < 1_000_000 {
                continue;
            }
            print!("{:.1} MB", size as f64 / 1e6);
            for p in [r"\bas \w+ as\b", r"\bnot only\b.*\bbut\b", "a", r"(a+)+$", r"(\w+\s*)+\d$", r"\w{3,200}ing\b.{0,100}\bthe\b"] {
                let t = std::time::Instant::now();
                let n = search_regex(&chapters, &crate::book_regex::compile(p).unwrap()).1;
                print!("  {p}: {n} / {} ms", t.elapsed().as_millis());
            }
            println!();
        }
    }

    #[test]
    fn at_most_500_are_listed_but_all_are_counted() {
        let m = matcher("sea", |w| w.into()).unwrap();
        let (hits, total) = search(&[(0, "sea ".repeat(700))], &m);
        assert_eq!((hits.len(), total), (MAX_FOUND, 700));
    }
}
