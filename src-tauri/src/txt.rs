//! .txt 导入：短的当文章（转成 Markdown），长的或分了章的拆成章节写成 EPUB，当书读。
//! 整本书放进一篇文章，阅读页要一次排几十万个词，会卡死。

use crate::epub_write::{BookSource, SourceChapter};

/// .txt 是纯文本，不是 Markdown：
/// 一行一段（段间没有空行）的，每行单独成段，不然整本书会并成一段；
/// 段间有空行、段内折行的，保持原样（折行照 Markdown 规矩接起来）。
/// 行首缩进去掉（不然成了代码块），会被当成标记的字符转义，单独一行的章号（Chapter 12、XII）当小标题。
pub fn txt_markdown(text: &str) -> String {
    let lines: Vec<&str> = text.lines().map(|l| l.trim_end()).collect();
    let filled: Vec<&str> = lines.iter().copied().filter(|l| !l.trim().is_empty()).collect();
    let long = filled.iter().filter(|l| l.chars().count() > 100).count();
    let blank = lines.len() - filled.len();
    // 没有空行，或者长行很多：一行就是一段
    let per_line = blank == 0 || long * 4 > filled.len();
    let mut out = String::new();
    let mut prev_blank = true;
    for raw in if per_line { filled } else { lines } {
        let line = raw.trim();
        if line.is_empty() {
            out.push('\n');
            prev_blank = true;
            continue;
        }
        if per_line && !out.is_empty() {
            out.push('\n');
        }
        if crate::digest::chapter_marker(line).is_some() {
            if !prev_blank && !per_line {
                out.push('\n');
            }
            out.push_str("## ");
            out.push_str(line);
            out.push('\n');
            if !per_line {
                out.push('\n');
                prev_blank = true;
            }
            continue;
        }
        out.push_str(&txt_line(line));
        out.push('\n');
        prev_blank = false;
    }
    // 章号后面本来就有空行时会多出一个
    while out.contains("\n\n\n") {
        out = out.replace("\n\n\n", "\n\n");
    }
    out
}

/// 一行纯文本转义成 Markdown：行首的 # > - + * 和「1.」，行内的 \ ` < [
fn txt_line(line: &str) -> String {
    let mut s = String::with_capacity(line.len() + 4);
    for c in line.chars() {
        if matches!(c, '\\' | '`' | '<' | '[') {
            s.push('\\');
        }
        s.push(c);
    }
    let first = s.chars().next().unwrap_or(' ');
    let digits = s.chars().take_while(|c| c.is_ascii_digit()).count();
    if matches!(first, '#' | '>') || (matches!(first, '-' | '+' | '*') && s[1..].starts_with(' ') && !s.chars().all(|c| "-*+_ ".contains(c))) {
        s.insert(0, '\\');
    } else if digits > 0 && digits < 10 && (s[digits..].starts_with(". ") || s[digits..].starts_with(") ")) {
        s.insert(digits, '\\');
    }
    s
}

/// 超过这么多词就拆成书
const BOOK_WORDS: i64 = 20_000;
/// 有两个以上章号时，超过这么多词就按章拆成书
const CHAPTERED_WORDS: i64 = 5_000;
/// 没有章号的长文，每这么多词切一部分
const PART_WORDS: i64 = 8_000;

/// 段落：一行一段的按行切，段间有空行的把段内折行接起来
fn paragraphs(text: &str) -> Vec<String> {
    let lines: Vec<&str> = text.lines().map(str::trim).collect();
    let filled = lines.iter().filter(|l| !l.is_empty()).count();
    let long = lines.iter().filter(|l| l.chars().count() > 100).count();
    let per_line = filled == lines.len() || long * 4 > filled;
    let mut out: Vec<String> = Vec::new();
    let mut open = false;
    for l in lines {
        if l.is_empty() {
            open = false;
        } else if open && !per_line {
            let last = out.last_mut().expect("open paragraph");
            last.push(' ');
            last.push_str(l);
        } else {
            out.push(l.to_string());
            open = true;
        }
    }
    out
}

