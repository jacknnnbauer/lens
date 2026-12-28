use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State, Window};

use crate::app_state::AppState;
use crate::db::dicts;
use crate::dict::LoadedDict;
use crate::error::Result;
use crate::query::{self, LookupHandle, Source};

/// 当前场景配置组里启用且已加载的词典（本地 + 在线），按顺序。
pub(crate) fn profile_sources(state: &AppState) -> Result<Vec<Source>> {
    let profile = state.settings.get()?.active_profile;
    sources_for_profile(state, &profile)
}

/// 某个入口（查词小窗、阅读页）设置的词典选择
#[derive(Debug, PartialEq)]
enum Pick {
    /// 跟随当前配置组
    Active,
    Profile(String),
    /// 自选的词典 id
    Custom(Vec<String>),
}

/// 设置值：空 = 跟随；"custom" = 自选；其余是配置组 id（不存在或就是当前组时按跟随处理）
fn pick(setting: &str, custom: &[String], active: &str, exists: impl Fn(&str) -> bool) -> Pick {
    match setting {
        "" => Pick::Active,
        "custom" => Pick::Custom(custom.to_vec()),
        p if p != active && exists(p) => Pick::Profile(p.to_string()),
        _ => Pick::Active,
    }
}

/// 发起查询的地方用的词典：查词小窗、阅读页（scope = "reader"）可以在设置里另选，其余跟随当前配置组。
fn sources_for_window(state: &AppState, label: &str, scope: Option<&str>) -> Result<Vec<Source>> {
    let s = state.settings.get()?;
    let (setting, custom) = if label == crate::capture::POPUP {
        (s.capture.popup_profile.as_str(), s.capture.popup_dicts.as_slice())
    } else if scope == Some("reader") {
        (s.reading.profile.as_str(), s.reading.dicts.as_slice())
    } else {
        ("", &[][..])
    };
    let profiles = if setting.is_empty() || setting == "custom" { Vec::new() } else { state.db.with_conn(dicts::profiles)? };
    match pick(setting, custom, &s.active_profile, |p| profiles.iter().any(|(id, _, _)| id == p)) {
        Pick::Active => sources_for_profile(state, &s.active_profile),
        Pick::Profile(p) => sources_for_profile(state, &p),
        Pick::Custom(want) => {
            // 自选词典：顺序跟词典库一致（拖动排序会写进每个配置组，取当前组的顺序即可）
            let order = state.db.with_conn(|c| dicts::profile_order(c, &s.active_profile))?;
            let mut ids: Vec<String> = order.into_iter().filter(|id| want.contains(id)).collect();
            for id in &want {
                if !ids.contains(id) {
                    ids.push(id.clone());
                }
            }
            sources_of(state, ids)
        }
    }
}

/// 指定场景配置组里启用且已加载的词典（批量导出按开始时的配置组查）。
pub fn sources_for_profile(state: &AppState, profile: &str) -> Result<Vec<Source>> {
    let ids = state.db.with_conn(|c| dicts::enabled_for_profile(c, profile))?;
    sources_of(state, ids)
}

/// 词典 id → 已加载的本地 / 在线词典；没加载上的跳过。
fn sources_of(state: &AppState, ids: Vec<String>) -> Result<Vec<Source>> {
    let mut out = Vec::with_capacity(ids.len());
    for id in ids {
        if let Some(d) = state.dicts.get(&id)? {
            out.push(Source::Local(d));
        } else if let Some(d) = state.online.get(&id)? {
            out.push(Source::Online(d));
        }
    }
    Ok(out)
}

pub(crate) fn locals(sources: Vec<Source>) -> Vec<LoadedDict> {
    sources
        .into_iter()
        .filter_map(|s| match s {
            Source::Local(d) => Some(d),
            Source::Online(_) => None,
        })
        .collect()
}

