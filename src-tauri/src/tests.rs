use crate::{
    explorer,
    history::{AUTO_LIMIT, History},
    selection, store, watch,
};
use anyhow::Result;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::mpsc,
    time::Duration,
};
use tempfile::{TempDir, tempdir};

struct Lab {
    dir: TempDir,
    root: PathBuf,
    h: History,
}

impl Lab {
    fn new() -> Result<Self> {
        let dir = tempdir()?;
        let root = dir.path().join("Music & vidéo 世界");
        fs::create_dir(&root)?;
        let h = History::open(&dir.path().join("db"))?;
        Ok(Self { dir, root, h })
    }
    fn write(&self, name: &str, data: impl AsRef<[u8]>) -> Result<()> {
        let p = self.root.join(name);
        fs::create_dir_all(p.parent().unwrap())?;
        fs::write(p, data)?;
        Ok(())
    }
    fn begin(&mut self) -> Result<i64> {
        self.h.start(&self.root, "Original", true)
    }
    fn objects(&self) -> Result<(u64, u64)> {
        Ok(self.h.db.query_row(
            "SELECT count(*),coalesce(sum(length(data)),0) FROM objects",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?)
    }
    fn check(&self) -> Result<()> {
        assert_eq!(
            self.h
                .db
                .query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))?,
            "ok"
        );
        assert_eq!(
            self.h
                .db
                .query_row("SELECT count(*) FROM objects WHERE refs<1", [], |r| r
                    .get::<_, i64>(0))?,
            0
        );
        Ok(())
    }
}

#[test]
fn inserted_bytes_reuse_large_file_chunks_across_names_and_branches() -> Result<()> {
    let mut lab = Lab::new()?;
    let mut data = vec![0; 16 * 1024 * 1024];
    blake3::Hasher::new()
        .update(b"reproducible test input")
        .finalize_xof()
        .fill(&mut data);
    lab.write("mix.wav", &data)?;
    let f = lab.begin()?;
    let original = lab.h.head(f, "Main")?;
    let unique = lab.objects()?;
    let db1 = lab.h.overview(f)?.storage;
    let id = lab.h.save(f, "Unchanged", "manual", None)?;
    lab.h.fork(f, id, "New mix")?;
    assert_eq!(unique, lab.objects()?);
    let db2 = lab.h.overview(f)?.storage;
    lab.write("copy.wav", &data)?;
    lab.h.save(f, "Copy", "manual", None)?;
    assert!(lab.objects()?.1 - unique.1 < 4096);
    let db3 = lab.h.overview(f)?.storage;
    data.splice(1024..1024, b"inserted frame".iter().copied());
    lab.write("mix.wav", &data)?;
    let changed = lab.h.save(f, "Cut", "manual", None)?;
    let db4 = lab.h.overview(f)?.storage;
    println!(
        "16 MiB fixture, database bytes: first={db1}, unchanged + branch={db2}, duplicate={db3}, insert={db4}, delta={}",
        db4 - db3
    );
    assert!(db4 - db3 < 2 * 1024 * 1024);
    lab.h.checkout(f, original, None, None)?;
    assert!(!lab.root.join("copy.wav").exists());
    lab.h.checkout(f, changed, None, None)?;
    assert_eq!(fs::read(lab.root.join("mix.wav"))?, data);
    lab.check()
}

