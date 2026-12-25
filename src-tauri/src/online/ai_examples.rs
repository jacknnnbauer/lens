//! 「AI 双语例句」在线词典：在词典库里像一部词典一样添加，查词时在中间栏占一张卡片。
//! 内容是实时生成的 AI 例句，和右侧栏共用同一份例句缓存（同一个词不会生成两次）。
//! 什么时候生成、用哪个模型、几句、什么句型，都跟 设置 › AI 服务 走，不看在线词典的「查询时机」。

use async_trait::async_trait;
use url::Url;

use super::{esc, Ctx, OnlineMode, OnlineProvider, Outcome, STYLE};
use crate::ai::{self, Example, Examples};
use crate::app_state::AppState;
use crate::dict::{EntryBody, RawEntry};
use crate::error::{Error, Result};

pub const ID: &str = "ai-examples";

/// 英文一段、中文一段，搭配小字；颜色只用主题变量
const AI_STYLE: &str = "<style>\
.lens-ai li{margin:.6em 0}\
.lens-ai li p{margin:0}\
.lens-ai .ai-zh{color:var(--sub);font-family:var(--font-note)}\
.lens-ai .ai-col{margin-top:.1em;font-size:.85em;color:var(--faint)}\
</style>";

pub struct AiExamples;

#[async_trait]
impl OnlineProvider for AiExamples {
    fn id(&self) -> &'static str {
        ID
    }
    fn mode(&self) -> OnlineMode {
        OnlineMode::Api
    }
    /// 不走通用的联网流程（要读 AI 设置和例句缓存），由 `outcome` 处理
    async fn lookup(&self, _ctx: &Ctx<'_>, _word: &str) -> Result<Vec<RawEntry>> {
        Err(Error::Other("AI 例句不走通用在线查询".into()))
    }
    fn page_url(&self, _word: &str) -> Option<Url> {
        None
    }
}

/// 这次查词要不要花钱生成
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Gen {
    /// 只看缓存（批量导出、没开自动生成时）
    CachedOnly,
    /// 有缓存用缓存，没有就生成
    Generate,
    /// 不管缓存，重新生成
    Force,
}

/// 查词时用哪种：开了自动生成、AI 服务也能用，才会自动花钱
pub fn gen_for_lookup(cfg: &crate::settings::Ai) -> Gen {
    if cfg.auto && ai::has_key(cfg) {
        Gen::Generate
    } else {
        Gen::CachedOnly
    }
}

/// 把例句排成词典词条的样子
pub fn render(word: &str, model: &str, examples: &[Example]) -> String {
    let mut html = format!("{STYLE}{AI_STYLE}<div class=\"lens-online lens-ai\"><div class=\"hw\">{}</div><ol>", esc(word));
    for x in examples {
        html.push_str(&format!("<li><p class=\"ai-en\">{}</p><p class=\"ai-zh\">{}</p>", esc(&x.en), esc(&x.zh)));
        if !x.collocation.trim().is_empty() {
            html.push_str(&format!("<p class=\"ai-col\">{}</p>", esc(x.collocation.trim())));
        }
        html.push_str("</li>");
    }
    html.push_str(&format!("</ol><p class=\"source\">{}</p></div>", esc(model)));
    html
}

fn to_outcome(r: Result<Option<Examples>>) -> Outcome {
    match r {
        Ok(Some(e)) if !e.examples.is_empty() => {
            let html = render(&e.word, &e.model, &e.examples);
            Outcome::from_entries(vec![RawEntry { headword: e.word, body: EntryBody::Html(html) }], None, false, None)
        }
        Ok(_) => Outcome::from_entries(Vec::new(), None, false, None),
        Err(e) => Outcome::error(e.to_string()),
    }
}

/// 查一次：命中返回 hit；只看缓存且没有缓存时返回 miss（调用方据此显示「生成」入口）
pub async fn outcome(state: &AppState, word: &str, gen: Gen) -> Outcome {
    let r = ai::examples_for(state, word, None, gen == Gen::Force, gen == Gen::CachedOnly).await;
    to_outcome(r)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ex(en: &str, zh: &str, col: &str) -> Example {
        Example { en: en.into(), zh: zh.into(), collocation: col.into(), clause: String::new() }
    }

    #[test]
    fn render_lists_examples_like_an_entry() {
        let h = render("tonnage", "deepseek-flash", &[ex("Gross tonnage rose.", "总吨位上升了。", "gross tonnage"), ex("A <b> test", "测试", "")]);
        assert!(h.contains(r#"<div class="hw">tonnage</div>"#));
        assert_eq!(h.matches("<li>").count(), 2);
        // 英文、中文、搭配各是一段：复制成 Markdown 时是同一个编号下的三段；不用 x、syn 这类 class，免得被当成「例句」套斜体
        assert!(h.contains(r#"<li><p class="ai-en">Gross tonnage rose.</p><p class="ai-zh">总吨位上升了。</p><p class="ai-col">gross tonnage</p></li>"#));
        for c in [r#"class="x""#, r#"class="en""#, r#"class="syn""#] {
            assert!(!h.contains(c), "{c}");
        }
        // 模型输出要转义；没有搭配就不留空标签
        assert!(h.contains("A &lt;b&gt; test"));
        assert_eq!(h.matches(r#"class="ai-col""#).count(), 1);
        assert!(h.contains(r#"<p class="source">deepseek-flash</p>"#));
    }

    #[test]
    fn outcome_status() {
        let hit = to_outcome(Ok(Some(Examples { word: "go".into(), model: "m".into(), examples: vec![ex("Go.", "走。", "")], cached_at: Some(1) })));
        assert_eq!(hit.status, "hit");
        assert_eq!(hit.entries[0].headword, "go");
        assert_eq!(to_outcome(Ok(None)).status, "miss");
        let err = to_outcome(Err(Error::Other("没有 Key".into())));
        assert_eq!((err.status, err.error.as_deref()), ("error", Some("没有 Key")));
    }

    #[test]
    fn auto_only_with_usable_service() {
        let mut cfg = crate::settings::Ai { auto: false, ..Default::default() };
        assert_eq!(gen_for_lookup(&cfg), Gen::CachedOnly);
        cfg.auto = true;
        cfg.service = "custom".into();
        cfg.base_url = String::new();
        assert_eq!(gen_for_lookup(&cfg), Gen::CachedOnly);
    }
}