/// 立即返回 requestId 和参与查询的词典；结果通过 `lookup:result` 逐部推送，最后推送 `lookup:done`。
/// 新查询会取消同一窗口之前未完成的查询；事件只推送给发起的窗口。
#[tauri::command]
/// `scope`：从哪儿查的（"reader" = 阅读页，按「阅读时的词典」设置选词典）；不传按窗口决定
pub async fn lookup(app: AppHandle, window: Window, state: State<'_, AppState>, query: String, scope: Option<String>) -> Result<LookupHandle> {
    let mut keys = query::candidates(&query);
    let normalized = keys.last().cloned().unwrap_or_default();
    // 不收屈折形式的词典（牛津高阶没有 boutiques）查不到原词时再查原形；收了的照常命中原词
    let mut base = crate::lemma::base_form(&state, &normalized);
    // acknowledged 自己就是 COCA 原形（形容词），但牛津高阶只收 acknowledge：查不到时再查动词
    if base == crate::dict::index::normalize_key(&normalized) {
        if let Some(verb) = crate::lemma::participle_base(&state, &normalized) {
            base = verb;
        }
    }
    let other_form = (!base.is_empty() && !base.contains(' ') && base != crate::dict::index::normalize_key(&normalized)).then(|| base.clone());
    if !base.is_empty() && !keys.iter().any(|k| crate::dict::index::normalize_key(k) == base) {
        keys.push(base);
    }
    let request_id = uuid::Uuid::new_v4().to_string();
    let sources = if keys.is_empty() { Vec::new() } else { sources_for_window(&state, window.label(), scope.as_deref())? };

    let handle = LookupHandle {
        request_id: request_id.clone(),
        query,
        normalized,
        base: other_form,
        dicts: sources.iter().map(Source::brief).collect(),
    };

    let label = window.label().to_string();
    let cancels = state.lookups.clone();
    let flag = cancels.register(&request_id, &label)?;
    cancels.cancel_others(&request_id, &label)?;
    let cfg = state.settings.get()?.online;
    tauri::async_runtime::spawn(query::run(app, label, cancels, request_id, keys, sources, flag, cfg));
    Ok(handle)
}

#[tauri::command]
pub async fn cancel_lookup(state: State<'_, AppState>, request_id: String) -> Result<()> {
    state.lookups.cancel(&request_id)
}

#[tauri::command]
pub async fn suggest(state: State<'_, AppState>, prefix: String, limit: usize) -> Result<Vec<String>> {
    // 带 `*` 的按通配符找词头（`16.4*`、`*不定式*`）；大词典以 `*` 开头要扫全部词头，放到阻塞线程里
    if let Some(pattern) = query::wildcard_pattern(&prefix) {
        let dicts = locals(profile_sources(&state)?);
        let limit = limit.clamp(1, 50);
        return tauri::async_runtime::spawn_blocking(move || query::wildcard_suggestions(&dicts, &pattern, limit))
            .await
            .map_err(|e| crate::error::Error::Other(e.to_string()));
    }
    let prefix = query::normalize_query(&prefix);
    if prefix.is_empty() {
        return Ok(Vec::new());
    }
    let dicts = locals(profile_sources(&state)?);
    Ok(query::prefix_suggestions(&dicts, &prefix, limit.clamp(1, 50)))
}

/// 语境释义（本地）：这句话里的这个词是哪个意思、依据是什么。前端把命中词典的词条 HTML 传进来（与义项图谱相同）。
#[tauri::command]
pub async fn context_sense(state: State<'_, AppState>, mut input: crate::context_sense::ContextInput) -> Result<crate::context_sense::ContextSense> {
    // 有的词典词头就是查询原文（addressed）：先还原成原形，词性判断要靠「是不是变形」
    input.word = crate::lemma::base_form(&state, &input.word);
    let coca = state.coca();
    let wordnet = state.wordnet();
    tauri::async_runtime::spawn_blocking(move || crate::context_sense::analyze(&input, coca.as_deref(), wordnet.as_deref()))
        .await
        .map_err(|e| crate::error::Error::Other(e.to_string()))
}

/// 词头那一行要的音标、音节、构词；内置数据里没有这个词为 None
#[tauri::command]
pub async fn headword_info(word: String) -> Option<crate::headword::Headword> {
    crate::headword::get(&word)
}

