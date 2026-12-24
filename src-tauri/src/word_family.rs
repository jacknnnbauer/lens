//! 词汇网络（离线）：一个词炸开成四组相关词——派生词、同根词、易混词、近义词。
//!
//! - 派生词：去掉词尾得到词干（rusty → rust），在本地词典的词头索引里按前缀找，
//!   剩下的部分能拆成常见后缀（-iness、-ily…）或本身是个词（rust|proof）；
//!   再用词典正文核对：候选词出现在本词 / 词干的词条里（牛津把 rustiness 列在 rusty 词条末尾）才算；
//!   只是候选词自己的词条提到本词的，还要求它是 WordNet 收的词、而且够长——
//!   这样 rustic、corneal（corn）这种拼写碰巧像的词就不会混进来；
//! - 同根词：再去掉前缀得到词根（con|vuls），给词根换上常见前缀（re-、a-、e-…）去索引里找；
//! - 易混词：常见易混词对照表，加上 COCA 词表里开头相同、只差一个字母的词（不要 rusty / dusty 这类押韵词）；
//! - 派生词另外并入内置 WordNet 记录的派生关系（rust ↔ rusty ↔ rustily），这部分不需要本地词典；
//! - 近义词：COCA 的近义词组（没有 COCA 时用 WordNet 的同义词集）。
//!
//! 全是启发式，不联网。

use std::collections::BTreeSet;

use serde::Serialize;

