//! 词汇量测试和成长曲线的命令。出题、估算在 `crate::vocab_test`，数据在 `crate::db::vocab`。

use tauri::State;

use crate::app_state::AppState;
use crate::db::now_ms;
use crate::db::vocab::{self, NewTest, Summary};
use crate::error::Result;
use crate::settings::Vocab;
use crate::vocab_test::{self, Answer, Estimate, Mode, Next};

/// 重测时避开最近两次考过的词
const AVOID_TESTS: usize = 2;

/// 排名用内置词频表换成词族数：和测试是同一把尺子
fn rank(word: &str) -> Option<u32> {
    crate::freq::get().rank(word).map(vocab_test::to_heads)
}

/// 词汇量（词族数）变了：跟随时阅读门槛一起变（换回词频排名），手动选过门槛的不动
fn apply_result(v: &Vocab, value: u32) -> Vocab {
    let me_level = vocab_test::to_rank(value);
    Vocab { level: if v.follow { me_level } else { v.level }, follow: v.follow, estimate: value, me_level }
}

/// 旧版的词汇量按词频排名算：换成词族数，门槛不动
fn upgrade_settings(v: &Vocab) -> Vocab {
    Vocab { estimate: vocab_test::to_heads(v.estimate), me_level: v.estimate, ..*v }
}

/// 启动时调用：旧的测试记录、快照和设置换成词族数，只做一次
pub fn upgrade_scale(state: &AppState) -> Result<()> {
    if state.db.with_conn(|c| vocab::upgrade_scale(c, &vocab_test::to_heads))? {
        let cur = state.settings.get()?.vocab;
        state.settings.patch(serde_json::json!({ "vocab": upgrade_settings(&cur) }))?;
    }
    Ok(())
}

fn store(state: &AppState, value: u32) -> Result<()> {
    let cur = state.settings.get()?.vocab;
    let next = apply_result(&cur, value);
    if next != cur {
        state.settings.patch(serde_json::json!({ "vocab": next }))?;
    }
    Ok(())
}

/// 下一题：同样的种子和作答记录总是得到同一题
#[tauri::command]
pub async fn vocab_test_next(state: State<'_, AppState>, seed: u64, answers: Vec<Answer>, mode: Option<Mode>) -> Result<Next> {
    let avoid = state.db.with_conn(|c| vocab::recent_asked(c, AVOID_TESTS))?;
    Ok(vocab_test::next(seed, &answers, &avoid, mode.unwrap_or_default()))
}

/// 答完了：算结果、存记录、更新阅读门槛。中途退出不会调用它，什么都不留下
#[tauri::command]
pub async fn vocab_test_finish(state: State<'_, AppState>, seed: u64, answers: Vec<Answer>, day: String, mode: Option<Mode>) -> Result<Estimate> {
    let mode = mode.unwrap_or_default();
    let e = vocab_test::estimate(&answers, seed, mode);
    let said_known: Vec<String> = answers.iter().filter(|a| a.band.is_some() && a.said_known).map(|a| a.word.clone()).collect();
    let asked: Vec<String> = answers.iter().map(|a| a.word.clone()).collect();
    let current = state.db.with_conn(|c| {
        vocab::insert_test(
            c,
            &NewTest { taken_at: now_ms(), day: &day, value: e.value, low: e.low, high: e.high, bank_version: vocab_test::bank_version(), said_known: &said_known, asked: &asked, mode },
        )?;
        vocab::refresh(c, &day, &rank)
    })?;
    store(&state, current.unwrap_or(e.value))?;
    Ok(e)
}

/// 复习、标记认识之后调用：更新今天的词汇量。还没测过时返回 None
#[tauri::command]
pub async fn vocab_refresh(state: State<'_, AppState>, day: String) -> Result<Option<u32>> {
    let current = state.db.with_conn(|c| vocab::refresh(c, &day, &rank))?;
    if let Some(v) = current {
        store(&state, v)?;
    }
    Ok(current)
}

/// 上次测试用的模式：下次开测默认选它
#[tauri::command]
pub async fn vocab_last_mode(state: State<'_, AppState>) -> Result<Mode> {
    state.db.with_conn(vocab::last_mode)
}

/// 成长曲线的数据
#[tauri::command]
pub async fn vocab_summary(state: State<'_, AppState>, month_start_day: String) -> Result<Option<Summary>> {
    state.db.with_conn(|c| vocab::summary(c, &month_start_day))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn result_sets_level_when_following() {
        let v = apply_result(&Vocab { level: 0, follow: true, estimate: 0, me_level: 0 }, 7800);
        let rank = vocab_test::to_rank(7800);
        assert!(rank > 7800, "门槛按词频排名，比词族数大");
        assert_eq!((v.level, v.estimate, v.me_level), (rank, 7800, rank));
    }

    #[test]
    fn result_keeps_manual_level() {
        let v = apply_result(&Vocab { level: 8000, follow: false, estimate: 0, me_level: 0 }, 7800);
        assert_eq!((v.level, v.follow, v.estimate, v.me_level), (8000, false, 7800, vocab_test::to_rank(7800)));
    }

    #[test]
    fn old_settings_move_to_family_scale() {
        let v = upgrade_settings(&Vocab { level: 12000, follow: true, estimate: 12000, me_level: 0 });
        assert_eq!((v.level, v.estimate, v.me_level), (12000, vocab_test::to_heads(12000), 12000));
        let manual = upgrade_settings(&Vocab { level: 5000, follow: false, estimate: 9000, me_level: 0 });
        assert_eq!((manual.level, manual.follow, manual.estimate), (5000, false, vocab_test::to_heads(9000)));
    }
}
