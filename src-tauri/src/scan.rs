//! 文章生词扫描：把一篇英文切成词、还原成原形，按词频排名找出超过「词汇量」的词。
//!
//! - 排名用 COCA（导入过时）或内置词频表；两边都没有、WordNet 也不认识的（人名、拼写错误）不算。
//! - 句中大写开头的词当专有名词跳过；全大写的缩写跳过；缩约形式取前半（don't → do）。
//! - 已收藏的词标「已收藏」，用户标过「认识」的词标「认识」，其余超过词汇量的是生词。
//! - 每个词带上它第一次出现的那句话（收藏时当语境句）。偏移都是 UTF-16，前端直接用来高亮。

use std::collections::{HashMap, HashSet};

use serde::Serialize;

use crate::capture::sentence;

pub struct Lexicon<'a> {
    /// 原形的词频排名（1 = 最常用）
    pub rank: &'a dyn Fn(&str) -> Option<u32>,
    /// 是不是真词（WordNet 或词频表里有）
    pub is_word: &'a dyn Fn(&str) -> bool,
    /// 不规则变形 → 原形（went → go）
    pub irregular: &'a dyn Fn(&str) -> Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    New,
    Saved,
    Known,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanWord {
    pub lemma: String,
    /// 文中出现过的词形（小写，按出现顺序）
    pub forms: Vec<String>,
    pub count: u32,
    pub rank: Option<u32>,
    pub status: Status,
    /// 第一次出现的那句话与词在句中的 UTF-16 区间
    pub sentence: Option<String>,
    pub hl_start: usize,
    pub hl_end: usize,
    /// 每次出现都是大写开头（都在句首）：出现多次还这样，多半是人名地名
    pub capitalized: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanToken {
    pub start: usize,
    pub end: usize,
    /// words 里的下标
    pub word: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub words: Vec<ScanWord>,
    pub tokens: Vec<ScanToken>,
    /// 计入的词次（不含专有名词、缩写、不认识的串）
    pub total: u32,
    /// 不同的原形数
    pub unique: u32,
    /// 认识的词次占比（生词以外的都算认识）
    pub coverage: f32,
}

/// 文本里的一个词：UTF-16 区间、原文
struct Raw<'t> {
    start16: usize,
    end16: usize,
    byte: usize,
    text: &'t str,
    /// 句首（前面是段首或句末标点）
    sentence_start: bool,
}

/// 连字符前的这些前缀不单独算词（non-essential、anti-inflation、re-elect）
const HYPHEN_PREFIXES: &[&str] = &["non", "anti", "pre", "post", "re", "co", "multi", "semi", "sub", "inter", "self", "ex", "pro", "mid", "neo", "pseudo", "quasi", "ultra"];

fn is_apostrophe(c: char) -> bool {
    matches!(c, '\'' | '’')
}

/// 切词：连续字母为一个词，中间可夹撇号（don't、O’Brien）；连字符当分隔
fn words(text: &str) -> Vec<Raw<'_>> {
    let mut out = Vec::new();
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    let (mut i, mut u16pos) = (0, 0usize);
    // 上一个非空白字符是不是句末标点（段首也算句首）
    let mut at_start = true;
    while i < chars.len() {
        let (b, c) = chars[i];
        if c.is_alphabetic() && c.is_ascii() {
            let (start_b, start16) = (b, u16pos);
            let mut j = i;
            let mut end16 = u16pos;
            while j < chars.len() {
                let ch = chars[j].1;
                let next_alpha = chars.get(j + 1).is_some_and(|(_, n)| n.is_ascii_alphabetic());
                if ch.is_ascii_alphabetic() || (is_apostrophe(ch) && next_alpha) {
                    end16 += ch.len_utf16();
                    j += 1;
                } else {
                    break;
                }
            }
            let end_b = chars.get(j).map_or(text.len(), |x| x.0);
            out.push(Raw { start16, end16, byte: start_b, text: &text[start_b..end_b], sentence_start: at_start });
            at_start = false;
            u16pos = end16;
            i = j;
            continue;
        }
        if matches!(c, '.' | '!' | '?' | '\n' | '。' | '！' | '？') {
            at_start = true;
        } else if !c.is_whitespace() && !matches!(c, '"' | '“' | '”' | '\'' | '‘' | '’' | '(' | ')' | '[' | ']' | '—' | '-' | '–' | '*' | '•') {
            at_start = false;
        }
        u16pos += c.len_utf16();
        i += 1;
    }
    out
}