#[test]
fn edited_deleted_empty_and_new_files_survive_reopen_and_restore() -> Result<()> {
    let mut lab = Lab::new()?;
    lab.write("章节/one.txt", "text 🏕")?;
    lab.write("old.dat", [0, 2, 9, 3])?;
    lab.write("empty", "")?;
    fs::create_dir(lab.root.join("unused"))?;
    let folder = lab.begin()?;
    let first = lab.h.head(folder, "Main")?;
    lab.write("章节/one.txt", "some edits")?;
    fs::remove_file(lab.root.join("old.dat"))?;
    fs::remove_dir(lab.root.join("unused"))?;
    lab.write("new.png", b"\x89PNG\r\n\x1a\nbytes")?;
    let second = lab.h.save(folder, "Updates", "manual", None)?;
    lab.h = History::open(&lab.dir.path().join("db"))?;
    let diff = lab.h.compare(folder, second, Some(first))?;
    let status = |name: &str| diff.iter().find(|r| r.path == name).unwrap().status;
    assert_eq!(status("章节/one.txt"), "edited");
    assert_eq!(status("old.dat"), "removed");
    assert_eq!(status("new.png"), "added");
    assert_eq!(status("empty"), "same");
    assert_eq!(lab.h.preview(folder, first, "章节/one.txt")?.data, "text 🏕");
    assert_eq!(lab.h.preview(folder, first, "old.dat")?.format, "binary");
    assert_eq!(lab.h.preview(folder, second, "new.png")?.format, "image");
    lab.h.checkout(folder, first, Some("old.dat"), None)?;
    assert_eq!(fs::read(lab.root.join("old.dat"))?, [0, 2, 9, 3]);
    assert_eq!(
        fs::read_to_string(lab.root.join("章节/one.txt"))?,
        "some edits"
    );
    lab.write("unsaved", "important")?;
    lab.h.checkout(folder, first, None, None)?;
    assert!(!lab.root.join("unsaved").exists());
    assert!(lab.root.join("unused").is_dir());
    assert_eq!(fs::read_to_string(lab.root.join("章节/one.txt"))?, "text 🏕");
    let state = lab.h.overview(folder)?;
    let safety = state.versions.iter().find(|v| v.kind == "safety").unwrap();
    lab.h.checkout(folder, safety.id, None, None)?;
    assert_eq!(fs::read_to_string(lab.root.join("unsaved"))?, "important");
    lab.check()
}

#[test]
fn switch_preserves_unsaved_changes_and_does_not_duplicate_a_branch() -> Result<()> {
    let mut lab = Lab::new()?;
    lab.write("file", "v1")?;
    let f = lab.begin()?;
    let orig = lab.h.head(f, "Main")?;
    lab.h.fork(f, orig, "Try")?;
    assert!(lab.h.fork(f, orig, "try").is_err());
    lab.write("file", "work on main")?;
    let branch = lab.h.head(f, "Try")?;
    lab.h.checkout(f, branch, None, Some("Try"))?;
    assert_eq!(lab.h.folder(f)?.active, "Try");
    assert_eq!(fs::read_to_string(lab.root.join("file"))?, "v1");
    lab.write("file", "work on try")?;
    lab.h
        .checkout(f, lab.h.head(f, "Main")?, None, Some("Main"))?;
    assert_eq!(fs::read_to_string(lab.root.join("file"))?, "work on main");
    assert_eq!(
        lab.h.preview(f, lab.h.head(f, "Try")?, "file")?.data,
        "work on try"
    );
    assert!(lab.h.forget(f, Some("MAIN")).is_err());
    lab.h.forget(f, Some("Try"))?;
    assert_eq!(lab.h.preview(f, orig, "file")?.data, "v1");
    lab.check()
}

#[test]
fn auto_retention_and_garbage_collection_preserve_named_data() -> Result<()> {
    let mut lab = Lab::new()?;
    lab.write("nested/file", "start")?;
    let f = lab.begin()?;
    let initial = lab.h.head(f, "Main")?;
    assert_eq!(initial, lab.h.save(f, "Same", "auto", None)?);
    for n in 0..AUTO_LIMIT + 8 {
        lab.write("nested/file", format!("edit {n}"))?;
        let id = lab.h.save(f, "Automatic save", "auto", None)?;
        if n == 1 {
            lab.h.rename(f, id, "Keep this")?;
        }
    }
    let state = lab.h.overview(f)?;
    assert_eq!(state.versions.len(), AUTO_LIMIT + 2);
    assert_eq!(state.versions[AUTO_LIMIT].label, "Keep this");
    assert_eq!(lab.h.preview(f, initial, "nested/file")?.data, "start");
    assert!(lab.h.delete(f, lab.h.head(f, "Main")?).is_err());
    lab.h.delete(f, initial)?;
    lab.check()?;
    lab.h.forget(f, None)?;
    assert_eq!(lab.objects()?, (0, 0));
    assert!(lab.root.join("nested/file").exists());
    Ok(())
}

