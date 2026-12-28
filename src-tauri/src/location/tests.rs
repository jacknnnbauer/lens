use std::sync::atomic::{AtomicBool, Ordering};

use super::transfer::{begin, clean, finish};
use super::*;
use crate::db::Db;

static GO: AtomicBool = AtomicBool::new(false);

struct Place {
    _dir: tempfile::TempDir,
    home: PathBuf,
    to: PathBuf,
}

fn write(p: &Path, text: &str) {
    fs::create_dir_all(p.parent().unwrap()).unwrap();
    fs::write(p, text).unwrap();
}

fn read(p: &Path) -> String {
    fs::read_to_string(p).unwrap_or_default()
}

/// 一个有东西的数据文件夹
fn filled(root: &Path, words: &[&str]) {
    fs::create_dir_all(root).unwrap();
    let db = Db::open(&root.join(DB)).unwrap();
    db.with_conn(|c| {
        for w in words {
            c.execute("INSERT INTO word (lemma, created_at) VALUES (?1, 0)", [w])?;
        }
        let p = |s: &str| root.join(s).to_string_lossy().into_owned();
        c.execute(
            "INSERT INTO dict (id, name, kind, path, index_path, index_state, created_at) VALUES
             ('b', 'B', 'stardict', ?1, ?2, 'ready', 0), ('x', 'X', 'mdx', 'Z:\\d\\x.mdx', ?3, 'ready', 0), ('w', 'W', 'online', NULL, NULL, 'ready', 0)",
            [p("builtin/a.ifo"), p("index/b.fst"), p("index/x.fst")],
        )?;
        Ok(())
    })
    .unwrap();
    write(&root.join("settings.json"), "{}");
    write(&root.join("builtin/a.ifo"), "ifo");
    write(&root.join("index/b.fst"), "bbbb");
    write(&root.join("index/x.fst"), "xxxx");
    write(&root.join("index/corpus.db"), "corpus");
    write(&root.join("books/aa.epub"), "book");
    write(&root.join("digests/aa-m/part.json"), "{}");
    write(&root.join("logs/lens.log"), "log");
}

fn place(words: &[&str]) -> Place {
    let dir = tempfile::tempdir().unwrap();
    let (home, to) = (dir.path().join("漫游 数据").join("Lens"), dir.path().join("D 盘").join("LensData"));
    filled(&home, words);
    fs::create_dir_all(to.parent().unwrap()).unwrap();
    Place { _dir: dir, home, to }
}

fn paths(root: &Path) -> Vec<(Option<String>, Option<String>)> {
    let c = Connection::open(root.join(DB)).unwrap();
    let mut q = c.prepare("SELECT path, index_path FROM dict ORDER BY id").unwrap();
    let rows = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
    rows.map(|r| r.unwrap()).collect()
}

fn words(root: &Path) -> i64 {
    backup::check_db(&root.join(DB)).unwrap().1.words
}

fn nothing() -> impl FnMut(u64, u64) {
    |_, _| {}
}

#[test]
fn moving_takes_everything_and_leaves_the_rest() {
    let p = place(&["light"]);
    write(&p.home.join("mine.txt"), "用户自己的");
    let mut last = (0, 0);
    assert!(begin(&p.home, &p.home, &p.to, Some(serde_json::json!({"lens.a": "1"})), &GO, &mut |n, all| last = (n, all)).unwrap());
    assert!(last.1 > 0 && last.0 == last.1);
    // 重新打开之前位置没变，也还没算搬好
    assert_eq!(pointer(&p.home), None);
    assert!(existing(&p.to).is_none());

    // 两步之间又查了词、改了设置、删了一本书、加了一本
    {
        let db = Db::open(&p.home.join(DB)).unwrap();
        db.with_conn(|c| Ok(c.execute("INSERT INTO word (lemma, created_at) VALUES ('late', 0)", [])?)).unwrap();
    }
    write(&p.home.join("settings.json"), "[]");
    fs::remove_file(p.home.join("books/aa.epub")).unwrap();
    write(&p.home.join("books/bb.epub"), "new");

    assert_eq!(finish(&p.home, &p.home), Some(p.to.clone()));
    assert_eq!(pointer(&p.home), Some(p.to.clone()));
    assert_eq!(words(&p.to), 2);
    assert_eq!(read(&p.to.join("settings.json")), "[]");
    assert!(!p.to.join("books/aa.epub").exists());
    assert_eq!(read(&p.to.join("books/bb.epub")), "new");
    assert_eq!(read(&p.to.join("index/corpus.db")), "corpus");
    assert!(!p.to.join("logs").exists());
    // 索引、内置词典的路径跟着改；词典原文件、在线词典不动
    let at = |s: &str| Some(p.to.join(s).to_string_lossy().into_owned());
    assert_eq!(paths(&p.to), vec![(at("builtin/a.ifo"), at("index/b.fst")), (None, None), (Some("Z:\\d\\x.mdx".into()), at("index/x.fst"))]);
    let result = take_result(&p.to).unwrap();
    assert_eq!((result.error, result.used, result.prefs), (None, false, Some(serde_json::json!({"lens.a": "1"}))));
    assert!(take_result(&p.to).is_none());

    // 旧的在清理之前还在，清理后只剩不是我们搬走的
    assert_eq!(words(&p.home), 2);
    assert!(clean(&p.home, &p.to).unwrap() > 0);
    let mut left: Vec<String> = fs::read_dir(&p.home).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    left.sort();
    assert_eq!(left, ["data-location.txt", "logs", "mine.txt"]);
    assert!(clean(&p.home, &p.to).is_none());
    assert_eq!(words(&p.to), 2);
}

