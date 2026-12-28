//! `My Clippings.txt`：每条四行（书名、标注/笔记/书签 + 位置 + 时间、空行、正文），用一行等号隔开。
//! 只往后追加：改长一条标注会留下旧的那条，笔记单独成条。这里合并成「一处标注 + 它的笔记」。

use std::sync::LazyLock;

use regex::Regex;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Highlight,
    Note,
    Bookmark,
}

#[derive(Debug, Clone, PartialEq)]
struct Clip {
    title: String,
    author: Option<String>,
    kind: Kind,
    /// 位置（没有位置的书用页码）；两条标注重不重叠、笔记挂在哪条上都看它
    loc: Option<(i64, i64)>,
    at: Option<i64>,
    text: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Mark {
    pub title: String,
    pub author: Option<String>,
    pub quote: String,
    pub note: Option<String>,
    pub loc: Option<(i64, i64)>,
    /// 设备上显示的时间，当作 UTC 算的毫秒数；换成真正的时间由调用的人减去时差
    pub at: Option<i64>,
}

static SEP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)^={10,}[ \t]*\r?$").unwrap());
static RANGE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(\d+)(?:\s*[-–—]\s*(\d+))?").unwrap());
static ZH_DATE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日\D*?(上午|下午|凌晨|中午|晚上)?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?").unwrap());
static EN_DATE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)(?:([a-z]{3,9})\s+(\d{1,2})|(\d{1,2})\s+([a-z]{3,9})),?\s+(\d{4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?").unwrap());

pub fn parse(text: &str) -> Vec<Mark> {
    merge(SEP.split(text).filter_map(clip).collect())
}

fn clean(s: &str) -> String {
    s.replace(['\u{feff}', '\u{200b}'], "").replace('\u{a0}', " ").trim().to_string()
}

fn clip(block: &str) -> Option<Clip> {
    let mut lines = block.lines().map(clean).skip_while(|l| l.is_empty());
    let head = lines.next()?;
    let meta = lines.next().filter(|l| l.starts_with('-'))?;
    let text = lines.collect::<Vec<_>>().join("\n").trim().to_string();
    let (title, author) = split_title(&head);
    // 最后一段是时间，数字别当成位置；有页码又有位置时位置在后面
    let parts: Vec<&str> = meta.split('|').collect();
    let place = if parts.len() > 1 { parts[..parts.len() - 1].join("|") } else { meta.clone() };
    let loc = RANGE.captures_iter(&place).last().map(|c| {
        let from: i64 = c[1].parse().unwrap_or(0);
        let to = c.get(2).map_or(from, |m| {
            // 老机型把后一个数省着写：1234-41
            let tail = m.as_str();
            let whole = if tail.len() < c[1].len() { format!("{}{}", &c[1][..c[1].len() - tail.len()], tail) } else { tail.to_string() };
            whole.parse().unwrap_or(from)
        });
        (from.min(to), from.max(to))
    });
    Some(Clip { title, author, kind: kind(&place, &text), loc, at: parts.last().and_then(|p| date(p)), text })
}

fn kind(place: &str, text: &str) -> Kind {
    let p = place.to_lowercase();
    let has = |words: &[&str]| words.iter().any(|w| p.contains(w));
    if text.is_empty() || has(&["书签", "書籤", "bookmark", "ブックマーク"]) {
        Kind::Bookmark
    } else if has(&["笔记", "筆記", "note", "メモ", "nota", "notiz"]) {
        Kind::Note
    } else {
        Kind::Highlight
    }
}

/// 「书名 (作者)」；书名里自己也可能有括号，取最后一对
fn split_title(head: &str) -> (String, Option<String>) {
    let close = if head.ends_with(')') { ('(', ')') } else if head.ends_with('）') { ('（', '）') } else { return (head.to_string(), None) };
    let mut depth = 0;
    for (i, ch) in head.char_indices().rev() {
        if ch == close.1 {
            depth += 1;
        } else if ch == close.0 {
            depth -= 1;
            if depth == 0 {
                let title = head[..i].trim();
                let author = head[i + ch.len_utf8()..head.len() - close.1.len_utf8()].trim();
                if title.is_empty() {
                    break;
                }
                return (title.to_string(), Some(author.to_string()).filter(|a| !a.is_empty()));
            }
        }
    }
    (head.to_string(), None)
}

fn date(s: &str) -> Option<i64> {
    let num = |m: Option<regex::Match>| m.and_then(|m| m.as_str().parse::<i64>().ok());
    if let Some(c) = ZH_DATE.captures(s) {
        let h = num(c.get(5))?;
        let h = match c.get(4).map(|m| m.as_str()) {
            Some("下午" | "晚上") if h < 12 => h + 12,
            Some("上午" | "凌晨") if h == 12 => 0,
            _ => h,
        };
        return millis(num(c.get(1))?, num(c.get(2))?, num(c.get(3))?, h, num(c.get(6))?, num(c.get(7)).unwrap_or(0));
    }
    let c = EN_DATE.captures(s)?;
    let name = c.get(1).or(c.get(4))?.as_str().to_lowercase();
    let month = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].iter().position(|m| name.starts_with(m))? as i64 + 1;
    let h = num(c.get(6))?;
    let h = match c.get(9).map(|m| m.as_str().to_lowercase()).as_deref() {
        Some("pm") if h < 12 => h + 12,
        Some("am") if h == 12 => 0,
        _ => h,
    };
    millis(num(c.get(5))?, month, num(c.get(2).or(c.get(3)))?, h, num(c.get(7))?, num(c.get(8)).unwrap_or(0))
}

fn millis(y: i64, mo: i64, d: i64, h: i64, mi: i64, s: i64) -> Option<i64> {
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) || h > 23 || mi > 59 || s > 60 {
        return None;
    }
    // 公历日期 → 1970 年起的天数
    let (y2, m2) = if mo <= 2 { (y - 1, mo + 9) } else { (y, mo - 3) };
    let era = y2.div_euclid(400);
    let yoe = y2.rem_euclid(400);
    let days = era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + (153 * m2 + 2) / 5 + d - 1 - 719_468;
    Some((days * 86_400 + h * 3600 + mi * 60 + s) * 1000)
}