#[test]
fn damaged_chunk_aborts_before_replacing_files() -> Result<()> {
    let mut lab = Lab::new()?;
    lab.write("file", "first")?;
    let f = lab.begin()?;
    let initial = lab.h.head(f, "Main")?;
    lab.write("file", "second")?;
    lab.write("extra", "preserve me")?;
    lab.h
        .db
        .execute("UPDATE objects SET data=zeroblob(len) WHERE dir=0", [])?;
    assert!(lab.h.verify(f).is_err());
    assert!(lab.h.checkout(f, initial, None, None).is_err());
    assert_eq!(fs::read_to_string(lab.root.join("file"))?, "second");
    assert!(lab.root.join("extra").exists());
    Ok(())
}

#[test]
fn disconnected_folder_can_be_exported_and_never_overwrites_a_copy() -> Result<()> {
    let mut lab = Lab::new()?;
    lab.write("dir/note", "hello")?;
    let f = lab.begin()?;
    let id = lab.h.head(f, "Main")?;
    fs::rename(&lab.root, lab.dir.path().join("moved"))?;
    assert!(lab.h.checkout(f, id, None, None).is_err());
    let copy = lab.h.export(f, id, lab.dir.path())?;
    assert_eq!(fs::read_to_string(copy.join("dir/note"))?, "hello");
    assert!(lab.h.export(f, id, lab.dir.path()).is_err());
    Ok(())
}

#[test]
fn cannot_restore_foreign_version_escape_folder_or_store_history_in_itself() -> Result<()> {
    let mut lab = Lab::new()?;
    lab.write("folder/text", "ok")?;
    let f = lab.begin()?;
    let id = lab.h.head(f, "Main")?;
    for name in [
        ".",
        "..",
        "..\\test",
        "file:stream",
        "/file",
        "name.",
        "name ",
    ] {
        assert!(store::check_name(name).is_err());
    }
    assert!(lab.h.start(lab.dir.path(), "bad", true).is_err());
    assert!(lab.h.start(&lab.root.join("folder"), "bad", true).is_err());
    assert!(lab.h.checkout(f, id, Some("../escape"), None).is_err());
    assert!(lab.h.checkout(f + 1, id, None, None).is_err());
    assert!(lab.h.export(f, id, &lab.root).is_err());
    assert_eq!(lab.h.overview(f)?.versions.len(), 1);
    Ok(())
}

#[test]
fn file_and_directory_can_exchange_names_during_full_recovery() -> Result<()> {
    let mut lab = Lab::new()?;
    lab.write("example", "single")?;
    let f = lab.begin()?;
    let id = lab.h.head(f, "Main")?;
    fs::remove_file(lab.root.join("example"))?;
    lab.write("example/nested/data", "nested")?;
    let next = lab.h.save(f, "Nested", "manual", None)?;
    assert!(lab.h.checkout(f, id, Some("example"), None).is_err());
    lab.h.checkout(f, id, None, None)?;
    assert_eq!(fs::read_to_string(lab.root.join("example"))?, "single");
    lab.h.checkout(f, next, None, None)?;
    assert_eq!(
        fs::read_to_string(lab.root.join("example/nested/data"))?,
        "nested"
    );
    lab.check()
}

#[test]
fn failed_snapshot_rolls_back_data_and_metadata() -> Result<()> {
    let mut lab = Lab::new()?;
    lab.write("a", "original")?;
    let f = lab.begin()?;
    let usage = lab.objects()?;
    lab.write("a", "changed")?;
    lab.h.db.execute_batch("CREATE TRIGGER fail BEFORE INSERT ON versions BEGIN SELECT RAISE(ABORT,'simulated disk error'); END;")?;
    assert!(lab.h.save(f, "Broken", "manual", None).is_err());
    assert_eq!(lab.objects()?, usage);
    assert_eq!(lab.h.overview(f)?.versions.len(), 1);
    lab.check()
}