fn chapter_html(title: &str, paras: &[String]) -> String {
    let esc = crate::epub_write::esc;
    let mut s = format!("<h2>{}</h2>", esc(title));
    for p in paras {
        s.push_str("<p>");
        s.push_str(&italics(&esc(p)));
        s.push_str("</p>");
    }
    s
}

/// 古腾堡 .txt 用 `_词_` 表示斜体：换成 <i>。词中间的下划线（snake_case）、`__x__`、单独的 `_` 不动
fn italics(s: &str) -> String {
    let c: Vec<char> = s.chars().collect();
    let edge = |k: Option<&char>| k.is_none_or(|ch| !ch.is_alphanumeric() && *ch != '_');
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < c.len() {
        if c[i] == '_' && edge(i.checked_sub(1).map(|k| &c[k])) && c.get(i + 1).is_some_and(|ch| !ch.is_whitespace() && *ch != '_') {
            if let Some(j) = c[i + 1..].iter().position(|ch| *ch == '_').map(|k| k + i + 1) {
                if !c[j - 1].is_whitespace() && edge(c.get(j + 1)) {
                    out.push_str("<i>");
                    out.extend(&c[i + 1..j]);
                    out.push_str("</i>");
                    i = j + 1;
                    continue;
                }
            }
        }
        out.push(c[i]);
        i += 1;
    }
    out
}