fn squeeze(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

fn overlaps(a: Option<(i64, i64)>, b: Option<(i64, i64)>) -> bool {
    matches!((a, b), (Some(a), Some(b)) if a.0 <= b.1 && b.0 <= a.1)
}

fn merge(clips: Vec<Clip>) -> Vec<Mark> {
    let mut out: Vec<Mark> = Vec::new();
    let same = |m: &Mark, c: &Clip| m.title == c.title && m.author == c.author;
    for c in clips.iter().filter(|c| c.kind == Kind::Highlight) {
        let mark = Mark { title: c.title.clone(), author: c.author.clone(), quote: c.text.clone(), note: None, loc: c.loc, at: c.at };
        let new = squeeze(&c.text);
        // 同一处划了又改：一条包着另一条，留后面那条
        let old = out.iter().position(|m| {
            let q = squeeze(&m.quote);
            same(m, c) && (q == new || (overlaps(m.loc, c.loc) && (q.contains(&new) || new.contains(&q))))
        });
        match old {
            Some(i) => out[i] = mark,
            None => out.push(mark),
        }
    }
    for c in clips.iter().filter(|c| c.kind == Kind::Note) {
        // 笔记的位置是标注的末尾；几条都盖着它时取最短的
        let host = out.iter_mut().filter(|m| same(m, c) && overlaps(m.loc, c.loc)).min_by_key(|m| m.loc.map_or(0, |l| l.1 - l.0));
        match host {
            // 笔记改过也是再追加一条，后面的算数
            Some(m) => m.note = Some(c.text.clone()),
            // 没有划线、单独记的一笔：当成一条摘录
            None => out.push(Mark { title: c.title.clone(), author: c.author.clone(), quote: c.text.clone(), note: None, loc: c.loc, at: c.at }),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const ZH: &str = "\u{feff}原则 (瑞·达利欧)\r\n- 您在位置 #86-88的标注 | 添加于 2018年2月24日星期六 下午1:05:33\r\n\r\n痛苦加反思等于进步。\r\n==========\r\n原则 (瑞·达利欧)\r\n- 您在位置 #88 的笔记 | 添加于 2018年2月24日星期六 下午1:06:00\r\n\r\n记住这句\r\n==========\r\n原则 (瑞·达利欧)\r\n- 您在位置 #406 的书签 | 添加于 2018年3月18日星期日 下午7:39:09\r\n\r\n\r\n==========\r\n";

    #[test]
    fn chinese_highlight_keeps_its_note_and_drops_the_bookmark() {
        let m = parse(ZH);
        assert_eq!(m.len(), 1);
        assert_eq!((m[0].title.as_str(), m[0].author.as_deref()), ("原则", Some("瑞·达利欧")));
        assert_eq!((m[0].quote.as_str(), m[0].note.as_deref(), m[0].loc), ("痛苦加反思等于进步。", Some("记住这句"), Some((86, 88))));
        assert_eq!(m[0].at, Some(1_519_477_533_000));
    }

    #[test]
    fn english_formats() {
        let entry = |meta: &str, text: &str| format!("Thinking (Fast) and Slow (Kahneman, Daniel)\n{meta}\n\n{text}\n==========\n");
        let t = entry("- Your Highlight on page 12 | Location 170-71 | Added on Saturday, February 24, 2018 1:05:33 PM", "one")
            + &entry("- Highlight Loc. 300 | Added on Saturday, 24 February 2018 13:05:33", "two");
        let m = parse(&t);
        assert_eq!(m[0].title, "Thinking (Fast) and Slow");
        assert_eq!((m[0].loc, m[1].loc), (Some((170, 171)), Some((300, 300))));
        assert_eq!((m[0].at, m[1].at), (Some(1_519_477_533_000), Some(1_519_477_533_000)));
    }

    #[test]
    fn a_highlight_made_longer_replaces_the_short_one() {
        let e = |loc: &str, text: &str| format!("B (A)\n- Your Highlight on Location {loc} | Added on Monday, 1 January 2018 10:00:00\n\n{text}\n==========\n");
        let m = parse(&(e("10-11", "the cat sat") + &e("10-13", "the cat sat on the mat") + &e("40-41", "the cat sat")));
        assert_eq!(m.iter().map(|m| m.quote.as_str()).collect::<Vec<_>>(), ["the cat sat on the mat", "the cat sat"]);
    }

    #[test]
    fn broken_entries_are_skipped() {
        assert!(parse("").is_empty());
        assert!(parse("just a title\n==========\nno meta\nline\n==========\n").is_empty());
        assert_eq!(parse("B\n- Your Highlight at some place\n\nkept\n==========").len(), 1);
    }
}