/// 中文词头的拼音和繁体
#[tauri::command]
pub async fn han_word(word: String) -> Option<crate::hanzi::Word> {
    crate::hanzi::word(&word)
}

/// 一个汉字的笔画、部件和形近字
#[tauri::command]
pub async fn han_glyph(char: char) -> Option<crate::hanzi::Glyph> {
    crate::hanzi::glyph(char)
}

/// 词汇网络（离线）：派生词、同根词、易混词、近义词。只查当前配置组里的本地词典词头。
#[tauri::command]
pub async fn word_family(state: State<'_, AppState>, query: String) -> Result<crate::word_family::WordFamily> {
    let word = crate::lemma::base_form(&state, &query);
    let dicts = locals(profile_sources(&state)?);
    let coca = state.coca();
    let wordnet = state.wordnet();
    tauri::async_runtime::spawn_blocking(move || {
        // 近义词：有 COCA 用 COCA，没有就用内置 WordNet
        // 易混词按拼写找，候选词表要是常用词：只用 COCA 2 万词；WordNet 近 15 万词、没有词频，会找出一堆生僻词
        let lemmas = coca.as_ref().map(|c| c.lemmas()).unwrap_or_default();
        let synonyms = match (&coca, &wordnet) {
            (Some(c), _) => c.synonyms_of(&word),
            (None, Some(wn)) => wn.synonyms(&word, 0, 12),
            _ => Vec::new(),
        };
        // WordNet 记录的派生关系（rust ↔ rusty）：直接算派生词
        let wn_derived = wordnet.as_ref().map(|wn| wn.derived(&word)).unwrap_or_default();
        let search = |p: &str, limit: usize| query::prefix_suggestions(&dicts, p, limit).into_iter().map(|w| w.to_lowercase()).collect::<Vec<_>>();
        // 词条正文里的词：只看释义词典（同义词、搭配、词频类会列一堆不相干的词）
        let defining: Vec<&LoadedDict> = dicts.iter().filter(|d| !is_reference(d.source.meta())).collect();
        let mentions = |w: &str| -> std::collections::BTreeSet<String> {
            let mut out = std::collections::BTreeSet::new();
            for d in &defining {
                for e in d.source.lookup(w).unwrap_or_default() {
                    let (crate::dict::EntryBody::Html(t) | crate::dict::EntryBody::Text(t)) = &e.body;
                    out.extend(crate::word_family::entry_words(t));
                }
            }
            out
        };
        let is_lemma = |w: &str| wordnet.as_ref().is_some_and(|wn| wn.has(w));
        crate::word_family::build(&word, &search, &mentions, &lemmas, &synonyms, &wn_derived, &is_lemma)
    })
    .await
    .map_err(|e| crate::error::Error::Other(e.to_string()))
}

/// 词汇网络 AI 版：只查缓存（打开词卡时用，不联网、不花钱）
#[tauri::command]
pub async fn word_family_ai_cached(state: State<'_, AppState>, query: String) -> Result<Option<crate::word_family::WordFamily>> {
    let word = crate::lemma::base_form(&state, &query).to_lowercase();
    let model = state.settings.get()?.ai.active_model();
    Ok(state.db.with_conn(|c| crate::family_ai::cached(c, &word, &model))?.map(|s| s.into_family(&word)))
}

