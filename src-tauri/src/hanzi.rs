//! 中文词头用的数据（`scripts/build_hanzi.py` 生成）：词的拼音和繁体，字的笔画、部件、形近字。

use serde::Serialize;
use std::io::Read;
use std::sync::OnceLock;

const WORDS: &[u8] = include_bytes!("../data/zh_words.tsv.gz");
const GLYPHS: &[u8] = include_bytes!("../data/hanzi.bin.gz");

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Syllable {
    /// 带声调符号的拼音
    pub text: String,
    /// 1 到 4，轻声是 5
    pub tone: u8,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Word {
    /// 一个词可能有几种读法，常用的在前；每种一字一个音节
    pub readings: Vec<Vec<Syllable>>,
    /// 另一种写法：查的是简体就是繁体，反过来也一样；没有差别为空
    pub other: Option<String>,
    /// other 是繁体
    pub traditional: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Part {
    pub text: String,
    /// 意思；`~` 开头的是读音
    pub gloss: String,
    /// 第几笔
    pub strokes: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Near {
    pub text: String,
    /// 自己这边、对方那边不一样的笔画
    pub mine: Vec<u8>,
    pub theirs: Vec<u8>,
}

/// 坐标是 512 的方格，原点在左下、y 向上，字身底边在 -62
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Glyph {
    pub strokes: Vec<String>,
    /// 每一笔的中线，写字时沿着它走
    pub medians: Vec<Vec<(i32, i32)>>,
    /// 往哪边拆：h 左右、v 上下、o 内外
    pub layout: String,
    pub parts: Vec<Part>,
    pub near: Vec<Near>,
}

fn unzip(data: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    if let Err(e) = flate2::read::GzDecoder::new(data).read_to_end(&mut out) {
        tracing::warn!(error = %e, "汉字数据损坏");
    }
    out
}

/// 按词排好序的行：词 \t 拼音（几种读法用 / 分开）\t 繁体（单字一对多的前面有 ?）
fn words() -> &'static str {
    static TEXT: OnceLock<String> = OnceLock::new();
    TEXT.get_or_init(|| String::from_utf8(unzip(WORDS)).unwrap_or_default())
}

/// 二分找到这个词的后两列
fn row(word: &str) -> Option<(&'static str, &'static str)> {
    let text = words();
    let (mut lo, mut hi) = (0, text.len());
    while lo < hi {
        let mid = lo + (hi - lo) / 2;
        let from = text.as_bytes()[..mid].iter().rposition(|b| *b == b'\n').map_or(0, |i| i + 1);
        let to = text.as_bytes()[mid..].iter().position(|b| *b == b'\n').map_or(text.len(), |i| mid + i);
        let (key, rest) = text[from..to].split_once('\t')?;
        match key.cmp(word) {
            std::cmp::Ordering::Equal => return rest.split_once('\t'),
            std::cmp::Ordering::Less => lo = to + 1,
            std::cmp::Ordering::Greater => hi = from,
        }
    }
    None
}

/// xiu4 → xiù
fn syllable(s: &str) -> Syllable {
    const MARKED: [(char, [char; 4]); 6] = [
        ('a', ['ā', 'á', 'ǎ', 'à']),
        ('e', ['ē', 'é', 'ě', 'è']),
        ('i', ['ī', 'í', 'ǐ', 'ì']),
        ('o', ['ō', 'ó', 'ǒ', 'ò']),
        ('u', ['ū', 'ú', 'ǔ', 'ù']),
        ('ü', ['ǖ', 'ǘ', 'ǚ', 'ǜ']),
    ];
    let tone = s.chars().last().and_then(|c| c.to_digit(10)).unwrap_or(5) as u8;
    let mut letters: Vec<char> = s.chars().filter(|c| !c.is_ascii_digit()).map(|c| if c == 'v' { 'ü' } else { c }).collect();
    let find = |c: char| letters.iter().position(|x| *x == c);
    // 有 a、e 标在上面，ou 标 o，别的标最后一个元音
    let at = find('a').or(find('e')).or(find('o')).or(letters.iter().rposition(|c| "iuü".contains(*c)));
    if let (Some(at), 1..=4) = (at, tone) {
        if let Some((_, m)) = MARKED.iter().find(|(v, _)| *v == letters[at]) {
            letters[at] = m[usize::from(tone) - 1];
        }
    }
    Syllable { text: letters.into_iter().collect(), tone }
}

fn readings(pinyin: &str) -> Vec<Vec<Syllable>> {
    pinyin.split('/').filter(|r| !r.is_empty()).map(|r| r.split(' ').map(syllable).collect()).collect()
}

fn is_han(c: char) -> bool {
    ('\u{3400}'..='\u{9fff}').contains(&c)
}

pub fn word(word: &str) -> Option<Word> {
    let word = word.trim();
    if word.is_empty() || word.chars().count() > 8 || !word.chars().all(is_han) {
        return None;
    }
    if let Some((pinyin, trad)) = row(word) {
        let other = trad.trim_start_matches('?');
        return Some(Word { readings: readings(pinyin), other: (!other.is_empty()).then(|| other.to_string()), traditional: true });
    }
    // 查的是繁体
    let tail = format!("\t{word}");
    let found = words().lines().find(|l| l.ends_with(&tail) || (l.ends_with(word) && l[..l.len() - word.len()].ends_with("\t?")));
    if let Some((simp, rest)) = found.and_then(|l| l.split_once('\t')) {
        let pinyin = rest.split('\t').next().unwrap_or_default();
        return Some(Word { readings: readings(pinyin), other: Some(simp.to_string()), traditional: false });
    }
    // 词表里没有：每个字都只有一种读法、一种写法时才拼起来，免得给错
    let mut line = Vec::new();
    let (mut other, mut sure) = (String::new(), true);
    for c in word.chars() {
        let (pinyin, trad) = row(&c.to_string())?;
        if pinyin.contains('/') {
            return None;
        }
        line.push(syllable(pinyin));
        sure &= !trad.starts_with('?');
        match trad.trim_start_matches('?') {
            "" => other.push(c),
            t => other.push_str(t),
        }
    }
    Some(Word { readings: vec![line], other: (sure && other != word).then_some(other), traditional: true })
}

struct Reader<'a> {
    data: &'a [u8],
    at: usize,
}

impl Reader<'_> {
    fn byte(&mut self) -> u8 {
        let b = self.data.get(self.at).copied().unwrap_or(0);
        self.at += 1;
        b
    }
    fn int(&mut self) -> i32 {
        let (mut n, mut shift) = (0u32, 0);
        loop {
            let b = self.byte();
            n |= u32::from(b & 127) << shift;
            shift += 7;
            if b < 128 || shift > 28 {
                break;
            }
        }
        (n >> 1) as i32 ^ -((n & 1) as i32)
    }
    fn text(&mut self) -> String {
        let n = usize::from(self.byte());
        let s = self.data.get(self.at..self.at + n).unwrap_or_default();
        self.at += n;
        String::from_utf8_lossy(s).into_owned()
    }
    fn list(&mut self) -> Vec<u8> {
        (0..self.byte()).map(|_| self.byte()).collect()
    }
    fn path(&mut self) -> String {
        use std::fmt::Write;
        let (mut out, mut x, mut y) = (String::new(), 0, 0);
        loop {
            let c = self.byte();
            let points = match c {
                b'M' | b'L' => 1,
                b'Q' => 2,
                b'C' => 3,
                _ => break,
            };
            out.push(char::from(c));
            for _ in 0..points {
                x += self.int();
                y += self.int();
                let _ = write!(out, "{x} {y} ");
            }
        }
        out.push('Z');
        out
    }
    fn line(&mut self) -> Vec<(i32, i32)> {
        let (mut x, mut y) = (0, 0);
        (0..self.int())
            .map(|_| {
                x += self.int();
                y += self.int();
                (x, y)
            })
            .collect()
    }
}

