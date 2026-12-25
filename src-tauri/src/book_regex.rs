//! 书内搜索的正则写法：输入以 `/` 开头。逐段匹配（`^`、`$` 是段首、段尾，`.*` 不会跨段），不分大小写，弯引号当直引号。
//! 正文里标色也用这里的 `ranges`，前端不另写一套，两边不会对不上。
//! regex 库的用时和正文长度成正比，什么写法都不会卡死；代价是没有前后查看和反向引用。

use regex::{Regex, RegexBuilder};
use serde::Serialize;

use crate::i18n::t;

/// 段落之间的分隔（joined_text_of_html、文章正文都用它）；别的空白都算一个空格
pub const PARA: char = '\u{2029}';
/// 编译后最多占这么多内存：再大的写法（几层 {1000}）不收
const SIZE_LIMIT: usize = 4 << 20;

/// 输入是不是正则：`/写法/` 或 `/写法`，结尾的 `/` 可写可不写。只有一个 `/` 时是空的
pub fn pattern(query: &str) -> Option<&str> {
    let p = query.trim().strip_prefix('/')?;
    Some(match p.strip_suffix('/') {
        Some(s) if !s.ends_with('\\') => s,
        _ => p,
    })
}

fn straight(c: char) -> char {
    match c {
        '’' | '‘' | '＇' => '\'',
        '“' | '”' => '"',
        c => c,
    }
}

/// 编译；写错时返回一句给人看的话
pub fn compile(pattern: &str) -> std::result::Result<Regex, String> {
    let p: String = pattern.chars().map(straight).collect();
    RegexBuilder::new(&p).case_insensitive(true).size_limit(SIZE_LIMIT).build().map_err(|e| explain(&e))
}

fn explain(e: &regex::Error) -> String {
    let regex::Error::Syntax(full) = e else {
        return t("这个写法太复杂了", "This pattern is too complex").into();
    };
    // 错误信息有好几行，最后一行是「error: …」
    let why = full.lines().rev().find_map(|l| l.trim().strip_prefix("error: ")).unwrap_or(full.trim()).trim();
    let known: &[(&str, &str, &str)] = &[
        ("unclosed group", "少一个 )", "missing )"),
        ("unopened group", "多一个 )", "extra )"),
        ("unclosed character class", "少一个 ]", "missing ]"),
        ("unclosed counted repetition", "少一个 }", "missing }"),
        ("repetition operator missing expression", "* + ? 前面要有内容", "nothing before * + ?"),
        ("incomplete escape sequence", "\\ 后面还没写完", "unfinished \\"),
        ("look-around", "不支持前后查看 (?=…) (?<=…)", "look-around (?=…) (?<=…) isn't supported"),
        ("backreferences", "不支持反向引用 \\1", "backreferences such as \\1 aren't supported"),
    ];
    let why = known.iter().find(|(k, _, _)| why.contains(k)).map(|(_, zh, en)| t(zh, en)).unwrap_or(why);
    crate::tf!("正则还不对：{}", "Not a valid pattern yet: {}", why)
}

/// 正文整理成一段一行：弯引号变直引号，空白并成一个空格，段首段尾不留空格。大小写不动
pub fn lines(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let (mut space, mut para) = (false, false);
    for c in text.chars() {
        if c == PARA {
            para = true;
        } else if c.is_whitespace() {
            space = true;
        } else {
            if !out.is_empty() {
                if para {
                    out.push('\n');
                } else if space {
                    out.push(' ');
                }
            }
            (space, para) = (false, false);
            out.push(straight(c));
        }
    }
    out
}