#[test]
fn failed_checkout_rolls_back_all_working_files() -> Result<()> {
    let mut lab = Lab::new()?;
    lab.write("a", "initial")?;
    lab.write("removed/note", "old")?;
    let f = lab.begin()?;
    let id = lab.h.head(f, "Main")?;
    fs::remove_file(lab.root.join("removed/note"))?;
    fs::remove_dir(lab.root.join("removed"))?;
    lab.write("a", "new")?;
    lab.write("new/extra", "keep")?;
    lab.h.db.execute_batch("CREATE TRIGGER fail BEFORE INSERT ON versions WHEN NEW.kind='restore' BEGIN SELECT RAISE(ABORT,'simulated disk error'); END;")?;
    let result = lab.h.checkout(f, id, None, None);
    assert!(format!("{:#}", result.unwrap_err()).contains("rolled back"));
    assert_eq!(fs::read_to_string(lab.root.join("a"))?, "new");
    assert!(!lab.root.join("removed").exists());
    assert_eq!(fs::read_to_string(lab.root.join("new/extra"))?, "keep");
    lab.check()
}

#[test]
fn watched_edit_in_nested_folder_notifies_and_reuses_unchanged_files() -> Result<()> {
    let mut lab = Lab::new()?;
    lab.write("child/note.txt", "draft")?;
    let f = lab.begin()?;
    let (tx, rx) = mpsc::channel();
    let _watcher = watch::observe(tx, f, &lab.root)?;
    lab.write("child/note.txt", "final")?;
    let mut paths = std::collections::HashSet::new();
    for _ in 0..6 {
        if let watch::Message::Change(folder, Ok(event)) =
            rx.recv_timeout(Duration::from_secs(5))?
        {
            assert_eq!(folder, f);
            paths.extend(event.paths);
            if paths.contains(&lab.root.join("child/note.txt")) {
                break;
            }
        }
    }
    assert!(paths.contains(&lab.root.join("child/note.txt")));
    let id = lab.h.save(f, "Automatic save", "auto", Some(&paths))?;
    assert_eq!(lab.h.preview(f, id, "child/note.txt")?.data, "final");
    lab.h.set_automatic(f, false)?;
    assert!(
        lab.h
            .save(f, "Automatic save", "auto", Some(&paths))
            .is_err()
    );
    Ok(())
}

#[test]
fn explorer_quotes_both_paths_and_selects_the_folder() -> Result<()> {
    let lab = Lab::new()?;
    let exe = r"C:\Program Files\Checkpoint\Checkpoint.exe";
    assert_eq!(
        explorer::command(exe, "%1"),
        r#""C:\Program Files\Checkpoint\Checkpoint.exe" --versions "%1""#
    );
    let args = [
        exe.to_string(),
        "--versions".to_string(),
        lab.root.to_string_lossy().to_string(),
    ];
    assert_eq!(
        Path::new(&selection(&args).unwrap().path),
        store::canonical(&lab.root)?
    );
    let mut request = args.to_vec();
    request[1] = "--restore-version".into();
    assert!(selection(&request).is_none());
    request.push("19".into());
    assert_eq!(selection(&request).unwrap().version, Some(19));
    Ok(())
}

#[test]
fn busy_day_retains_the_last_save_from_yesterday() -> Result<()> {
    let mut lab = Lab::new()?;
    let f = lab.begin()?;
    lab.write("draft", "yesterday")?;
    let yesterday = lab.h.save(f, "Automatic save", "auto", None)?;
    lab.h.db.execute("UPDATE versions SET stamp=unixepoch('now','localtime','start of day','-12 hours','utc')*1000 WHERE id=?",[yesterday])?;
    for n in 0..AUTO_LIMIT + 2 {
        lab.write("draft", n.to_string())?;
        lab.h.save(f, "Automatic save", "auto", None)?;
    }
    assert_eq!(lab.h.preview(f, yesterday, "draft")?.data, "yesterday");
    assert_eq!(lab.h.overview(f)?.versions.len(), AUTO_LIMIT + 2);
    lab.check()
}