#[test]
fn words_still_in_the_log_come_along() {
    let p = place(&["light"]);
    assert!(begin(&p.home, &p.home, &p.to, None, &GO, &mut nothing()).unwrap());
    // 上一个进程被强行结束：最后几条还在 -wal 里
    let kept = p.home.with_file_name("killed");
    fs::create_dir_all(&kept).unwrap();
    {
        let c = Connection::open(p.home.join(DB)).unwrap();
        c.execute("INSERT INTO word (lemma, created_at) VALUES ('late', 0)", []).unwrap();
        for n in [DB, "lens.db-wal"] {
            fs::copy(p.home.join(n), kept.join(n)).unwrap();
        }
    }
    for n in [DB, "lens.db-wal"] {
        fs::copy(kept.join(n), p.home.join(n)).unwrap();
    }
    assert!(fs::metadata(p.home.join("lens.db-wal")).unwrap().len() > 0);
    assert!(finish(&p.home, &p.home).is_some());
    assert_eq!(words(&p.to), 2);
}

#[test]
fn moving_back_to_the_default_place() {
    let p = place(&["light"]);
    begin(&p.home, &p.home, &p.to, None, &GO, &mut nothing()).unwrap();
    finish(&p.home, &p.home).unwrap();
    // 旧的还没清理就搬回去
    write(&p.to.join("webview/x"), "cache");
    fs::remove_file(p.home.join(DB)).unwrap();
    assert!(begin(&p.home, &p.to, &p.home, None, &GO, &mut nothing()).unwrap());
    assert_eq!(finish(&p.home, &p.to), Some(p.home.clone()));
    assert_eq!(pointer(&p.home), None);
    assert_eq!(words(&p.home), 1);
    assert_eq!(paths(&p.home)[0].1, Some(p.home.join("index/b.fst").to_string_lossy().into_owned()));
    clean(&p.home, &p.home).unwrap();
    assert!(!p.to.exists());
    assert_eq!(words(&p.home), 1);
    assert_eq!(read(&p.home.join("books/aa.epub")), "book");
}

#[test]
fn cancelling_leaves_no_trace() {
    let p = place(&["light"]);
    let stop = AtomicBool::new(false);
    let done = begin(&p.home, &p.home, &p.to, None, &stop, &mut |n, _| stop.store(n > 0, Ordering::Relaxed)).unwrap();
    assert!(!done && !p.to.exists());
    assert_eq!(finish(&p.home, &p.home), None);
    assert!(take_result(&p.home).is_none());
    assert_eq!(words(&p.home), 1);

    // 用户自己建的空文件夹留着
    fs::create_dir_all(&p.to).unwrap();
    let stop = AtomicBool::new(true);
    assert!(!begin(&p.home, &p.home, &p.to, None, &stop, &mut nothing()).unwrap());
    assert_eq!(fs::read_dir(&p.to).unwrap().count(), 0);
}

