use super::restore::{apply_pending, stage, take_result};
use super::*;
use crate::db::Db;

fn write(p: &Path, text: &str) {
    fs::create_dir_all(p.parent().unwrap()).unwrap();
    fs::write(p, text).unwrap();
}

/// 一个有东西的数据目录
fn filled(root: &Path, word: &str) {
    let db = Db::open(&root.join(DB)).unwrap();
    db.with_conn(|c| {
        c.execute("INSERT INTO word (lemma, created_at) VALUES (?1, 0)", [word])?;
        c.execute("INSERT INTO article (id, title, body, created_at, updated_at) VALUES (1, 'T', 'B', 0, 0)", [])?;
        let p = |s: &str| root.join(s).to_string_lossy().into_owned();
        c.execute(
            "INSERT INTO dict (id, name, kind, path, index_path, index_state, created_at) VALUES ('b', 'B', 'stardict', ?1, ?2, 'ready', 0), ('x', 'X', 'mdx', 'Z:\\d\\x.mdx', NULL, 'ready', 0)",
            [p("builtin/a.ifo"), p("index/b.fst")],
        )?;
        Ok(())
    })
    .unwrap();
    write(&root.join(SETTINGS), r#"{"activeProfile":"mine","general":{"backupDir":"D:\\old"}}"#);
    write(&root.join("books/aa.epub"), "book");
    write(&root.join("digests/aa-m-v1/part.json"), "{}");
    write(&root.join("index/big.fst"), "index");
    write(&root.join("logs/lens.log"), "log");
}

fn words(root: &Path) -> Vec<String> {
    let c = Connection::open(root.join(DB)).unwrap();
    let mut st = c.prepare("SELECT lemma FROM word ORDER BY lemma").unwrap();
    let v = st.query_map([], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect();
    v
}

fn names(file: &Path) -> Vec<String> {
    let z = ZipArchive::new(File::open(file).unwrap()).unwrap();
    let mut v: Vec<String> = z.file_names().map(|n| n.unwrap().into_owned()).collect();
    v.sort();
    v
}

fn full() -> Contents {
    Contents::Full { books: true, prefs: Some(serde_json::json!({ "lens.quote.paper": "\"rice\"" })) }
}

#[test]
fn moves_everything_to_another_computer() {
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    filled(a.path(), "keeper");
    // 软件开着（数据还在日志文件里）也要存得全
    let open = Db::open(&a.path().join(DB)).unwrap();
    open.with_conn(|c| Ok(c.execute("INSERT INTO word (lemma, created_at) VALUES ('late', 0)", [])?)).unwrap();
    let file = a.path().join("出门 带走.zip");
    let m = create(a.path(), &file, full()).unwrap();
    assert_eq!((m.counts.words, m.counts.texts, m.books), (2, 1, true));
    assert_eq!(names(&file), ["books/aa.epub", "digests/aa-m-v1/part.json", DB, MANIFEST, PREFS, SETTINGS]);
    assert!(!a.path().join("出门 带走.zip.part").exists());

    // 另一台：已经有自己的数据
    let root = b.path();
    drop(Db::open(&root.join(DB)).unwrap());
    write(&root.join(SETTINGS), r#"{"general":{"backupDir":"E:\\here","autoBackup":false}}"#);
    write(&root.join("books/bb.epub"), "other");
    write(&root.join("index/corpus.db"), "stale");
    assert_eq!(inspect(&file).unwrap(), m);
    stage(root, &file).unwrap();
    assert!(words(root).is_empty(), "重开之前不动现在的数据");
    assert!(apply_pending(root));

    assert_eq!(words(root), ["keeper", "late"]);
    let s: crate::settings::Settings = serde_json::from_str(&fs::read_to_string(root.join(SETTINGS)).unwrap()).unwrap();
    assert_eq!(s.active_profile, "mine");
    assert_eq!((s.general.backup_dir.as_str(), s.general.auto_backup), ("E:\\here", false), "备份位置跟着电脑走");
    assert_eq!(fs::read_to_string(root.join("books/aa.epub")).unwrap(), "book");
    assert!(root.join("books/bb.epub").exists(), "这台原有的书不删");
    assert!(root.join("digests/aa-m-v1/part.json").exists());
    assert!(!root.join("index/corpus.db").exists());
    // 旧数据目录里的词典路径换成这台的，别处的不动
    let c = Connection::open(root.join(DB)).unwrap();
    let path = |id: &str| c.query_row("SELECT path FROM dict WHERE id = ?1", [id], |r| r.get::<_, String>(0)).unwrap();
    assert!(Path::new(&path("b")).starts_with(root));
    assert_eq!(path("x"), "Z:\\d\\x.mdx");
    // 结果只取一次，临时的都收拾干净
    let r = take_result(root).unwrap();
    assert_eq!((r.created_at, r.error), (m.created_at, None));
    assert_eq!(r.prefs.unwrap()["lens.quote.paper"], "\"rice\"");
    assert!(take_result(root).is_none());
    assert!(!apply_pending(root));
    let left: Vec<String> = fs::read_dir(root).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| n.contains("restore") || n.contains("tmp")).collect();
    assert!(left.is_empty(), "{left:?}");
}

#[test]
fn a_restore_can_be_undone_with_the_copy_made_before_it() {
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    filled(a.path(), "wanted");
    filled(b.path(), "mine");
    let file = a.path().join("a.zip");
    create(a.path(), &file, full()).unwrap();
    for _ in 0..3 {
        stage(b.path(), &file).unwrap();
    }
    assert!(apply_pending(b.path()));
    assert_eq!(words(b.path()), ["wanted"]);
    let dir = auto::default_dir(b.path());
    let before: Vec<PathBuf> = fs::read_dir(&dir).unwrap().flatten().map(|e| e.path()).collect();
    assert_eq!(before.len(), 2, "「恢复前」只留两份");
    stage(b.path(), &before[0]).unwrap();
    assert!(before[0].exists());
    assert!(apply_pending(b.path()));
    assert_eq!(words(b.path()), ["mine"]);
}

#[test]
fn bad_files_are_refused_and_nothing_changes() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path().join("data");
    fs::create_dir_all(&root).unwrap();
    filled(&root, "safe");
    let good = d.path().join("good.zip");
    create(&root, &good, full()).unwrap();
    let bytes = fs::read(&good).unwrap();

    let make = |name: &str, entries: &[(&str, &[u8])]| {
        let p = d.path().join(name);
        let mut z = ZipWriter::new(File::create(&p).unwrap());
        for (n, b) in entries {
            z.start_file(*n, SimpleFileOptions::default()).unwrap();
            z.write_all(b).unwrap();
        }
        z.finish().unwrap();
        p
    };
    let manifest = |schema: i32, format: u32| {
        serde_json::to_vec(&serde_json::json!({ "app": "Lens", "format": format, "version": "9.9.9", "schema": schema, "createdAt": 0, "root": "", "books": false, "counts": {} })).unwrap()
    };
    let latest = migrations::latest_version();
    let cut = d.path().join("cut.zip");
    fs::write(&cut, &bytes[..bytes.len() / 2]).unwrap();
    // 中间坏了几个字节：目录还在，内容对不上校验码
    let mut flipped = bytes.clone();
    let at = flipped.windows(4).position(|w| w == b"book" ).unwrap();
    for b in &mut flipped[at + 8 + BOOKS.len()..at + 10 + BOOKS.len()] {
        *b ^= 0xff;
    }
    let flip = d.path().join("flip.zip");
    fs::write(&flip, flipped).unwrap();
    let text = d.path().join("a.txt");
    fs::write(&text, "hi").unwrap();

    let bad = [
        text,
        cut,
        flip,
        make("other.zip", &[("readme.txt", b"x")]),
        make("nodb.zip", &[(MANIFEST, &manifest(latest, 1))]),
        make("junk.zip", &[(MANIFEST, &manifest(latest, 1)), (DB, b"not a database")]),
        d.path().join("missing.zip"),
    ];
    for f in &bad {
        assert!(stage(&root, f).is_err(), "{}", f.display());
        assert!(!apply_pending(&root), "{}", f.display());
    }
    for newer in [make("newer.zip", &[(MANIFEST, &manifest(latest + 1, 1)), (DB, b"")]), make("format.zip", &[(MANIFEST, &manifest(1, 2)), (DB, b"")])] {
        let e = stage(&root, &newer).unwrap_err().to_string();
        assert!(e.contains("9.9.9"), "{e}");
    }
    assert_eq!(words(&root), ["safe"]);
}

#[test]
fn only_known_files_are_taken_out_of_the_archive() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path().join("data");
    fs::create_dir_all(&root).unwrap();
    filled(&root, "w");
    let good = d.path().join("good.zip");
    create(&root, &good, full()).unwrap();
    // 在好的备份里塞几个越界的名字
    let mut z = ZipWriter::new_append(fs::OpenOptions::new().read(true).write(true).open(&good).unwrap()).unwrap();
    for n in ["books/../../evil.txt", "../evil.txt", "books/c:evil.txt", "portable.txt", "backup.json"] {
        z.start_file(n, SimpleFileOptions::default()).unwrap();
        z.write_all(b"x").unwrap();
    }
    z.finish().unwrap();
    stage(&root, &good).unwrap();
    assert!(apply_pending(&root));
    assert!(!d.path().join("evil.txt").exists());
    assert!(!root.join("evil.txt").exists() && !root.join("portable.txt").exists() && !root.join("backup.json").exists());
}