/// 词汇网络 AI 版：点标题才调用；先查缓存（force 时跳过）。AI 给的词只留本地词典、COCA、WordNet 里查得到的
#[tauri::command]
pub async fn word_family_ai(state: State<'_, AppState>, query: String, force: bool) -> Result<crate::word_family::WordFamily> {
    use crate::family_ai;
    let word = crate::lemma::base_form(&state, &query).to_lowercase();
    let model = state.settings.get()?.ai.active_model();
    if !force {
        if let Some(s) = state.db.with_conn(|c| family_ai::cached(c, &word, &model))? {
            return Ok(s.into_family(&word));
        }
    }
    let conn = crate::ai::conn(&state)?;
    let (text, _) = crate::ai::complete_json(
        &state.db,
        &conn,
        &word,
        family_ai::SYSTEM,
        &family_ai::prompt(&word),
        family_ai::JSON_FORMAT,
        4000,
        std::time::Duration::from_secs(60),
    )
    .await?;
    let dicts = locals(profile_sources(&state)?);
    let coca = state.coca();
    let wordnet = state.wordnet();
    let w = word.clone();
    let saved = tauri::async_runtime::spawn_blocking(move || {
        let lemmas: std::collections::HashSet<String> = coca.as_ref().map(|c| c.lemmas()).unwrap_or_default().into_iter().collect();
        let known = |x: &str| {
            lemmas.contains(x)
                || wordnet.as_ref().is_some_and(|wn| wn.has(x))
                || query::prefix_suggestions(&dicts, x, 1).first().is_some_and(|h| h.eq_ignore_ascii_case(x))
        };
        family_ai::parse(&w, &text, &known)
    })
    .await
    .map_err(|e| crate::error::Error::Other(e.to_string()))??;
    let now = crate::db::now_ms();
    state.db.with_conn(|c| family_ai::store(c, &word, &model, &saved, now))?;
    Ok(saved.into_family(&word))
}

/// 第一段中文释义，和它出自哪本词典
fn first_gloss(dicts: &[LoadedDict], wordnet: Option<&crate::wordnet::WordNet>, word: &str) -> Option<(String, String)> {
    let gloss_of = |w: &str| {
        dicts.iter().find_map(|d| {
            d.source
                .lookup(w)
                .ok()?
                .iter()
                .find_map(|e| {
                    let (crate::dict::EntryBody::Html(t) | crate::dict::EntryBody::Text(t)) = &e.body;
                    crate::gloss::chinese_gloss(t)
                })
                .map(|g| (g, d.source.meta().name.clone()))
        })
    };
    // 词典没收这个变形（corroded、tarnished）：用原形（corrode、tarnish）的释义；候选原形要在 WordNet 里
    gloss_of(word).or_else(|| {
        crate::batch::parse::suffix_candidates(word)
            .into_iter()
            .filter(|c| c != word && wordnet.is_none_or(|wn| wn.has(c)))
            .find_map(|c| gloss_of(&c))
    })
}

/// 一批词的简释（从别处导入生词时用）；词典里没有的不在结果里
pub(crate) fn briefs(state: &AppState, words: &[String]) -> Result<std::collections::HashMap<String, String>> {
    let dicts: Vec<LoadedDict> = locals(profile_sources(state)?).into_iter().filter(|d| !is_reference(d.source.meta())).collect();
    let wordnet = state.wordnet();
    Ok(words.iter().filter_map(|w| Some((w.clone(), first_gloss(&dicts, wordnet.as_deref(), w)?.0))).collect())
}