#[test]
fn a_crash_while_copying_is_cleaned_up_next_time() {
    let p = place(&["light"]);
    begin(&p.home, &p.home, &p.to, None, &GO, &mut nothing()).unwrap();
    let file = p.home.join("data-move.json");
    let text = read(&file).replace("\"ready\":true", "\"ready\":false");
    fs::write(&file, text).unwrap();
    assert_eq!(finish(&p.home, &p.home), None);
    assert!(!p.to.exists() && !file.exists());
    assert!(take_result(&p.home).is_none());
    assert_eq!(words(&p.home), 1);
}

#[test]
fn a_crash_in_the_second_step_is_picked_up_again() {
    let p = place(&["light"]);
    begin(&p.home, &p.home, &p.to, None, &GO, &mut nothing()).unwrap();
    // 数据库只写了一半
    fs::write(p.to.join(DB), "half").unwrap();
    assert!(finish(&p.home, &p.home).is_some());
    assert_eq!(words(&p.to), 1);
}

#[test]
fn a_failed_second_step_keeps_the_old_place() {
    let p = place(&["light"]);
    begin(&p.home, &p.home, &p.to, None, &GO, &mut nothing()).unwrap();
    // 盘被拔掉了
    fs::remove_dir_all(&p.to).unwrap();
    assert_eq!(finish(&p.home, &p.home), None);
    assert_eq!(pointer(&p.home), None);
    assert!(take_result(&p.home).unwrap().error.is_some());
    assert_eq!(words(&p.home), 1);
    // 不会每次打开都再试一遍
    assert_eq!(finish(&p.home, &p.home), None);
    assert!(take_result(&p.home).is_none());
}

#[test]
fn a_damaged_copy_is_not_used() {
    let p = place(&["light"]);
    begin(&p.home, &p.home, &p.to, None, &GO, &mut nothing()).unwrap();
    // 复制来的文件被占住、改不动：第二步写不进去
    fs::create_dir_all(p.to.join(DB)).unwrap();
    assert_eq!(finish(&p.home, &p.home), None);
    assert!(take_result(&p.home).unwrap().error.is_some());
    assert_eq!((pointer(&p.home), words(&p.home)), (None, 1));
}

#[test]
fn going_back_before_cleaning_keeps_the_old_data() {
    let p = place(&["light"]);
    begin(&p.home, &p.home, &p.to, None, &GO, &mut nothing()).unwrap();
    finish(&p.home, &p.home).unwrap();
    // 新位置的盘不见了，临时用默认位置；之后盘又接上
    assert_eq!(finish(&p.home, &p.home), None);
    assert!(clean(&p.home, &p.to).is_none());
    assert_eq!(words(&p.home), 1);
}

#[test]
fn files_changed_after_the_move_are_kept() {
    let p = place(&["light"]);
    begin(&p.home, &p.home, &p.to, None, &GO, &mut nothing()).unwrap();
    finish(&p.home, &p.home).unwrap();
    write(&p.home.join("books/aa.epub"), "a longer book");
    clean(&p.home, &p.to).unwrap();
    assert_eq!(read(&p.home.join("books/aa.epub")), "a longer book");
    assert!(!p.home.join(DB).exists());
}

#[test]
fn an_empty_folder_is_used_as_is_and_a_busy_one_gets_a_subfolder() {
    let p = place(&["light"]);
    let look = |chosen: &Path| plan(&p.home, &p.home, None, chosen, Counts::default());
    fs::create_dir_all(&p.to).unwrap();
    match look(&p.to).unwrap() {
        Plan::Move { dir, bytes, replaces, .. } => assert!(dir == p.to && bytes > 0 && !replaces),
        other => panic!("{other:?}"),
    }
    write(&p.to.join("photo.jpg"), "x");
    match look(&p.to).unwrap() {
        Plan::Move { dir, .. } => assert_eq!(dir, p.to.join("LensData")),
        other => panic!("{other:?}"),
    }
    // 只是看看，什么都没建
    assert_eq!(fs::read_dir(&p.to).unwrap().count(), 1);
    write(&p.to.join("LensData/other.txt"), "x");
    assert!(look(&p.to).is_err());
}