/// 缩约形式取前半：don't → do，can't → can，won't → will，it's → it
fn strip_contraction(lower: &str) -> String {
    let Some(p) = lower.find(is_apostrophe) else { return lower.to_string() };
    let (head, tail) = (&lower[..p], &lower[p..]);
    let tail: String = tail.chars().skip(1).collect();
    if tail == "t" {
        return match head {
            "can" | "ca" => "can".into(),
            "won" | "wo" => "will".into(),
            "shan" | "sha" => "shall".into(),
            h => h.strip_suffix('n').unwrap_or(h).to_string(),
        };
    }
    head.to_string()
}

/// 原形：不规则变形表 → 词本身和按词尾规则得到的候选里，是真词且最常用的那个
/// （wages 的候选 wag、wage 都是词，取 wage；species 自己在词表里排名更靠前，就不拆）
pub fn lemma(lower: &str, lx: &Lexicon) -> String {
    if let Some(base) = (lx.irregular)(lower) {
        return base;
    }
    let options: Vec<String> = std::iter::once(lower.to_string())
        .chain(crate::batch::parse::suffix_candidates(lower).into_iter().filter(|c| c != lower))
        .filter(|c| (lx.is_word)(c))
        .collect();
    // 同样常用时取候选原形（COCA 查 eroded 得到的就是 erode 那一行）
    options.into_iter().min_by_key(|c| ((lx.rank)(c).unwrap_or(u32::MAX), c == lower)).unwrap_or_else(|| lower.to_string())
}

/// 用现成的词频表组一个 Lexicon：导入过 COCA 用 COCA 的排名，否则用内置词频表；是不是词看 WordNet 和词频表
pub fn with_lexicon<R>(coca: Option<&crate::coca::Coca>, wordnet: Option<&crate::wordnet::WordNet>, f: impl FnOnce(&Lexicon) -> R) -> R {
    let freq = crate::freq::get();
    // COCA 2 万词表里没有的（an 这类功能词、较生僻的词）再查内置词频表，免得把 an 当成生词
    let rank = |w: &str| match coca {
        Some(c) => c.lookup(w).first().map(|e| e.rank).or_else(|| freq.rank(w)),
        None => freq.rank(w),
    };
    let is_word = |w: &str| wordnet.is_some_and(|wn| wn.has(w)) || freq.rank(w).is_some();
    let irregular = |w: &str| {
        crate::batch::parse::irregular(w)
            .map(str::to_string)
            .or_else(|| wordnet.and_then(|wn| wn.irregular(w)).map(str::to_string))
    };
    f(&Lexicon { rank: &rank, is_word: &is_word, irregular: &irregular })
}

pub fn scan(text: &str, level: u32, lx: &Lexicon, saved: &HashSet<String>, known: &HashSet<String>) -> ScanResult {
    let mut words_out: Vec<ScanWord> = Vec::new();
    let mut index: HashMap<String, usize> = HashMap::new();
    let mut tokens = Vec::new();
    let mut lemma_cache: HashMap<String, String> = HashMap::new();
    let (mut total, mut new_tokens) = (0u32, 0u32);
    let mut unique: HashSet<String> = HashSet::new();

    for w in words(text) {
        let first_upper = w.text.chars().next().is_some_and(|c| c.is_ascii_uppercase());
        let all_upper = w.text.chars().filter(|c| c.is_ascii_alphabetic()).all(|c| c.is_ascii_uppercase());
        // 缩写（NASA、UK）；句中大写开头的专有名词（London、Biden）
        if (all_upper && w.text.len() >= 2) || (first_upper && !w.sentence_start) {
            continue;
        }
        let lower = strip_contraction(&w.text.to_lowercase());
        if lower.len() < 2 && lower != "a" && lower != "i" {
            continue;
        }
        if text[w.byte + w.text.len()..].starts_with('-') && HYPHEN_PREFIXES.contains(&lower.as_str()) {
            continue;
        }
        let lem = lemma_cache.entry(lower.clone()).or_insert_with(|| lemma(&lower, lx)).clone();
        let rank = (lx.rank)(&lem);
        if rank.is_none() && !(lx.is_word)(&lem) {
            continue;
        }
        total += 1;
        unique.insert(lem.clone());
        let status = if saved.contains(&lem) {
            Some(Status::Saved)
        } else if known.contains(&lem) {
            Some(Status::Known)
        } else if rank.is_none_or(|r| r > level) {
            Some(Status::New)
        } else {
            None
        };
        let Some(status) = status else { continue };
        if status == Status::New {
            new_tokens += 1;
        }
        let idx = match index.get(&lem) {
            Some(&i) => i,
            None => {
                let (sentence, hl_start, hl_end) = sentence_of(text, &w);
                words_out.push(ScanWord { lemma: lem.clone(), forms: Vec::new(), count: 0, rank, status, sentence, hl_start, hl_end, capitalized: true });
                index.insert(lem.clone(), words_out.len() - 1);
                words_out.len() - 1
            }
        };
        let sw = &mut words_out[idx];
        sw.count += 1;
        sw.capitalized &= first_upper;
        if !sw.forms.contains(&lower) {
            sw.forms.push(lower);
        }
        tokens.push(ScanToken { start: w.start16, end: w.end16, word: idx });
    }
    let coverage = if total == 0 { 1.0 } else { 1.0 - new_tokens as f32 / total as f32 };
    ScanResult { words: words_out, tokens, total, unique: unique.len() as u32, coverage }
}