#[test]
fn restore_plan_is_read_only_and_rejects_a_stale_confirmation() -> Result<()> {
    let mut lab = Lab::new()?;
    lab.write("report.txt", "day one")?;
    lab.write("notes/source.txt", "original")?;
    let f = lab.begin()?;
    let id = lab.h.head(f, "Main")?;
    fs::remove_file(lab.root.join("notes/source.txt"))?;
    fs::remove_dir(lab.root.join("notes"))?;
    lab.write("report.txt", "day two")?;
    lab.write("new.txt", "after")?;
    let before = lab.objects()?;
    let plan = lab.h.impact(f, id)?;
    assert_eq!(plan.folders, 1);
    assert_eq!(plan.changes.len(), 3);
    for (path, status) in [
        ("report.txt", "edited"),
        ("notes/source.txt", "added"),
        ("new.txt", "removed"),
    ] {
        assert!(
            plan.changes
                .iter()
                .any(|r| r.path == path && r.status == status)
        );
    }
    assert_eq!(lab.objects()?, before);
    assert_eq!(lab.h.verify(f)?, 1);
    lab.write("report.txt", "day six")?;
    let failure = lab
        .h
        .checkout_checked(f, id, None, None, Some(plan.fingerprint))
        .unwrap_err();
    assert!(failure.to_string().contains("Files changed"));
    assert_eq!(fs::read_to_string(lab.root.join("report.txt"))?, "day six");
    assert!(lab.root.join("new.txt").is_file());
    let new_plan = lab.h.impact(f, id)?;
    lab.h
        .checkout_checked(f, id, None, None, Some(new_plan.fingerprint))?;
    assert!(lab.h.impact(f, id)?.changes.is_empty());
    assert_eq!(
        fs::read_to_string(lab.root.join("notes/source.txt"))?,
        "original"
    );
    lab.check()
}

#[test]
fn find_deleted_paper_across_versions_and_copy_without_overwriting() -> Result<()> {
    let mut lab = Lab::new()?;
    lab.write("班/Final.docx", b"draft")?;
    let f = lab.begin()?;
    let first = lab.h.head(f, "Main")?;
    lab.write("班/Final.docx", b"edited")?;
    lab.h.save(f, "Final", "manual", None)?;
    lab.write("extra", "separate")?;
    let latest = lab.h.save(f, "Other file", "manual", None)?;
    fs::remove_file(lab.root.join("班/Final.docx"))?;
    lab.h.save(f, "Lost", "manual", None)?;
    let files = lab.h.find_files(f, "Main")?;
    let file = &files[0];
    assert!(file.missing);
    assert_eq!(file.path, "班/Final.docx");
    assert_eq!(file.revisions, [(latest, 6), (first, 5)]);
    let a = lab.h.copy_file(f, first, &file.path, lab.dir.path())?;
    let b = lab.h.copy_file(f, latest, &file.path, lab.dir.path())?;
    assert_ne!(a, b);
    assert_eq!(fs::read(a)?, b"draft");
    assert_eq!(fs::read(b)?, b"edited");
    assert!(!lab.root.join(&file.path).exists());
    lab.h.checkout(f, first, Some(&file.path), None)?;
    assert_eq!(fs::read(lab.root.join(&file.path))?, b"draft");
    assert_eq!(fs::read(lab.root.join("extra"))?, b"separate");
    assert!(lab.h.verify(f)? >= 4);
    lab.check()
}