pub fn glyph(c: char) -> Option<Glyph> {
    static DATA: OnceLock<Vec<u8>> = OnceLock::new();
    let data = DATA.get_or_init(|| unzip(GLYPHS));
    let int = |at: usize| data.get(at..at + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]));
    let mut at = 0;
    while let (Some(code), Some(len)) = (int(at), int(at + 4)) {
        let from = at + 8;
        at = from + len as usize;
        if code != c as u32 {
            continue;
        }
        let mut r = Reader { data: data.get(from..at)?, at: 0 };
        let n = r.byte();
        let (strokes, medians) = (0..n).map(|_| (r.path(), r.line())).unzip();
        let layout = r.text();
        let parts = (0..r.byte()).map(|_| Part { text: r.text(), gloss: r.text(), strokes: r.list() }).collect();
        let near = (0..r.byte()).map(|_| Near { text: r.text(), mine: r.list(), theirs: r.list() }).collect();
        return Some(Glyph { strokes, medians, layout, parts, near });
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pinyin(w: &str) -> Vec<String> {
        word(w).map_or(Vec::new(), |w| w.readings.iter().map(|r| r.iter().map(|s| s.text.as_str()).collect::<Vec<_>>().join(" ")).collect())
    }

    #[test]
    fn reads_words_with_their_own_pronunciation() {
        assert_eq!(pinyin("山明水秀"), ["shān míng shuǐ xiù"]);
        assert_eq!(pinyin("重庆"), ["chóng qìng"]);
        assert_eq!(pinyin("银行"), ["yín háng"]);
        assert_eq!(pinyin("重")[0], "zhòng");
        assert_eq!(pinyin("绿")[0], "lǜ");
        let h = word("头发").unwrap();
        assert_eq!(h.readings[0].iter().map(|s| s.tone).collect::<Vec<_>>(), [2, 5]);
        assert_eq!(h.other.as_deref(), Some("頭髮"));
    }

    #[test]
    fn finds_the_other_script_both_ways() {
        assert_eq!(word("皇后").unwrap().other, None);
        assert_eq!(word("了").unwrap().other, None);
        assert_eq!(word("发").unwrap().other.as_deref(), Some("發"));
        let t = word("詞典").unwrap();
        assert_eq!((t.other.as_deref(), t.traditional), (Some("词典"), false));
        assert_eq!(word("鏡").unwrap().other.as_deref(), Some("镜"));
    }

    #[test]
    fn puts_unknown_words_together_only_when_there_is_no_doubt() {
        let w = word("词镜").unwrap();
        assert_eq!((pinyin("词镜"), w.other.as_deref()), (vec!["cí jìng".to_string()], Some("詞鏡")));
        assert!(word("重镜").is_none(), "重 有两种读法");
        assert!(word("lens").is_none() && word("").is_none() && word("词a").is_none());
    }

    #[test]
    fn takes_characters_apart() {
        let g = glyph('镜').unwrap();
        assert_eq!((g.strokes.len(), g.medians.len(), g.layout.as_str()), (16, 16, "h"));
        assert_eq!(g.parts.iter().map(|p| (p.text.as_str(), p.gloss.as_str(), p.strokes.len())).collect::<Vec<_>>(), [("钅", "金属", 5), ("竟", "~jìng", 11)]);
        assert!(g.strokes.iter().all(|s| s.starts_with('M') && s.ends_with('Z')));
        assert!(glyph('秀').unwrap().parts.is_empty());
        assert!(glyph('a').is_none());
    }

    #[test]
    fn marks_the_strokes_that_tell_look_alikes_apart() {
        let g = glyph('末').unwrap();
        let n = g.near.iter().find(|n| n.text == "未").unwrap();
        assert_eq!((n.mine.as_slice(), n.theirs.as_slice()), (&[0, 1][..], &[0, 1][..]));
        let g = glyph('大').unwrap();
        assert_eq!(g.near.iter().find(|n| n.text == "太").unwrap().theirs, [3]);
    }
}