/// 一句话里收过的词：在句中的 UTF-16 区间、生词本里的写法和简释
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedIn {
    pub start: usize,
    pub end: usize,
    pub lemma: String,
    pub brief: Option<String>,
}

/// 句中收过的词和短语，按出现的先后；短语比单词优先（收了 turn over 就不再单标 turn），同一个词只算第一处
pub fn saved_in(text: &str, saved: &[(String, Option<String>)], lx: &Lexicon) -> Vec<SavedIn> {
    // 句中每个词：原样（小写）、缩约去掉后的、原形
    let toks: Vec<(usize, usize, [String; 3])> = words(text)
        .iter()
        .map(|w| {
            let lower = w.text.to_lowercase().replace('’', "'");
            let head = strip_contraction(&lower);
            let base = lemma(&head, lx);
            (w.start16, w.end16, [lower, head, base])
        })
        .collect();
    let mut wanted: Vec<(Vec<String>, &(String, Option<String>))> =
        saved.iter().map(|s| (s.0.to_lowercase().replace('’', "'").split(|c: char| !c.is_alphabetic() && c != '\'').filter(|p| !p.is_empty()).map(str::to_string).collect(), s)).filter(|(p, _): &(Vec<String>, _)| !p.is_empty()).collect();
    wanted.sort_by_key(|(p, _)| std::cmp::Reverse(p.len()));
    let mut taken = vec![false; toks.len()];
    let mut out = Vec::new();
    for (parts, (lemma, brief)) in wanted {
        let n = parts.len();
        let at = (0..(toks.len() + 1).saturating_sub(n)).find(|&i| (0..n).all(|k| !taken[i + k] && toks[i + k].2.contains(&parts[k])));
        let Some(i) = at else { continue };
        taken[i..i + n].fill(true);
        out.push(SavedIn { start: toks[i].0, end: toks[i + n - 1].1, lemma: lemma.clone(), brief: brief.clone().filter(|b| !b.trim().is_empty()) });
    }
    out.sort_by_key(|s| s.start);
    out
}

/// 词所在的那句话（在它所在的段落里断句）
fn sentence_of(text: &str, w: &Raw) -> (Option<String>, usize, usize) {
    let para_start = text[..w.byte].rfind('\n').map_or(0, |p| p + 1);
    let para_end = text[w.byte..].find('\n').map_or(text.len(), |p| w.byte + p);
    let para = &text[para_start..para_end];
    // 只数段落这一小段：每个生词都要算一次，从头数的话长文本会很慢
    let before16 = w.start16 - text[para_start..w.byte].encode_utf16().count();
    match sentence::extract(para, (w.start16 - before16, w.end16 - before16)) {
        Some(s) => (Some(s.sentence), s.hl_start, s.hl_end),
        None => (None, 0, 0),
    }
}

/// 用户导入的「认识的词」词表 → 原形（与扫描用同一套还原，标了才对得上），去重、保持顺序。
///
/// 最常见的是每行一个词（`abandon`、`abandon  v. 放弃`、`12. abandon`、`abandon,放弃`）：取每个字段（逗号、分号、Tab 分开）的第一个英文词；
/// 一行里只有英文词、空格隔开（`apple banana cherry`）时整行都算。词频表和 WordNet 都不认识的（v、adj、拼写错误）丢掉。
/// 词表里常见的词性、标注缩写（adj. vt. sb. sth.）：不是用户认识的词
const POS_ABBR: &[&str] = &["adj", "adv", "vt", "vi", "prep", "conj", "pron", "interj", "abbr", "aux", "art", "num", "sb", "sth", "pl", "esp", "etc"];