/// 词汇网络表格视图：每个词的词性（内置 WordNet）和第一段中文释义（当前配置组里的本地双解词典）。
#[tauri::command]
pub async fn word_glosses(state: State<'_, AppState>, words: Vec<String>) -> Result<Vec<crate::gloss::WordGloss>> {
    let dicts: Vec<LoadedDict> = locals(profile_sources(&state)?).into_iter().filter(|d| !is_reference(d.source.meta())).collect();
    let wordnet = state.wordnet();
    tauri::async_runtime::spawn_blocking(move || {
        words
            .into_iter()
            .take(80)
            .map(|word| {
                let pos = wordnet
                    .as_ref()
                    .and_then(|wn| crate::wordnet::pos_labels(wn.poses(&word)))
                    .or_else(|| crate::gloss::pos_by_suffix(&word).map(str::to_string));
                let (gloss, dict) = first_gloss(&dicts, wordnet.as_deref(), &word).unzip();
                crate::gloss::WordGloss { word, pos, gloss, dict }
            })
            .collect()
    })
    .await
    .map_err(|e| crate::error::Error::Other(e.to_string()))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SenseQuery {
    pub lemma: String,
    /// 书里出现过的写法：词典没收原形（accurse）时查这些（accursed）
    #[serde(default)]
    pub forms: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SenseGloss {
    pub word: String,
    pub pos: Option<String>,
    /// 各义项的中文（最多 4 个）；没有中文时为空
    pub senses: Vec<String>,
    /// 取自哪部词典
    pub dict: Option<String>,
}

/// 全书预习的中文释义：每个词列出各义项的中文。先查 `dict`（用户选的释义词典），再按配置组顺序查别的双解词典；
/// 每部词典先查原形，再查书里的写法，再查按词尾还原的候选
#[tauri::command]
pub async fn sense_glosses(state: State<'_, AppState>, words: Vec<SenseQuery>, dict: Option<String>) -> Result<Vec<SenseGloss>> {
    let mut dicts: Vec<LoadedDict> = locals(profile_sources(&state)?).into_iter().filter(|d| !is_reference(d.source.meta())).collect();
    if let Some(id) = dict.as_deref() {
        // 选的词典不在当前配置组里也照样先查
        if !dicts.iter().any(|d| d.source.meta().id == id) {
            if let Some(d) = state.dicts.get(id)? {
                dicts.push(d);
            }
        }
        dicts.sort_by_key(|d| d.source.meta().id != id);
    }
    let wordnet = state.wordnet();
    tauri::async_runtime::spawn_blocking(move || {
        words
            .into_iter()
            .take(200)
            .map(|q| {
                let word = q.lemma;
                let pos = wordnet
                    .as_ref()
                    .and_then(|wn| crate::wordnet::pos_labels(wn.poses(&word)))
                    .or_else(|| crate::gloss::pos_by_suffix(&word).map(str::to_string));
                let mut keys = vec![word.clone()];
                for k in q.forms.into_iter().chain(crate::batch::parse::suffix_candidates(&word).into_iter().filter(|c| wordnet.as_ref().is_none_or(|wn| wn.has(c)))) {
                    if !keys.contains(&k) {
                        keys.push(k);
                    }
                }
                let found = dicts.iter().find_map(|d| {
                    keys.iter().find_map(|k| {
                        let hits = d.source.lookup(k).ok()?;
                        let senses = hits.iter().find_map(|e| {
                            let (crate::dict::EntryBody::Html(t) | crate::dict::EntryBody::Text(t)) = &e.body;
                            let s = crate::gloss::chinese_senses(t);
                            if !s.is_empty() {
                                return Some(s);
                            }
                            crate::gloss::chinese_gloss(t).map(|g| vec![g])
                        })?;
                        Some((senses, d.source.meta().name.clone()))
                    })
                });
                // 派生词词典里没有单独的中文（justly、swiftness、seamen）：用原词的第一个义项，注明「由 just 派生」
                let found = found.or_else(|| {
                    crate::gloss::derivation_bases(&word).into_iter().filter(|b| wordnet.as_ref().is_none_or(|wn| wn.has(b))).find_map(|base| {
                        dicts.iter().find_map(|d| {
                            let hits = d.source.lookup(&base).ok()?;
                            let first = hits.iter().find_map(|e| {
                                let (crate::dict::EntryBody::Html(t) | crate::dict::EntryBody::Text(t)) = &e.body;
                                crate::gloss::chinese_gloss(t)
                            })?;
                            let note = crate::tf!("（由 {} 派生）{}", "(from {}) {}", base, first);
                            Some((vec![note], d.source.meta().name.clone()))
                        })
                    })
                });
                let (senses, dict) = found.map_or((Vec::new(), None), |(s, n)| (s, Some(n)));
                SenseGloss { word, pos, senses, dict }
            })
            .collect()
    })
    .await
    .map_err(|e| crate::error::Error::Other(e.to_string()))
}

/// 义项图谱（实验）：把各词典命中的词条对齐成义项组。前端在查词完成后把命中卡片的词条 HTML 传进来。
#[tauri::command]
pub async fn sense_atlas(word: String, dicts: Vec<crate::senses::AtlasInput>) -> Result<crate::senses::SenseAtlas> {
    tauri::async_runtime::spawn_blocking(move || crate::senses::build(&word, &dicts))
        .await
        .map_err(|e| crate::error::Error::Other(e.to_string()))
}

/// 搭配、词频类词典（COCA 搭配之类）：背面要的是释义，自动选择时排到最后
/// 参考类词典（词频、搭配、同义词）：看显示名称，也看文件名（用户可能改过显示名称）。
pub(crate) fn is_reference(meta: &crate::dict::DictMeta) -> bool {
    is_reference_dict(&meta.name) || is_reference_dict(&meta.file_stem)
}

pub(crate) fn is_reference_dict(name: &str) -> bool {
    let n = name.to_lowercase();
    ["coca", "colloc", "搭配", "词频", "frequen", "同义", "thesaurus", "词根"].iter().any(|k| n.contains(k))
}

/// 语境卡、复习卡背面显示释义用：设置 › 生词本选了词典就先查那本；
/// 否则按当前配置组顺序查本地词典，搭配、词频类排在最后。
/// 只查本地，不发事件、不取消别的查询，也不记历史。
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FirstEntry {
    pub dict_id: String,
    pub name: String,
    pub entries: Vec<crate::dict::RawEntry>,
}

#[tauri::command]
/// `dict`：先查这部词典（全书预习里用户选的释义词典），查不到再按下面的顺序
/// `alts`：查不到时再查的写法（全书预习里是书中出现过的变形：词典没收 accurse 时查 accursed）
pub async fn first_entry(state: State<'_, AppState>, query: String, dict: Option<String>, alts: Option<Vec<String>>) -> Result<Option<FirstEntry>> {
    let mut keys = query::candidates(&query);
    for a in alts.unwrap_or_default() {
        for k in query::candidates(&a) {
            if !keys.contains(&k) {
                keys.push(k);
            }
        }
    }
    if keys.is_empty() {
        return Ok(None);
    }
    let mut dicts = locals(profile_sources(&state)?);
    // 稳定排序：先是设置里选的那本，然后是普通词典，搭配、词频类最后
    let chosen = state.settings.get()?.wordbook.card_dict;
    dicts.sort_by_key(|d| {
        let m = d.source.meta();
        (dict.as_deref() != Some(m.id.as_str()), m.id != chosen, is_reference_dict(&m.name))
    });
    tauri::async_runtime::spawn_blocking(move || -> Result<Option<FirstEntry>> {
        for d in &dicts {
            for k in &keys {
                let hits = match d.source.lookup(k) {
                    Ok(h) => h,
                    Err(e) => {
                        tracing::warn!(dict = %d.source.meta().id, error = %e, "查词失败");
                        break;
                    }
                };
                if !hits.is_empty() {
                    let meta = d.source.meta();
                    return Ok(Some(FirstEntry { dict_id: meta.id.clone(), name: meta.name.clone(), entries: hits }));
                }
            }
        }
        Ok(None)
    })
    .await
    .map_err(|e| crate::error::Error::Other(e.to_string()))?
}

#[cfg(test)]
mod tests {

    #[test]
    fn pick_follows_custom_or_profile() {
        let exists = |p: &str| p == "translate";
        assert_eq!(pick("", &[], "reading", exists), Pick::Active);
        assert_eq!(pick("custom", &["a".into(), "b".into()], "reading", exists), Pick::Custom(vec!["a".into(), "b".into()]));
        assert_eq!(pick("translate", &[], "reading", exists), Pick::Profile("translate".into()));
        assert_eq!(pick("deleted", &[], "reading", exists), Pick::Active, "选的组被删了按跟随");
        assert_eq!(pick("translate", &[], "translate", exists), Pick::Active, "就是当前组");
    }

    use super::{is_reference_dict, pick, Pick};

    #[test]
    fn spots_collocation_and_frequency_dicts() {
        assert!(is_reference_dict("COCA2W"));
        assert!(is_reference_dict("牛津英语搭配词典"));
        assert!(!is_reference_dict("American Heritage Dictionary 5th"));
        assert!(!is_reference_dict("牛津高阶英汉双解词典 第 8 版"));
    }
}