#[test]
fn corrupted_shared_bytes_do_not_pass_as_a_fresh_save() -> Result<()> {
    let mut lab = Lab::new()?;
    lab.write("paper.docx", b"precious")?;
    let f = lab.begin()?;
    let original = lab.h.head(f, "Main")?;
    lab.h
        .db
        .execute("UPDATE objects SET data=zeroblob(len) WHERE dir=0", [])?;
    assert!(lab.h.save(f, "Another", "manual", None).is_err());
    assert_eq!(lab.h.head(f, "Main")?, original);
    assert!(
        lab.h
            .copy_file(f, original, "paper.docx", lab.dir.path())
            .is_err()
    );
    assert!(!lab.dir.path().join("paper (recovered).docx").exists());
    assert_eq!(fs::read(lab.root.join("paper.docx"))?, b"precious");
    Ok(())
}

#[cfg(windows)]
#[test]
fn locked_working_file_prevents_overwrite_and_partial_save() -> Result<()> {
    use std::os::windows::fs::OpenOptionsExt;
    let mut lab = Lab::new()?;
    lab.write("paper.docx", "original")?;
    let f = lab.begin()?;
    let first = lab.h.head(f, "Main")?;
    lab.write("paper.docx", "being edited")?;
    let p = lab.root.join("paper.docx");
    let lock = fs::OpenOptions::new().read(true).share_mode(0).open(&p)?;
    assert!(lab.h.impact(f, first).is_err());
    assert!(lab.h.save(f, "Locked", "manual", None).is_err());
    assert!(lab.h.checkout(f, first, Some("paper.docx"), None).is_err());
    drop(lock);
    assert_eq!(fs::read(p)?, b"being edited");
    assert_eq!(lab.h.verify(f)?, 1);
    lab.check()
}

#[test]
fn word_preview_only_reads_bounded_document_text() -> Result<()> {
    use std::io::{Cursor, Write};
    fn docx(xml: &str) -> Result<Vec<u8>> {
        let mut archive = zip::ZipWriter::new(Cursor::new(Vec::new()));
        archive.start_file(
            "word/document.xml",
            zip::write::SimpleFileOptions::default(),
        )?;
        archive.write_all(xml.as_bytes())?;
        Ok(archive.finish()?.into_inner())
    }
    let bytes = docx(
        "<w:document><w:p><w:t>A &amp; B</w:t><w:tab/><w:t>&#9731;</w:t></w:p><w:p><w:t>Finish</w:t></w:p></w:document>",
    )?;
    assert_eq!(
        crate::document::word_text(&bytes).as_deref(),
        Some("A & B\t☃\nFinish\n")
    );
    assert!(crate::document::word_text(b"not a zip").is_none());
    assert!(crate::document::word_text(&docx("<!DOCTYPE x><w:t>nothing</w:t>")?).is_none());
    assert!(
        crate::document::word_text(&docx(&format!("<w:t>{}</w:t>", "x".repeat(262145)))?).is_none()
    );
    assert!(crate::document::word_text(&docx(&"a".repeat(4194305))?).is_none());
    Ok(())
}
#[test]
fn search_uses_selected_branch_and_works_without_the_original_folder() -> Result<()> {
    let mut lab = Lab::new()?;
    lab.write("paper.docx", "early")?;
    let f = lab.begin()?;
    let id = lab.h.head(f, "Main")?;
    lab.h.fork(f, id, "Experiment")?;
    lab.write("paper.docx", "published")?;
    lab.write("notes", "extra")?;
    lab.h.save(f, "Final", "manual", None)?;
    let moved = lab.dir.path().join("Relocated");
    fs::rename(&lab.root, &moved)?;
    let earlier = lab.h.find_files(f, "Experiment")?;
    assert!(earlier[0].missing);
    assert_eq!(earlier.len(), 1);
    let main = lab.h.find_files(f, "Main")?;
    assert_eq!(main.len(), 2);
    let copy = lab
        .h
        .copy_file(f, earlier[0].revisions[0].0, "paper.docx", lab.dir.path())?;
    assert_eq!(fs::read(copy)?, b"early");
    assert_eq!(fs::read(moved.join("paper.docx"))?, b"published");
    lab.check()
}