/// 每一处命中在 `lines` 整理过的正文里的起止（字节）；空的匹配（`a*`）不算
pub fn find<'a>(re: &'a Regex, lines: &'a str) -> impl Iterator<Item = (usize, usize)> + 'a {
    let mut from = 0;
    lines.split('\n').flat_map(move |p| {
        let at = from;
        from += p.len() + 1;
        re.find_iter(p).filter(|m| !m.is_empty()).map(move |m| (at + m.start(), at + m.end()))
    })
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Span(pub usize, pub usize, pub usize);

/// 给前端标色：各段里的命中（第几段, 起, 止），位置按 UTF-16 算，和 JS 的字符串一样
pub fn ranges(pattern: &str, paras: &[String]) -> Vec<Span> {
    let Ok(re) = compile(pattern) else { return Vec::new() };
    let mut out = Vec::new();
    for (i, p) in paras.iter().enumerate() {
        let (mut byte, mut unit) = (0, 0);
        let mut to = |b: usize| {
            unit += p[byte..b].encode_utf16().count();
            byte = b;
            unit
        };
        for m in re.find_iter(p).filter(|m| !m.is_empty()) {
            let a = to(m.start());
            out.push(Span(i, a, to(m.end())));
        }
    }
    out
}

/// 普通文章（Markdown）的正文，段落、标题、列表项之间用 PARA 隔开
pub fn article_text(md: &str) -> String {
    let mut blocks: Vec<String> = vec![String::new()];
    let mut in_code = false;
    for line in md.lines() {
        let l = line.trim();
        let fence = l.starts_with("```") || l.starts_with("~~~");
        let numbered = l.split_once(['.', ')']).is_some_and(|(n, rest)| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()) && rest.starts_with(' '));
        let starts = l.is_empty() || l.starts_with(['#', '>', '|']) || ["- ", "* ", "+ "].iter().any(|m| l.starts_with(m)) || numbered;
        if !in_code && (fence || starts) {
            blocks.push(String::new());
        }
        if let Some(b) = blocks.last_mut() {
            b.push_str(line);
            b.push('\n');
        }
        if fence {
            in_code = !in_code;
        }
        if !in_code && (fence || l.starts_with('#')) {
            blocks.push(String::new());
        }
    }
    blocks.iter().map(|b| crate::db::articles::plain(b)).filter(|b| !b.trim().is_empty()).collect::<Vec<_>>().join(&PARA.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn all(p: &str, text: &str) -> Vec<String> {
        let (re, l) = (compile(p).unwrap(), lines(text));
        find(&re, &l).map(|(a, z)| l[a..z].to_string()).collect()
    }

    #[test]
    fn only_a_leading_slash_makes_a_pattern() {
        assert_eq!(pattern(r"/\bas \w+ as\b/"), Some(r"\bas \w+ as\b"));
        assert_eq!(pattern(r" /a|b"), Some("a|b"));
        assert_eq!(pattern(r"/a\/"), Some(r"a\/"));
        assert_eq!((pattern("/"), pattern("//")), (Some(""), Some("")));
        assert_eq!((pattern("and/or"), pattern("\"/x\"")), (None, None));
    }

    #[test]
    fn matches_stay_inside_a_paragraph() {
        let text = "\u{2029} Not only this\n  but that. \u{2029}\u{2029}Not only here\u{2029}but there";
        assert_eq!(all(r"\bnot only\b.*\bbut\b", text), ["Not only this but"]);
        assert_eq!(all(r"^\w+", text), ["Not", "Not", "but"]);
        assert_eq!(all(r"\w+\.?$", text), ["that.", "here", "there"]);
        assert_eq!(all(r"[\s\S]+", "a\u{2029}b"), ["a", "b"]);
    }

    #[test]
    fn case_and_quotes_follow_the_plain_search() {
        assert_eq!(all("rabbit", "Rabbit rabbit"), ["Rabbit", "rabbit"]);
        assert_eq!(all("(?-i)Rabbit", "Rabbit rabbit"), ["Rabbit"]);
        assert_eq!(all("it’s", "It’s, it's"), ["It's", "it's"]);
        assert_eq!(all("第.章", "第一章 第二章"), ["第一章", "第二章"]);
    }

    #[test]
    fn empty_matches_are_not_hits() {
        assert_eq!(all("x*", "axxb"), ["xx"]);
        assert!(all("^|$", "abc").is_empty());
    }

    #[test]
    fn mistakes_are_explained_in_one_line() {
        for p in ["(a", "a)", "[a", "a{2", "*", r"a\", r"(?=a)", r"(?<=a)b", r"(a)\1", r"\p{Nope}", r"(\w{1000}){1000}"] {
            let e = compile(p).unwrap_err();
            assert!(!e.contains('\n') && e.chars().count() < 80, "{p}: {e}");
        }
        assert!(compile("(a").unwrap_err().contains("少一个 )"));
        assert!(compile(r"(a)\1").unwrap_err().contains("反向引用"));
        assert!(compile(r"(?=a)").unwrap_err().contains("前后查看"));
    }

    #[test]
    fn nasty_patterns_finish_quickly() {
        let text = format!("{}!", "a".repeat(20_000));
        let t = std::time::Instant::now();
        assert!(all("(a+)+$", &text).is_empty());
        assert!(t.elapsed().as_secs() < 5, "{:?}", t.elapsed());
    }

    #[test]
    fn ranges_count_like_javascript() {
        let paras = vec!["none".to_string(), "😀 sea，海 Sea".to_string()];
        assert_eq!(ranges("sea", &paras), [Span(1, 3, 6), Span(1, 9, 12)]);
        assert!(ranges("(", &paras).is_empty());
    }

    #[test]
    fn article_blocks_are_paragraphs() {
        let md = "# Title\nFirst line\nstill first\n\nSecond\n- one\n- two\n1. three\n```\ncode\n\ncode\n```\nLast [link](u)";
        assert_eq!(lines(&article_text(md)), "Title\nFirst line still first\nSecond\none\ntwo\n1. three\nLast link");
    }
}