#[test]
fn existing_data_is_offered_not_overwritten() {
    let p = place(&[]);
    filled(&p.to, &["a", "b"]);
    let look = |chosen: &Path| plan(&p.home, &p.home, None, chosen, Counts::default());
    // 选它自己、选它外面那一层都认得
    for chosen in [p.to.as_path(), p.to.parent().unwrap()] {
        match look(chosen).unwrap() {
            Plan::Use { dir, there, .. } => assert!(dir == p.to && there.words == 2),
            other => panic!("{other:?}"),
        }
    }
    switch(&p.home, &p.to).unwrap();
    assert_eq!(pointer(&p.home), Some(p.to.clone()));
    assert!(take_result(&p.to).unwrap().used);
    assert!(p.home.join(DB).is_file());

    // 默认位置那份从没用过：搬回去时可以换掉
    match plan(&p.home, &p.to, None, &p.home, Counts::default()).unwrap() {
        Plan::Move { dir, replaces, .. } => assert!(dir == p.home && replaces),
        other => panic!("{other:?}"),
    }
    let db = Db::open(&p.home.join(DB)).unwrap();
    db.with_conn(|c| Ok(c.execute("INSERT INTO word (lemma, created_at) VALUES ('mine', 0)", [])?)).unwrap();
    drop(db);
    assert!(matches!(plan(&p.home, &p.to, None, &p.home, Counts::default()).unwrap(), Plan::Use { .. }));
}

#[test]
fn a_portable_folder_can_be_taken_over() {
    let p = place(&[]);
    let app = p.to.with_file_name("Lens 便携版");
    filled(&app.join("data"), &["a"]);
    assert!(existing(&app).is_none());
    write(&app.join("portable.txt"), "");
    assert_eq!(existing(&app), Some(app.join("data")));
}

#[test]
fn unsuitable_folders_are_refused() {
    let p = place(&["light"]);
    let look = |chosen: &Path, exe: Option<&Path>| plan(&p.home, &p.home, exe, chosen, Counts::default());
    let app = p.to.with_file_name("app");
    fs::create_dir_all(app.join("sub")).unwrap();
    assert!(look(&app.join("sub"), Some(&app)).is_err());
    assert!(look(&p.home, None).is_err());
    assert!(look(&p.home.join("books"), None).is_err());
    assert!(look(&p.to.join("nowhere"), None).is_err());
    assert!(look(Path::new(r"\\server\share\x"), None).is_err());
    // 另一个 Lens 正开着它
    filled(&p.to, &["a"]);
    let held = try_hold(&p.to).unwrap();
    assert!(look(&p.to, None).is_err());
    drop(held);
    assert!(look(&p.to, None).is_ok());
    // 更新的 Lens 存的
    Connection::open(p.to.join(DB)).unwrap().pragma_update(None, "user_version", 9999).unwrap();
    assert!(look(&p.to, None).is_err());
}

#[test]
fn data_copied_from_elsewhere_finds_its_own_index() {
    let p = place(&["light"]);
    // 直接在资源管理器里复制过去，或者换了盘符
    begin(&p.home, &p.home, &p.to, None, &GO, &mut nothing()).unwrap();
    fs::copy(p.home.join(DB), p.to.join(DB)).unwrap();
    assert_eq!(rebase(&p.to).unwrap(), 2);
    let at = |s: &str| Some(p.to.join(s).to_string_lossy().into_owned());
    assert_eq!(paths(&p.to)[0], (at("builtin/a.ifo"), at("index/b.fst")));
    assert_eq!(rebase(&p.to).unwrap(), 0);
}

#[test]
fn synced_folders_are_noticed() {
    assert!(synced(Path::new(r"Q:\Dropbox\Lens")));
    assert!(!synced(Path::new(r"Q:\Data\Lens")));
}

#[test]
fn the_record_survives_notepad() {
    let p = place(&[]);
    fs::write(p.home.join(POINTER), "\u{feff}D:\\我的 数据\\LensData\r\n").unwrap();
    assert_eq!(pointer(&p.home), Some(PathBuf::from(r"D:\我的 数据\LensData")));
    assert_eq!(language(&p.home), None);
    point_to(&p.home, &p.to).unwrap();
    assert_eq!((pointer(&p.home), language(&p.home)), (Some(p.to.clone()), Some("zh")));
    fs::write(p.home.join(POINTER), "LensData").unwrap();
    assert_eq!(pointer(&p.home), None);
    point_to(&p.home, &p.home).unwrap();
    assert!(!p.home.join(POINTER).exists());
}

#[test]
fn a_system_without_file_locks_counts_as_held() {
    use std::fs::TryLockError;
    use std::io::ErrorKind;
    assert!(held(Ok(())));
    assert!(held(Err(TryLockError::Error(ErrorKind::Unsupported.into()))));
    assert!(!held(Err(TryLockError::WouldBlock)));
    assert!(!held(Err(TryLockError::Error(ErrorKind::PermissionDenied.into()))));
}