pub fn known_list(text: &str, lx: &Lexicon) -> Vec<String> {
    let mut seen: HashSet<String> = HashSet::new();
    let mut out = Vec::new();
    let word_char = |c: char| c.is_ascii_alphabetic() || c == '\'' || c == '-';
    let is_token = |t: &str| !t.is_empty() && t.chars().all(word_char);
    for line in text.lines() {
        let line = line.trim().trim_start_matches('\u{feff}');
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let candidates: Vec<&str> = if line.split_whitespace().all(is_token) {
            line.split_whitespace().collect()
        } else {
            line.split([',', ';', '\t', '，', '；'])
                .filter_map(|f| f.split(|c: char| !word_char(c)).find(|t| t.chars().any(|c| c.is_ascii_alphabetic())))
                .collect()
        };
        for c in candidates {
            let lower = c.trim_matches(|ch| ch == '\'' || ch == '-').to_ascii_lowercase();
            if (lower.len() < 2 && lower != "a" && lower != "i") || POS_ABBR.contains(&lower.as_str()) {
                continue;
            }
            let lem = lemma(&lower, lx);
            if (lx.rank)(&lem).is_none() && !(lx.is_word)(&lem) {
                continue;
            }
            if seen.insert(lem.clone()) {
                out.push(lem);
            }
        }
    }
    out
}

/// 画封面底纹的难词：常用这么多词以外的
const ART_LEVEL: u32 = 8000;
/// 最多取这么多个
const ART_WORDS: usize = 24;

/// 一本书里反复出现的难词（不看用户的词汇量，同一本书永远一样）：出现多的在前，一样多的越难越前
pub fn art_words(text: &str, lx: &Lexicon) -> Vec<String> {
    let none = HashSet::new();
    let mut words: Vec<ScanWord> = scan(text, ART_LEVEL, lx, &none, &none).words.into_iter().filter(|w| !w.capitalized && w.rank.is_some_and(|r| r > ART_LEVEL)).collect();
    words.sort_by(|a, b| b.count.cmp(&a.count).then(b.rank.cmp(&a.rank)).then(a.lemma.cmp(&b.lemma)));
    words.into_iter().take(ART_WORDS).map(|w| w.lemma).collect()
}

#[cfg(test)]
mod tests {
    #[test]
    fn known_list_reads_common_word_list_shapes() {
        let ranks = lexicon_ranks();
        let rank = |w: &str| ranks.get(w).copied();
        // 内置词频表里真有 adj、sth 这样的词：词性缩写要单独挡掉
        let is_word = |w: &str| ranks.contains_key(w) || w == "adj" || w == "sth";
        let irregular = |w: &str| (w == "went").then(|| "go".to_string());
        let lx = Lexicon { rank: &rank, is_word: &is_word, irregular: &irregular };
        let text = "\u{feff}# my words\ntackle  v. 处理\n12. problem\twait,等待\nwent\nthe government say\nv\nadj.\nsth\nzzzq\ntackled\n";
        assert_eq!(known_list(text, &lx), vec!["tackle", "problem", "wait", "go", "the", "government", "say"]);
    }

    use super::*;

    #[test]
    fn art_words_are_frequent_rare_words() {
        let ranks: HashMap<&str, u32> = [("harpoon", 9000), ("whale", 8500), ("ship", 900), ("sea", 700), ("doubloon", 20000), ("the", 1), ("a", 4), ("ahab", 30000)].into_iter().collect();
        let rank = |w: &str| ranks.get(w).copied();
        let is_word = |w: &str| ranks.contains_key(w);
        let irregular = |_: &str| None;
        let lx = Lexicon { rank: &rank, is_word: &is_word, irregular: &irregular };
        let text = "Ahab saw the whale. The harpoon hit a whale. Ahab threw a harpoon. The whale and the harpoon. A doubloon on the ship at sea. Ahab.";
        // 常用词（ship、sea）不要；每次都大写的多半是人名（Ahab）也不要；出现多的在前
        assert_eq!(art_words(text, &lx), vec!["harpoon", "whale", "doubloon"]);
    }

    #[test]
    fn saved_words_in_a_sentence() {
        let ranks = lexicon_ranks();
        let rank = |w: &str| ranks.get(w).copied();
        let is_word = |w: &str| ranks.contains_key(w) || ["turn", "over", "vulnerable", "wage"].contains(&w);
        let irregular = |w: &str| (w == "went").then(|| "go".to_string());
        let lx = Lexicon { rank: &rank, is_word: &is_word, irregular: &irregular };
        let saved = |l: &[(&str, &str)]| l.iter().map(|(w, b)| (w.to_string(), Some(b.to_string()))).collect::<Vec<_>>();
        let text = "“In my vulnerable years I’ve been turning over wages in my mind, turning, vulnerable.";
        let got = saved_in(text, &saved(&[("turn", "转"), ("vulnerable", "易受伤的"), ("turn over", "反复思考"), ("wage", " "), ("absent", "x")]), &lx);
        let u: Vec<u16> = text.encode_utf16().collect();
        let shown: Vec<(String, &str, Option<&str>)> = got.iter().map(|s| (String::from_utf16_lossy(&u[s.start..s.end]), s.lemma.as_str(), s.brief.as_deref())).collect();
        assert_eq!(
            shown,
            [("vulnerable".into(), "vulnerable", Some("易受伤的")), ("turning over".into(), "turn over", Some("反复思考")), ("wages".into(), "wage", None), ("turning".into(), "turn", Some("转"))]
        );
        assert!(saved_in("", &saved(&[("a", "x")]), &lx).is_empty());
    }