#[test]
fn an_interrupted_swap_is_finished_next_time() {
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    filled(a.path(), "wanted");
    filled(b.path(), "mine");
    let file = a.path().join("a.zip");
    create(a.path(), &file, full()).unwrap();
    let root = b.path();
    // 断在：旧数据库已拿走，新的还没放进来
    stage(root, &file).unwrap();
    fs::create_dir_all(root.join("restore-old")).unwrap();
    fs::rename(root.join(DB), root.join("restore-old").join(DB)).unwrap();
    assert!(apply_pending(root));
    assert_eq!(words(root), ["wanted"]);
    // 断在：数据库换好了，设置还没换
    fs::write(root.join(SETTINGS), r#"{"activeProfile":"stale"}"#).unwrap();
    stage(root, &file).unwrap();
    fs::rename(root.join("restore-ready").join(DB), root.join(DB)).unwrap();
    assert!(apply_pending(root));
    assert_eq!(words(root), ["wanted"]);
    assert!(fs::read_to_string(root.join(SETTINGS)).unwrap().contains("mine"));
}

#[cfg(windows)]
#[test]
fn a_swap_that_cannot_finish_puts_everything_back() {
    use std::os::windows::fs::OpenOptionsExt;
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    filled(a.path(), "wanted");
    filled(b.path(), "mine");
    let file = a.path().join("a.zip");
    create(a.path(), &file, full()).unwrap();
    let root = b.path();
    stage(root, &file).unwrap();
    // 设置文件被别的程序占着：数据库已经换了，也要换回来
    let held = fs::OpenOptions::new().read(true).share_mode(1).open(root.join(SETTINGS)).unwrap();
    assert!(!apply_pending(root));
    drop(held);
    assert_eq!(words(root), ["mine"]);
    assert!(fs::read_to_string(root.join(SETTINGS)).unwrap().contains("mine"));
    assert!(take_result(root).unwrap().error.is_some());
    assert!(!apply_pending(root), "不反复重试");
}

#[test]
fn daily_copies_keep_a_week_and_leave_other_files_alone() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path();
    filled(root, "w");
    let dir = auto::default_dir(root);
    write(&dir.join("lens-v30-1.db"), "upgrade");
    write(&dir.join("lens-auto-2026-01-01-zzzz.zip"), "another computer");
    write(&dir.join("lens-auto-mine.zip"), "renamed by hand");
    for day in 1..=9 {
        assert!(auto::run_for(root, "", &format!("2026-12-{day:02}")).unwrap());
    }
    assert!(!auto::run_for(root, "", "2026-12-09").unwrap(), "一天只存一份");
    let tag = auto::state(root).tag;
    let mut have: Vec<String> = fs::read_dir(&dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    have.sort();
    let mut want: Vec<String> = (3..=9).map(|d| format!("lens-auto-2026-12-{d:02}-{tag}.zip")).collect();
    want.extend(["lens-auto-2026-01-01-zzzz.zip", "lens-auto-mine.zip", "lens-v30-1.db"].map(String::from));
    want.sort();
    assert_eq!(have, want);
    assert_eq!(names(&dir.join(format!("lens-auto-2026-12-09-{tag}.zip"))), ["digests/aa-m-v1/part.json", DB, MANIFEST, SETTINGS], "自动的不带书");
    // 数据突然空了：不存，留着以前的
    Db::open(&root.join(DB)).unwrap().with_conn(|c| Ok(c.execute_batch("DELETE FROM word; DELETE FROM article;")?)).unwrap();
    assert!(!auto::run_for(root, "", "2026-12-10").unwrap());
}

#[test]
fn an_unusable_folder_falls_back_and_says_so() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path().join("data");
    fs::create_dir_all(&root).unwrap();
    filled(&root, "w");
    // 选的「文件夹」其实是个文件
    let bad = d.path().join("gone");
    fs::write(&bad, "x").unwrap();
    assert!(auto::run_for(&root, &bad.to_string_lossy(), "2026-12-24").unwrap());
    let s = auto::state(&root);
    assert!(s.error.is_some() && s.last_auto && s.last_at > 0);
    assert!(auto::default_dir(&root).join(format!("lens-auto-2026-12-24-{}.zip", s.tag)).is_file());
    // 文件夹好了：补存一份，错误消掉
    fs::remove_file(&bad).unwrap();
    assert!(auto::run_for(&root, &bad.to_string_lossy(), "2026-12-24").unwrap());
    assert!(auto::state(&root).error.is_none());
}