/// 后缀（长的在前），用来求词干、检查派生词
const SUFFIXES: &[&str] = &[
    "ationally", "izations", "ization", "isation", "ational", "fulness", "lessness", "iveness", "ousness", "ically", "ations",
    "ation", "itions", "ition", "ements", "ement", "iness", "ments", "ment", "ness", "ances", "ences", "ance", "ence", "ancy",
    "ency", "ables", "able", "ible", "ably", "ibly", "ical", "ally", "ious", "eous", "ously", "ous", "ively", "ive", "ities", "ity",
    "ants", "ant", "ents", "ent", "isms", "ism", "ists", "ist", "izes", "ized", "izing", "ize", "ises", "ised", "ising", "ise",
    "ifies", "ified", "ify", "ful", "less", "ions", "ion", "ures", "ure", "eries", "ery", "ary", "ory", "ily", "ier", "iest",
    "ied", "ies", "ers", "er", "ors", "or", "ees", "ee", "ings", "ing", "ed", "es", "al", "ly", "ic", "ics", "s", "e", "y",
];
/// 前缀（长的在前），用来求词根、拼同根词
const PREFIXES: &[&str] = &[
    "counter", "inter", "trans", "super", "under", "over", "anti", "auto", "mis", "non", "out", "pre", "pro", "re", "de", "dis",
    "con", "com", "col", "cor", "co", "ex", "e", "in", "im", "il", "ir", "un", "sub", "sup", "per", "ob", "op", "ad", "ab", "ac",
    "af", "ag", "al", "ap", "ar", "as", "at", "a", "en", "em", "di", "se",
];
/// 常见易混词（双向）
const CONFUSABLE_PAIRS: &[(&str, &str)] = &[
    ("affect", "effect"), ("accept", "except"), ("adapt", "adopt"), ("advice", "advise"), ("allude", "elude"),
    ("altogether", "all together"), ("allusion", "illusion"), ("amoral", "immoral"), ("averse", "adverse"), ("bare", "bear"),
    ("breath", "breathe"), ("capital", "capitol"), ("censor", "censure"), ("cite", "site"), ("climatic", "climactic"),
    ("complement", "compliment"), ("comprise", "compose"), ("conscience", "conscious"), ("continual", "continuous"),
    ("council", "counsel"), ("credible", "credulous"), ("defuse", "diffuse"), ("desert", "dessert"), ("device", "devise"),
    ("disinterested", "uninterested"), ("discreet", "discrete"), ("economic", "economical"), ("elicit", "illicit"),
    ("emigrate", "immigrate"), ("eminent", "imminent"), ("ensure", "insure"), ("envelop", "envelope"), ("farther", "further"),
    ("flaunt", "flout"), ("historic", "historical"), ("imply", "infer"), ("ingenious", "ingenuous"), ("lay", "lie"),
    ("lose", "loose"), ("moral", "morale"), ("personal", "personnel"), ("precede", "proceed"), ("prescribe", "proscribe"),
    ("principal", "principle"), ("raise", "rise"), ("respectfully", "respectively"), ("sensible", "sensitive"),
    ("stationary", "stationery"), ("than", "then"), ("tortuous", "torturous"), ("waive", "wave"), ("weather", "whether"),
    ("adverse", "averse"), ("alternate", "alternative"), ("assure", "ensure"), ("compulsive", "compulsory"),
    ("contemptible", "contemptuous"), ("deprecate", "depreciate"), ("expand", "expend"), ("illegible", "ineligible"),
    ("incredible", "incredulous"), ("industrial", "industrious"), ("judicial", "judicious"), ("loath", "loathe"),
    ("persecute", "prosecute"), ("perspective", "prospective"), ("quiet", "quite"), ("regretful", "regrettable"),
    ("respectable", "respectful"), ("sociable", "social"), ("subconscious", "unconscious"), ("successful", "successive"),
];

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FamilyGroup {
    /// derived | root | confusable | synonym
    pub kind: &'static str,
    pub words: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WordFamily {
    pub word: String,
    pub stem: String,
    /// 去掉前缀后的词根（找不到前缀时为 None）
    pub root: Option<String>,
    pub groups: Vec<FamilyGroup>,
    /// 词根的中文含义（只有 AI 版有）
    pub root_meaning: Option<String>,
    /// 本词的词性和中文释义（只有 AI 版有）
    pub gloss: Option<String>,
    /// 每个相关词的词性和中文释义；易混词另有一句怎么区分（只有 AI 版有）
    pub notes: Vec<WordNote>,
    /// 在线 AI 生成的（否则是本地规则算的）
    pub ai: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WordNote {
    pub word: String,
    pub gloss: String,
    pub note: String,
}

const MAX_PER_GROUP: usize = 10;

/// 去掉一个后缀（剩下至少 4 个字母）；ss 结尾的不当复数去 s（address、class）
fn strip_suffix(w: &str) -> Option<&str> {
    SUFFIXES.iter().find_map(|s| {
        let rest = w.strip_suffix(s)?;
        if rest.chars().count() < 4 || (*s == "s" && w.ends_with("ss")) || (*s == "es" && w.ends_with("ses")) {
            return None;
        }
        Some(rest)
    })
}

/// 词干：最多去两层后缀（nationalities → nationality → national）；
/// 第二层只去两个字母以上的真后缀，不再去单个 s / e / y（convulse → convuls，不能再变成 convul）
pub fn stem_of(word: &str) -> String {
    let Some(first) = strip_suffix(word) else { return word.to_string() };
    let removed = word.len() - first.len();
    match strip_suffix(first) {
        Some(second) if removed >= 2 && first.len() - second.len() >= 2 => second.to_string(),
        _ => first.to_string(),
    }
}

/// rest 能不能全部拆成后缀（ion、ive+ly、i+ness…）
fn all_suffixes(rest: &str) -> bool {
    if rest.is_empty() {
        return true;
    }
    // y → i：happy → happ|iness
    SUFFIXES.iter().any(|s| rest.starts_with(s) && all_suffixes(&rest[s.len()..]))
        || rest.strip_prefix('i').is_some_and(|r| !r.is_empty() && all_suffixes(r))
}

/// 全由构词力强、很少碰巧撞上的后缀组成（norm|al|ize、real|ism）；-er、-ant、-ice 这些不算（corn|er、port|er）
fn productive(rest: &str) -> bool {
    const STRONG: &[&str] = &["al", "ism", "ist", "ize", "ise", "ity", "ify", "less", "ness", "ful", "ment", "ly"];
    rest.is_empty() || STRONG.iter().any(|s| rest.strip_prefix(s).is_some_and(productive))
}

/// 去掉前缀后的词根（至少 4 个字母：cor|rod 这种三个字母的会把 rod、rodent 拉进来）
pub fn root_of(stem: &str) -> Option<(&'static str, String)> {
    PREFIXES.iter().find_map(|p| {
        let r = stem.strip_prefix(p)?;
        (r.chars().count() >= 4 && r.chars().any(|c| "aeiouy".contains(c))).then(|| (*p, r.to_string()))
    })
}

/// 规则变化还原：可能的原形（avidities → avidity，studding → stud，latest → late）
fn base_forms(w: &str) -> Vec<String> {
    let mut out = Vec::new();
    for (x, y) in [("ies", "y"), ("ied", "y"), ("ier", "y"), ("iest", "y"), ("es", ""), ("ed", ""), ("ing", ""), ("er", ""), ("est", "")] {
        let Some(b) = w.strip_suffix(x) else { continue };
        out.push(format!("{b}{y}"));
        if y.is_empty() && x != "es" {
            out.push(format!("{b}e"));
            // 双写的辅音：studding → stud
            let c: Vec<char> = b.chars().collect();
            if c.len() >= 4 && c[c.len() - 1] == c[c.len() - 2] {
                out.push(c[..c.len() - 1].iter().collect());
            }
        }
    }
    if let Some(b) = w.strip_suffix('s').filter(|b| !b.ends_with('s')) {
        out.push(b.to_string());
    }
    out.retain(|b| b.len() >= 3);
    out
}

/// 去掉组里其他词的词形变化：有 avulse 时去掉 avulsed / avulses / avulsing，有 convulsion 时去掉 convulsions
fn drop_inflections(list: &mut Vec<String>) {
    let all = list.clone();
    let has = |b: &str| all.iter().any(|x| x == b || x.strip_suffix('e') == Some(b));
    list.retain(|w| {
        !["ing", "ed", "es", "d", "s"].iter().any(|x| w.strip_suffix(x).is_some_and(|b| b.len() >= 3 && has(b)))
            && !["ies", "ied"].iter().any(|x| w.strip_suffix(x).is_some_and(|b| has(&format!("{b}y"))))
    });
}

/// 词条 HTML 里出现的英文词（小写）：去标签、去音节点和重音符（rusti·ness → rustiness）；
/// 带连字符的照原样收（rust-proof），核对时再去掉连字符比较。
/// 标了音节点的词另收一份「·词」：词典把派生词附在词条末尾时都这样印（rusti·ly），词源里的拉丁词（corrodere）不会
pub fn entry_words(html: &str) -> BTreeSet<String> {
    let mut text = String::with_capacity(html.len());
    let mut in_tag = false;
    for c in html.chars() {
        match c {
            '<' => in_tag = true,
            '>' if in_tag => {
                in_tag = false;
                text.push(' ');
            }
            _ if in_tag => {}
            _ => text.push(c),
        }
    }
    let text = crate::senses::decode_entities(&text);
    let mut out = BTreeSet::new();
    let mut cur = String::new();
    let mut dotted = false;
    let mut flush = |cur: &mut String, dotted: &mut bool| {
        let w = cur.trim_matches('-').to_string();
        if w.len() >= 2 {
            if *dotted {
                out.insert(format!("·{w}"));
            }
            out.insert(w);
        }
        cur.clear();
        *dotted = false;
    };
    for c in text.chars() {
        match c {
            'a'..='z' | '-' => cur.push(c),
            'A'..='Z' => cur.push(c.to_ascii_lowercase()),
            // 音节点、重音符、软连字符：词还没完
            '·' | '‧' | '•' | 'ˈ' | 'ˌ' | '\u{00AD}' => dotted = !cur.is_empty(),
            _ => flush(&mut cur, &mut dotted),
        }
    }
    flush(&mut cur, &mut dotted);
    out
}

fn edit_distance(a: &str, b: &str) -> usize {
    let a: Vec<char> = a.chars().collect();
    let b: Vec<char> = b.chars().collect();
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    for i in 1..=a.len() {
        let mut cur = vec![i; b.len() + 1];
        for j in 1..=b.len() {
            let cost = usize::from(a[i - 1] != b[j - 1]);
            cur[j] = (prev[j] + 1).min(cur[j - 1] + 1).min(prev[j - 1] + cost);
        }
        prev = cur;
    }
    prev[b.len()]
}

/// prefix_search(前缀, 上限)：本地词典词头里以它开头的词（小写）；
/// mentions(词)：本地词典里这个词的词条正文出现的词（查不到为空）；lemmas：COCA 原形表；synonyms：COCA 近义词
pub fn build(
    word: &str,
    prefix_search: &dyn Fn(&str, usize) -> Vec<String>,
    mentions: &dyn Fn(&str) -> BTreeSet<String>,
    lemmas: &[String],
    synonyms: &[String],
    wn_derived: &[String],
    is_lemma: &dyn Fn(&str) -> bool,
) -> WordFamily {
    let word = word.trim().to_lowercase();
    let clean = |w: &str| w.chars().all(|c| c.is_ascii_lowercase() || c == '-') && w.len() <= 20;
    // 词头里有没有这个词（rust|proof 的 proof）
    let is_word = |w: &str| w.len() >= 3 && prefix_search(w, 1).first().is_some_and(|x| x == w);
    let own = mentions(&word);
    let derived_of = |stem: &str| -> Vec<String> {
        let mut ctx = own.clone();
        // 词干碰巧是另一个词（party / part、ready / read、study / stud）：那个词的词条不能拿来核对
        let linked = stem != word && (!is_lemma(stem) || wn_derived.iter().any(|w| w == stem));
        if linked {
            ctx.extend(mentions(stem));
        }
        let mut found: Vec<String> = prefix_search(stem, 200)
            .into_iter()
            .filter(|c| c != &word && clean(c))
            .filter(|c| c.strip_prefix(stem).is_some_and(|rest| all_suffixes(rest) || is_word(rest)))
            // 光秃秃的词干本身（corrod）只有是真词时才算（rust）
            .filter(|c| c.as_str() != stem || is_lemma(c))
            .collect();
        // 词条里列出的派生词（rusty 词条末尾的 rustiness），词头索引里不一定有
        // 只收真词：词典词头、WordNet 里的词，或词条里标了音节点的（rusti·ly）
        for w in ctx.iter().filter(|w| w.starts_with(stem) && *w != &word && !w.contains('-') && clean(w)) {
            let real = (is_word(w) || is_lemma(w) || ctx.contains(&format!("·{w}"))) && (w.as_str() != stem || is_lemma(w));
            if real && !found.contains(w) && w.strip_prefix(stem).is_some_and(|rest| all_suffixes(rest) || is_word(rest)) {
                found.push(w.clone());
            }
        }
        if ctx.is_empty() {
            // 本地词典里查不到这个词的正文：只能靠拼写
            return found;
        }
        // 用词典正文核对：出现在本词 / 词干的词条里（rustproof 也认 rust-proof），或者自己的词条提到本词 / 词干
        let joined: BTreeSet<String> = ctx.iter().map(|w| w.replace('-', "")).collect();
        found.retain(|c| {
            if joined.contains(&c.replace('-', "")) || wn_derived.contains(c) {
                return true;
            }
            // 只剩「候选词自己的词条提到本词」：短词很容易碰巧（corneal 的词条里有 corn、penal 里有 pen），要求严一些
            let rest = c.strip_prefix(stem).unwrap_or_default();
            if !is_lemma(c) {
                return false;
            }
            let m = mentions(c);
            // 提到的是哪个词，它有多长
            let hit = if m.contains(&word) { word.len() } else if linked && is_lemma(stem) && m.contains(stem) { stem.len() } else { 0 };
            if all_suffixes(rest) || rest == "ate" {
                hit >= 5 || (hit == 4 && productive(rest))
            } else {
                // 合成词：后一半太短（corn|ice、star|key）时，词条里也得有后一半（hand|bag）
                hit >= 4 && (rest.len() >= 4 || m.contains(rest))
            }
        });
        found
    };
    // 词干切得太狠时（deceive → dece）找不到派生词：退回只去掉末尾 e 的词干（deceiv → deceiver）
    let mut stem = stem_of(&word);
    let mut derived = derived_of(&stem);
    if derived.is_empty() {
        let soft = word.strip_suffix('e').unwrap_or(&word).to_string();
        if soft != stem {
            derived = derived_of(&soft);
            stem = soft;
        }
    }
    for w in wn_derived {
        if w != &word && !w.contains(' ') && clean(w) && !derived.contains(w) {
            derived.push(w.clone());
        }
    }
    derived.sort_by_key(|w| (w.len(), w.clone()));
    derived.dedup();
    // 词形变化不算新词：convulse 的 convulses / convulsed / convulsing；convulsion 的复数 convulsions
    let mut inflections: Vec<String> = ["s", "es", "d", "ed", "ing"]
        .iter()
        .flat_map(|x| [format!("{word}{x}"), format!("{stem}{x}")])
        .collect();
    // 本词的比较级、最高级：rusty → rustier / rustiest，late → later / latest
    match word.strip_suffix('y') {
        Some(b) => inflections.extend([format!("{b}ier"), format!("{b}iest")]),
        None => inflections.extend(["er", "est", "r", "st"].iter().map(|x| format!("{word}{x}"))),
    }
    derived.retain(|w| !inflections.contains(w));
    // 别的词的复数、过去式、比较级（avidities、corners、beautifuler）；WordNet 单独收了的（meeting）留着
    derived.retain(|w| is_lemma(w) || !base_forms(w).iter().any(|b| is_lemma(b)));
    drop_inflections(&mut derived);
    derived.truncate(MAX_PER_GROUP);

    // 同根词：换前缀
    let root = root_of(&stem);
    let mut same_root: Vec<String> = Vec::new();
    if let Some((own, r)) = &root {
        for p in PREFIXES.iter().chain(std::iter::once(&"")) {
            if p == own {
                continue;
            }
            for c in prefix_search(&format!("{p}{r}"), 8) {
                let rest = &c[p.len() + r.len()..];
                if clean(&c) && c != word && !c.starts_with(&stem) && all_suffixes(rest) && !same_root.contains(&c) {
                    same_root.push(c);
                }
            }
            if same_root.len() >= MAX_PER_GROUP * 2 {
                break;
            }
        }
        same_root.sort_by_key(|w| (w.len(), w.clone()));
        drop_inflections(&mut same_root);
        same_root.truncate(MAX_PER_GROUP);
    }

    // 易混词：对照表 + COCA 里拼写只差一点的
    let mut confusable: Vec<String> = CONFUSABLE_PAIRS
        .iter()
        .filter_map(|(a, b)| if *a == word { Some(b.to_string()) } else if *b == word { Some(a.to_string()) } else { None })
        .collect();
    if word.len() >= 4 {
        let mut near: Vec<(usize, &String)> = lemmas
            .iter()
            .filter(|l| l.as_str() != word && l.len().abs_diff(word.len()) <= 1 && clean(l))
            .filter_map(|l| {
                let d = edit_distance(l, &word);
                // 开头两个字母相同的一个字母之差（adapt / adopt）；或长词里、长度相同的两个字母之差（principal / principle）。
                // 只换开头字母的押韵词（rusty / dusty / musty）不算易混
                let same_start = l.get(..2) == word.get(..2);
                (same_start && (d == 1 || (d == 2 && word.len() >= 7 && l.len() == word.len()))).then_some((d, l))
            })
            .filter(|(_, l)| !derived.contains(l) && !l.starts_with(&stem))
            .collect();
        near.sort();
        for (_, l) in near.into_iter().take(6) {
            if !confusable.contains(l) {
                confusable.push(l.clone());
            }
        }
    }
    confusable.truncate(MAX_PER_GROUP);

    let mut syn: Vec<String> = Vec::new();
    for s in synonyms {
        let s = s.trim().to_lowercase();
        // 已经在派生词里的（rust）不再算近义词
        if !s.is_empty() && s != word && !syn.contains(&s) && !derived.contains(&s) {
            syn.push(s);
        }
    }
    syn.truncate(MAX_PER_GROUP);

    let groups = [("derived", derived), ("root", same_root), ("confusable", confusable), ("synonym", syn)]
        .into_iter()
        .filter(|(_, w)| !w.is_empty())
        .map(|(kind, words)| FamilyGroup { kind, words })
        .collect();
    WordFamily { word, stem, root: root.map(|(_, r)| r), groups, root_meaning: None, gloss: None, notes: Vec::new(), ai: false }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn index() -> Vec<String> {
        [
            "convulse", "convulsed", "convulsion", "convulsions", "convulsive", "convulsively", "convulsant", "convulsing",
            "revulsion", "revulsive", "avulsion", "evulsion", "address", "addressee", "addressable", "redress", "dress",
            "affect", "effect", "affection", "affected", "convent",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect()
    }

    fn search(prefix: &str, limit: usize) -> Vec<String> {
        index().into_iter().filter(|w| w.starts_with(prefix)).take(limit).collect()
    }

    fn no_entries(_: &str) -> BTreeSet<String> {
        BTreeSet::new()
    }

    fn no_lemma(_: &str) -> bool {
        false
    }

    #[test]
    fn etymology_words_are_not_derived() {
        let idx: Vec<String> = ["corrode", "corrosion", "corrosive"].iter().map(|s| s.to_string()).collect();
        let search = |p: &str, limit: usize| idx.iter().filter(|w| w.starts_with(p)).take(limit).cloned().collect::<Vec<_>>();
        let entries = |w: &str| -> BTreeSet<String> {
            entry_words(match w {
                "corrode" => "<b>cor·rode</b> [Latin <i>corrodere</i>] <b>cor·rod·i·ble</b> adj. see corrosion corrosive",
                _ => "",
            })
        };
        let f = build("corrode", &search, &entries, &[], &[], &[], &no_lemma);
        let d = f.groups.iter().find(|g| g.kind == "derived").map(|g| g.words.clone()).unwrap_or_default();
        assert!(d.contains(&"corrosion".to_string()) || d.contains(&"corrodible".to_string()), "{d:?}");
        assert!(d.contains(&"corrodible".to_string()), "标了音节点的派生词要收：{d:?}");
        assert!(!d.iter().any(|w| w == "corrodere" || w == "corrod"), "词源里的拉丁词不收：{d:?}");
    }

    #[test]
    fn entry_text_checks_derived_words() {
        let idx: Vec<String> = ["rust", "rusted", "rustic", "rustical", "rustier", "rustiest", "rustily", "rustproof", "rusty", "proof"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        let search = |p: &str, limit: usize| idx.iter().filter(|w| w.starts_with(p)).take(limit).cloned().collect::<Vec<_>>();
        let entries = |w: &str| -> BTreeSet<String> {
            let html = match w {
                "rusty" => "<b>rusty</b> covered with <b>rust</b> <span>rusti·ly</span> ▶ <b>rusti·ness</b> noun",
                "rust" => "<b>rust</b> a reddish-brown substance; <i>rust-proof</i> paint",
                "rustic" => "typical of the country or of country people",
                _ => "",
            };
            entry_words(html)
        };
        // rust 本身是词干，要 WordNet 认它是词才收
        let is_lemma = |w: &str| w == "rust";
        let f = build("rusty", &search, &entries, &["dusty".into(), "musty".into(), "rustle".into()], &[], &["rust".into()], &is_lemma);
        let g = |k: &str| f.groups.iter().find(|g| g.kind == k).map(|g| g.words.clone()).unwrap_or_default();
        let d = g("derived");
        for w in ["rust", "rustily", "rustiness", "rustproof"] {
            assert!(d.contains(&w.to_string()), "{w} 应在派生词里：{d:?}");
        }
        for w in ["rustic", "rustical", "rustier", "rustiest"] {
            assert!(!d.contains(&w.to_string()), "{w} 不该在派生词里：{d:?}");
        }
        assert!(g("confusable").is_empty(), "押韵词不算易混：{:?}", g("confusable"));
    }

    #[test]
    fn entry_words_strip_markup() {
        let w = entry_words("<b>rusti·ness</b>&nbsp;/ˈrʌstinəs/ <i>rust-proof</i> Rust");
        assert!(w.contains("rustiness") && w.contains("rust-proof") && w.contains("rust"));
        assert!(!w.contains("rustproof"), "不自己拼出没有连字符的写法（rust-brown 不能变成 rustbrown）");
    }

    #[test]
    fn stems_and_roots() {
        assert_eq!(stem_of("convulse"), "convuls");
        assert_eq!(stem_of("convulsively"), "convuls");
        assert_eq!(stem_of("address"), "address");
        assert_eq!(root_of("convuls"), Some(("con", "vuls".to_string())));
        assert!(all_suffixes("ively") && all_suffixes("ion") && all_suffixes("iness"));
        assert!(!all_suffixes("xyz"));
    }

    #[test]
    fn convulse_family() {
        let lemmas: Vec<String> = ["effect", "affect", "affix", "defect", "convert"].iter().map(|s| s.to_string()).collect();
        let f = build("convulse", &search, &no_entries, &lemmas, &["shake".into(), "agitate".into()], &[], &no_lemma);
        let g = |k: &str| f.groups.iter().find(|g| g.kind == k).map(|g| g.words.clone()).unwrap_or_default();
        let d = g("derived");
        assert!(d.contains(&"convulsion".to_string()) && d.contains(&"convulsive".to_string()) && d.contains(&"convulsively".to_string()), "{d:?}");
        assert!(!d.contains(&"convent".to_string()));
        for w in ["convulsed", "convulsing", "convulsions"] {
            assert!(!d.contains(&w.to_string()), "词形变化不算：{w}");
        }
        let r = g("root");
        assert!(r.contains(&"revulsion".to_string()) && r.contains(&"avulsion".to_string()), "{r:?}");
        assert_eq!(g("synonym"), vec!["shake", "agitate"]);
    }

    #[test]
    fn inflections_are_dropped() {
        let mut v: Vec<String> = ["avulse", "avulsed", "avulses", "avulsing", "avulsion", "avulsions", "revulsion"].iter().map(|s| s.to_string()).collect();
        drop_inflections(&mut v);
        assert_eq!(v, vec!["avulse", "avulsion", "revulsion"]);
    }

    #[test]
    fn lookalikes_and_plain_inflections_are_left_out() {
        let family = |word: &str, idx: &[&str], lemma: &[&str], wn: &[&str], entries: &[(&str, &str)]| {
            let search = |p: &str, limit: usize| idx.iter().filter(|w| w.starts_with(p)).take(limit).map(|s| s.to_string()).collect::<Vec<_>>();
            let mentions = |w: &str| entries.iter().find(|(k, _)| *k == w).map(|(_, t)| entry_words(t)).unwrap_or_default();
            let wn: Vec<String> = wn.iter().map(|s| s.to_string()).collect();
            let f = build(word, &search, &mentions, &[], &[], &wn, &|w: &str| lemma.contains(&w));
            f.groups.into_iter().find(|g| g.kind == "derived").map(|g| g.words).unwrap_or_default()
        };
        // avidins 拆成 avid + ins 不算合成词；avidities 只是 avidity 的复数
        let d = family(
            "avid",
            &["avid", "avidin", "avidins", "avidities", "avidity", "avidly", "avidness", "ins"],
            &["avid", "avidin", "avidity", "avidly", "avidness"],
            &["avidity", "avidness", "avidly"],
            &[("avid", "eager"), ("avidins", "from its avidity: avid"), ("avidities", "avid"), ("avidin", "avid")],
        );
        assert_eq!(d, ["avidly", "avidity", "avidness"]);
        // 短词：词条里碰巧有本词的后缀词不收，真的合成词要收
        let d = family(
            "corn",
            &["ball", "bread", "corn", "corneal", "corner", "corners", "cornbread", "cornice", "ice"],
            &["corn", "corneal", "corner", "cornbread", "cornice", "corny"],
            &["corny"],
            &[("corn", "a cereal"), ("corneal", "corn"), ("corner", "corn"), ("corners", "corn"), ("cornice", "corn"), ("cornbread", "bread made of corn")],
        );
        assert_eq!(d, ["corny", "cornbread"]);
        // 四个字母的词：常见的构词后缀照收，后一半只有三个字母的合成词要词条里也有后一半
        let d = family(
            "real",
            &["bag", "key", "real", "realbag", "realism", "realize", "realkey", "realter"],
            &["real", "realbag", "realism", "realize", "realkey", "realter"],
            &[],
            &[("real", "true"), ("realbag", "a real bag"), ("realism", "real"), ("realize", "real"), ("realkey", "real"), ("realter", "real")],
        );
        assert_eq!(d, ["realbag", "realism", "realize"]);
        // 去掉 y 碰巧是另一个词：part 的家族不算 party 的
        let d = family(
            "party",
            &["part", "partial", "partly", "party", "partygoer", "goer"],
            &["part", "partial", "partly", "party", "partygoer"],
            &[],
            &[("party", "a social event; take part"), ("part", "partly partial"), ("partygoer", "goes to a party")],
        );
        assert!(!d.iter().any(|w| w == "partial" || w == "partly"), "{d:?}");
    }

    #[test]
    fn base_forms_cover_spelling_changes() {
        for (w, b) in [("avidities", "avidity"), ("studding", "stud"), ("latest", "late"), ("carried", "carry"), ("happier", "happy"), ("boxes", "box"), ("managed", "manage")] {
            assert!(base_forms(w).iter().any(|x| x == b), "{w} → {b}");
        }
        assert!(base_forms("glass").is_empty() && base_forms("avidly").is_empty());
    }

    #[test]
    fn confusables_from_table_and_spelling() {
        let lemmas: Vec<String> = ["effect", "affect", "affix", "defect"].iter().map(|s| s.to_string()).collect();
        let f = build("affect", &search, &no_entries, &lemmas, &[], &[], &no_lemma);
        let c = f.groups.iter().find(|g| g.kind == "confusable").map(|g| g.words.clone()).unwrap_or_default();
        assert_eq!(c.first().map(String::as_str), Some("effect"));
    }
}