    fn lexicon_ranks() -> HashMap<&'static str, u32> {
        [("the", 1), ("be", 2), ("government", 300), ("do", 20), ("not", 15), ("want", 80), ("to", 3), ("it", 10), ("a", 4),
         ("problem", 400), ("in", 6), ("tackle", 4000), ("ubiquitous", 11000), ("say", 30), ("on", 9), ("go", 25), ("i", 5), ("wage", 2500), ("wag", 12000), ("wait", 300), ("waite", 30000)]
            .into_iter()
            .collect()
    }

    fn run(text: &str, level: u32, saved: &[&str], known: &[&str]) -> ScanResult {
        let ranks = lexicon_ranks();
        let wn: HashSet<&str> = ["obstinate", "tackle", "ubiquitous", "government", "problem", "go"].into_iter().collect();
        let rank = |w: &str| ranks.get(w).copied();
        let is_word = |w: &str| ranks.contains_key(w) || wn.contains(w);
        let irregular = |w: &str| (w == "went").then(|| "go".to_string());
        let lx = Lexicon { rank: &rank, is_word: &is_word, irregular: &irregular };
        let s: HashSet<String> = saved.iter().map(|x| x.to_string()).collect();
        let k: HashSet<String> = known.iter().map(|x| x.to_string()).collect();
        scan(text, level, &lx, &s, &k)
    }

    #[test]
    fn finds_words_beyond_level_with_sentence() {
        let text = "Biden said the government tackled it.\nObstinate problems are ubiquitous; NASA didn't tackle them.";
        let r = run(text, 3000, &["ubiquitous"], &[]);
        let got: Vec<(&str, Status, u32)> = r.words.iter().map(|w| (w.lemma.as_str(), w.status, w.count)).collect();
        assert_eq!(got, vec![("tackle", Status::New, 2), ("obstinate", Status::New, 1), ("ubiquitous", Status::Saved, 1)]);
        let tackle = &r.words[0];
        assert_eq!(tackle.forms, vec!["tackled", "tackle"]);
        assert_eq!(tackle.sentence.as_deref(), Some("Biden said the government tackled it."));
        assert_eq!((tackle.hl_start, tackle.hl_end), (26, 33));
        // 句首大写的 Obstinate 照常算；句中的 Biden、全大写的 NASA 跳过；didn't → do
        let t = &r.tokens[1];
        assert_eq!(&text.encode_utf16().collect::<Vec<_>>()[t.start..t.end], "Obstinate".encode_utf16().collect::<Vec<_>>().as_slice());
        assert!(r.words.iter().all(|w| w.lemma != "biden" && w.lemma != "nasa"));
    }

    #[test]
    fn known_words_and_coverage() {
        let r = run("I went to tackle it.", 3000, &[], &["tackle"]);
        assert_eq!(r.words[0].status, Status::Known);
        assert_eq!(r.total, 5);
        assert!((r.coverage - 1.0).abs() < 1e-6, "标了认识的不算生词");
        let r = run("I went to tackle it.", 3000, &[], &[]);
        assert!((r.coverage - 0.8).abs() < 1e-6);
    }

    #[test]
    fn picks_the_most_common_base() {
        let r = run("Wages fell while we kept waiting.", 100, &[], &[]);
        let lemmas: Vec<&str> = r.words.iter().map(|w| w.lemma.as_str()).collect();
        assert!(lemmas.contains(&"wage") && lemmas.contains(&"wait"), "{lemmas:?}");
    }

    #[test]
    fn hyphen_prefixes_are_not_words() {
        let r = run("Turn off non-essential alerts.", 100, &[], &[]);
        assert!(r.words.iter().all(|w| w.lemma != "non"));
    }

    #[test]
    fn contractions() {
        assert_eq!(strip_contraction("don't"), "do");
        assert_eq!(strip_contraction("can’t"), "can");
        assert_eq!(strip_contraction("won't"), "will");
        assert_eq!(strip_contraction("government's"), "government");
    }
}