/// 长的或分了章的 .txt 拆成一本书；短的返回 None（当文章导入）。`stem` 是文件名，当书名
pub fn book(text: &str, stem: &str) -> Option<BookSource> {
    use crate::db::articles::count_words;
    use crate::digest::chapter_marker;
    let paras = paragraphs(text);
    let words: i64 = paras.iter().map(|p| count_words(p)).sum();
    let markers = paras.iter().filter(|p| chapter_marker(p).is_some()).count();
    if words <= BOOK_WORDS && !(markers >= 2 && words > CHAPTERED_WORDS) {
        return None;
    }
    let mut author = None;
    let mut chapters: Vec<(String, Vec<String>)> = Vec::new();
    if markers >= 2 {
        let first = paras.iter().position(|p| chapter_marker(p).is_some()).unwrap_or(0);
        let front = &paras[..first];
        author = front.iter().filter(|p| p.chars().count() < 60).find_map(|p| p.strip_prefix("by ").or_else(|| p.strip_prefix("By ")).map(|a| a.trim().to_string()));
        // 只有书名、作者这几行的扉页不要；长的前言单独成一章
        if !(front.len() <= 3 && front.iter().all(|p| p.chars().count() < 80)) {
            let title: String = front[0].chars().take(60).collect();
            chapters.push((title, front.to_vec()));
        }
        for p in &paras[first..] {
            if chapter_marker(p).is_some() {
                chapters.push((p.clone(), Vec::new()));
            } else if let Some(last) = chapters.last_mut() {
                last.1.push(p.clone());
            }
        }
    } else {
        let mut n = 0;
        for p in paras {
            if chapters.last().is_none_or(|c| c.1.iter().map(|p| count_words(p)).sum::<i64>() >= PART_WORDS) {
                n += 1;
                chapters.push((crate::i18n::t("第 {n} 部分", "Part {n}").replace("{n}", &n.to_string()), Vec::new()));
            }
            chapters.last_mut().expect("part").1.push(p);
        }
    }
    Some(BookSource {
        title: Some(stem.to_string()),
        author,
        chapters: chapters.iter().map(|(t, ps)| SourceChapter { title: t.clone(), body: chapter_html(t, ps) }).collect(),
        ..Default::default()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn txt_one_paragraph_per_line_becomes_separate_paragraphs() {
        let long = "word ".repeat(40);
        let txt = format!("TITLE\r\nChapter 1\r\n{long}one.\r\n{long}two.\r\nCHAPTER II\r\n{long}three.\r\n");
        let md = txt_markdown(&txt);
        assert_eq!(md, format!("TITLE\n\n## Chapter 1\n\n{long}one.\n\n{long}two.\n\n## CHAPTER II\n\n{long}three.\n"));
    }

    #[test]
    fn txt_hard_wrapped_keeps_its_paragraphs() {
        let txt = "Chapter 1\n\nIt was a dark\nand stormy night.\n\nThe end\nof it.\n";
        assert_eq!(txt_markdown(txt), "## Chapter 1\n\nIt was a dark\nand stormy night.\n\nThe end\nof it.\n");
    }

    #[test]
    fn txt_is_not_read_as_markup() {
        let txt = "    indented, not code\n# not a heading\n- not a list\n1. not a list\n> not a quote\na <b>tag</b> and `tick` and [link](x) and \\ slash\n";
        assert_eq!(
            txt_markdown(txt),
            "indented, not code\n\n\\# not a heading\n\n\\- not a list\n\n1\\. not a list\n\n\\> not a quote\n\na \\<b>tag\\</b> and \\`tick\\` and \\[link](x) and \\\\ slash\n"
        );
    }


    fn para(n: usize, tag: &str) -> String {
        format!("{} {tag}.", "word ".repeat(n).trim_end())
    }

    #[test]
    fn gutenberg_underscores_become_italics_in_books() {
        let html = chapter_html("I", &["she was _very_ tired, _quite_ so; snake_case and __init__ stay; a lone _ too".to_string()]);
        assert_eq!(html, "<h2>I</h2><p>she was <i>very</i> tired, <i>quite</i> so; snake_case and __init__ stay; a lone _ too</p>");
        let html = chapter_html("I", &["(_Down, down, down._) \"_Who_ are you?\"".to_string()]);
        assert_eq!(html, "<h2>I</h2><p>(<i>Down, down, down.</i>) &quot;<i>Who</i> are you?&quot;</p>");
    }

    #[test]
    fn short_txt_stays_an_article() {
        let txt = format!("Chapter 1\n{}\nChapter 2\n{}\n", para(100, "a"), para(100, "b"));
        assert!(book(&txt, "Short").is_none());
    }

    #[test]
    fn chapters_split_at_chapter_lines_and_title_page_is_dropped() {
        let ch = |t: &str| (0..30).map(|i| para(100, &format!("{t}{i}"))).collect::<Vec<_>>().join("\n");
        let txt = format!("GREAT EXPECTATIONS\nby Charles Dickens\nChapter 1\n{}\nCHAPTER II\n{}\n", ch("x"), ch("y"));
        let b = book(&txt, "Great Expectations").unwrap();
        assert_eq!(b.title.as_deref(), Some("Great Expectations"));
        assert_eq!(b.author.as_deref(), Some("Charles Dickens"));
        let titles: Vec<&str> = b.chapters.iter().map(|c| c.title.as_str()).collect();
        assert_eq!(titles, ["Chapter 1", "CHAPTER II"]);
        assert!(b.chapters[0].body.starts_with("<h2>Chapter 1</h2><p>word word"));
        assert_eq!(b.chapters[0].body.matches("<p>").count(), 30);
    }

    #[test]
    fn long_front_matter_is_kept_as_its_own_chapter() {
        let body = (0..60).map(|i| para(100, &format!("p{i}"))).collect::<Vec<_>>().join("\n");
        let txt = format!("A preface that runs on.\n{}\n{}\nChapter 1\n{body}\nChapter 2\n{body}\n", para(50, "f"), para(50, "g"));
        let b = book(&txt, "X").unwrap();
        assert_eq!(b.chapters.len(), 3);
        assert_eq!(b.chapters[0].title, "A preface that runs on.");
    }

    #[test]
    fn long_txt_without_chapters_is_cut_into_parts() {
        let txt = (0..300).map(|i| para(100, &format!("p{i}"))).collect::<Vec<_>>().join("\n");
        let b = book(&txt, "Plain").unwrap();
        assert_eq!(b.chapters.len(), 4);
        assert!(b.chapters.iter().all(|c| c.body.matches("<p>").count() >= 60));
        assert_eq!(b.chapters.iter().map(|c| c.body.matches("<p>").count()).sum::<usize>(), 300);
    }

    #[test]
    fn book_text_is_escaped() {
        let body = (0..250).map(|i| format!("{} <b>&{i}", para(100, "x"))).collect::<Vec<_>>().join("\n");
        let b = book(&body, "E").unwrap();
        assert!(b.chapters[0].body.contains("&lt;b&gt;&amp;0"));
    }
}
