use crate::store::{self, Cache, Entry, Key, Scan};
use anyhow::{Context, Result, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use rusqlite::{Connection, params};
use serde::Serialize;
use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    time::Duration,
};

pub const AUTO_LIMIT: usize = 20;

pub struct History {
    pub db: Connection,
    home: PathBuf,
    caches: HashMap<i64, Cache>,
}

#[derive(Serialize, Clone)]
pub struct Folder {
    pub id: i64,
    pub path: String,
    pub active: String,
    pub automatic: bool,
}

#[derive(Serialize)]
pub struct Version {
    pub id: i64,
    pub branch: String,
    pub label: String,
    pub kind: String,
    pub stamp: i64,
    pub files: u64,
    pub bytes: u64,
}

#[derive(Serialize)]
pub struct Change {
    pub path: String,
    pub before: Option<u64>,
    pub after: Option<u64>,
    pub status: &'static str,
}

#[derive(Serialize)]
pub struct Preview {
    pub format: &'static str,
    pub data: String,
}

#[derive(Serialize)]
pub struct SavedFile {
    pub path: String,
    pub revisions: Vec<(i64, u64)>,
    pub missing: bool,
}

#[derive(Serialize)]
pub struct Overview {
    pub folders: Vec<Folder>,
    pub versions: Vec<Version>,
    pub storage: u64,
    pub limit: usize,
}

pub fn label(value: &str) -> Result<&str> {
    let s = value.trim();
    ensure!(
        !s.is_empty() && s.chars().count() <= 80 && !s.chars().any(char::is_control),
        "Choose a name with 1 to 80 characters."
    );
    Ok(s)
}

fn add_version(
    db: &Connection,
    folder: i64,
    branch: &str,
    title: &str,
    kind: &str,
    (root, files, bytes): (Key, u64, u64),
) -> Result<i64> {
    store::retain(db, &root)?;
    db.execute(
        "INSERT INTO versions(folder,branch,label,kind,root,files,bytes)
                VALUES(?,?,?,?,?,?,?)",
        params![folder, branch, title, kind, root, files, bytes],
    )?;
    Ok(db.last_insert_rowid())
}

fn remove_version(db: &Connection, folder: i64, id: i64) -> Result<()> {
    let root = store::root_of(db, folder, id)?;
    db.execute("DELETE FROM versions WHERE folder=? AND id=?", [folder, id])?;
    store::release(db, &root)
}

impl History {
    pub fn open(home: &Path) -> Result<Self> {
        fs::create_dir_all(home)?;
        let home = store::canonical(home)?;
        let db = Connection::open(home.join("history.sqlite3"))?;
        db.busy_timeout(Duration::from_secs(8))?;
        db.execute_batch(
            "
            PRAGMA foreign_keys=ON;
            PRAGMA auto_vacuum=FULL;
            PRAGMA synchronous=FULL;
            CREATE TABLE IF NOT EXISTS folders(
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                path TEXT UNIQUE NOT NULL COLLATE NOCASE,
                active TEXT NOT NULL DEFAULT 'Main',
                automatic INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS versions(
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                folder INTEGER REFERENCES folders(id) NOT NULL,
                branch TEXT NOT NULL COLLATE NOCASE,
                label TEXT NOT NULL, kind TEXT NOT NULL,
                stamp INTEGER NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
                root BLOB NOT NULL, files INTEGER NOT NULL, bytes INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS timeline ON versions(folder,branch,id);
            CREATE TABLE IF NOT EXISTS objects(
                hash BLOB PRIMARY KEY NOT NULL, dir INTEGER NOT NULL, len INTEGER NOT NULL,
                refs INTEGER NOT NULL DEFAULT 0 CHECK(refs>=0), data BLOB NOT NULL
            );
        ",
        )?;
        Ok(Self {
            db,
            home,
            caches: HashMap::new(),
        })
    }

    pub fn folders(&self) -> Result<Vec<Folder>> {
        Ok(self
            .db
            .prepare("SELECT id,path,active,automatic FROM folders ORDER BY id DESC")?
            .query_map([], |r| {
                Ok(Folder {
                    id: r.get(0)?,
                    path: r.get(1)?,
                    active: r.get(2)?,
                    automatic: r.get(3)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?)
    }

    pub fn folder(&self, id: i64) -> Result<Folder> {
        self.folders()?
            .into_iter()
            .find(|f| f.id == id)
            .context("Folder not found")
    }

    pub fn overview(&self, folder: i64) -> Result<Overview> {
        let versions = self.db.prepare(
            "SELECT id,branch,label,kind,stamp,files,bytes FROM versions WHERE folder=? ORDER BY id DESC")?
            .query_map([folder], |r| Ok(Version {id:r.get(0)?,branch:r.get(1)?,label:r.get(2)?,kind:r.get(3)?,
                stamp:r.get(4)?,files:r.get(5)?,bytes:r.get(6)?}))?.collect::<rusqlite::Result<_>>()?;
        let storage = fs::metadata(self.home.join("history.sqlite3"))?.len();
        Ok(Overview {
            folders: self.folders()?,
            versions,
            storage,
            limit: AUTO_LIMIT,
        })
    }

    pub fn start(&mut self, path: &Path, title: &str, automatic: bool) -> Result<i64> {
        ensure!(
            !store::link(&fs::symlink_metadata(path)?),
            "Select a folder that isn't a link."
        );
        let root = store::canonical(path)?;
        let path = root.to_str().context("Folder name is not readable")?;
        ensure!(
            root.parent().is_some()
                && !self.home.starts_with(&root)
                && !root.starts_with(&self.home),
            "Choose a project folder outside Checkpoint's data, not an entire drive or user profile."
        );
        for f in self.folders()? {
            ensure!(
                !root.starts_with(&f.path) && !Path::new(&f.path).starts_with(&root),
                "This overlaps a folder already in Checkpoint: {}",
                f.path
            );
        }
        let tx = self.db.transaction()?;
        tx.execute(
            "INSERT INTO folders(path,automatic) VALUES(?,?)",
            params![path, automatic],
        )?;
        let folder = tx.last_insert_rowid();
        let mut scan = Scan::default();
        let key = scan.capture(&tx, &root, None)?;
        add_version(
            &tx,
            folder,
            "Main",
            label(title)?,
            "manual",
            (key, scan.files, scan.bytes),
        )?;
        tx.commit()?;
        if automatic {
            self.caches.insert(folder, scan.cache);
        }
        Ok(folder)
    }

    pub fn set_automatic(&mut self, folder: i64, on: bool) -> Result<()> {
        ensure!(
            self.db.execute(
                "UPDATE folders SET automatic=? WHERE id=?",
                params![on, folder]
            )? == 1,
            "Folder missing"
        );
        self.caches.remove(&folder);
        Ok(())
    }

    pub fn head(&self, folder: i64, branch: &str) -> Result<i64> {
        Ok(self.db.query_row(
            "SELECT id FROM versions WHERE folder=? AND branch=? ORDER BY id DESC LIMIT 1",
            params![folder, branch],
            |r| r.get(0),
        )?)
    }

    // A safety version is durable before any working file can be changed.
    pub fn save(
        &mut self,
        folder: i64,
        title: &str,
        kind: &str,
        dirty: Option<&HashSet<PathBuf>>,
    ) -> Result<i64> {
        let f = self.folder(folder)?;
        ensure!(kind != "auto" || f.automatic, "Automatic saves are off");
        let latest = self.head(folder, &f.active)?;
        let tx = self.db.transaction()?;
        let mut scan = Scan::default();
        let previous = if kind == "auto" {
            self.caches.get(&folder).zip(dirty)
        } else {
            None
        };
        let key = scan.capture(&tx, Path::new(&f.path), previous)?;
        let unchanged = key == store::root_of(&tx, folder, latest)?;
        let id = if unchanged && kind != "manual" {
            latest
        } else {
            add_version(
                &tx,
                folder,
                &f.active,
                label(title)?,
                kind,
                (key, scan.files, scan.bytes),
            )?
        };
        if kind == "auto" && id != latest {
            // Preserve day boundaries even when many edits fill the recent list.
            let expired: Vec<i64> = tx
                .prepare(
                    "WITH saves AS (
                    SELECT id, date(stamp/1000,'unixepoch','localtime') AS day
                    FROM versions WHERE folder=? AND branch=? AND kind='auto'
                )
                SELECT id FROM (SELECT id FROM saves ORDER BY id DESC LIMIT -1 OFFSET ?)
                WHERE id NOT IN (
                    SELECT max(id) FROM saves
                    WHERE day >= date('now','localtime','-7 days') GROUP BY day
                )",
                )?
                .query_map(params![folder, f.active, AUTO_LIMIT], |r| r.get(0))?
                .collect::<rusqlite::Result<_>>()?;
            for old in expired {
                remove_version(&tx, folder, old)?;
            }
        }
        tx.commit()?;
        if f.automatic {
            self.caches.insert(folder, scan.cache);
        }
        Ok(id)
    }

    pub fn rename(&self, folder: i64, id: i64, title: &str) -> Result<()> {
        ensure!(
            self.db.execute(
                "UPDATE versions SET label=?,kind='manual' WHERE folder=? AND id=?",
                params![label(title)?, folder, id]
            )? == 1,
            "Version not found"
        );
        Ok(())
    }

    pub fn delete(&mut self, folder: i64, id: i64) -> Result<()> {
        let tx = self.db.transaction()?;
        ensure!(
            tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM versions WHERE folder=? AND id>? AND branch=
            (SELECT branch FROM versions WHERE folder=? AND id=?))",
                [folder, id, folder, id],
                |r| r.get::<_, bool>(0)
            )?,
            "Keep the latest version on each branch."
        );
        remove_version(&tx, folder, id)?;
        tx.commit()?;
        self.caches.remove(&folder);
        Ok(())
    }

    pub fn forget(&mut self, folder: i64, branch: Option<&str>) -> Result<()> {
        let f = self.folder(folder)?;
        if let Some(b) = branch {
            ensure!(
                !b.eq_ignore_ascii_case(&f.active),
                "Switch branches before deleting this one."
            );
        }
        let tx = self.db.transaction()?;
        let ids: Vec<i64> = tx
            .prepare("SELECT id FROM versions WHERE folder=? AND (? IS NULL OR branch=?)")?
            .query_map(params![folder, branch, branch], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        for id in ids {
            remove_version(&tx, folder, id)?;
        }
        if branch.is_none() {
            tx.execute("DELETE FROM folders WHERE id=?", [folder])?;
        }
        tx.commit()?;
        self.caches.remove(&folder);
        Ok(())
    }

    pub fn fork(&mut self, folder: i64, version: i64, name: &str) -> Result<()> {
        let name = label(name)?;
        let tx = self.db.transaction()?;
        ensure!(
            !tx.prepare("SELECT 1 FROM versions WHERE folder=? AND branch=?")?
                .exists(params![folder, name])?,
            "That branch name is already in use."
        );
        let (key, files, bytes, source): (Key, u64, u64, String) = tx.query_row(
            "SELECT root,files,bytes,label FROM versions WHERE folder=? AND id=?",
            [folder, version],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )?;
        add_version(
            &tx,
            folder,
            name,
            &format!("From {source}"),
            "branch",
            (key, files, bytes),
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn record_checkout(
        &mut self,
        folder: i64,
        version: i64,
        switch: Option<&str>,
    ) -> Result<()> {
        let f = self.folder(folder)?;
        let tx = self.db.transaction()?;
        if let Some(branch) = switch {
            tx.execute(
                "UPDATE folders SET active=? WHERE id=?",
                params![branch, folder],
            )?;
        } else {
            let (key, files, bytes): (Key, u64, u64) = tx.query_row(
                "SELECT root,files,bytes FROM versions WHERE folder=? AND id=?",
                [folder, version],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )?;
            add_version(
                &tx,
                folder,
                &f.active,
                "Restored version",
                "restore",
                (key, files, bytes),
            )?;
        }
        tx.commit()?;
        self.caches.remove(&folder);
        Ok(())
    }

    pub fn tree(&self, folder: i64, id: i64) -> Result<store::Tree> {
        store::flatten(&self.db, &store::root_of(&self.db, folder, id)?)
    }

    pub fn compare(&self, folder: i64, id: i64, base: Option<i64>) -> Result<Vec<Change>> {
        let new = self.tree(folder, id)?;
        let old = base
            .map(|b| self.tree(folder, b))
            .transpose()?
            .unwrap_or_default();
        Ok(Self::changes(&old, &new))
    }

    pub fn changes(old: &store::Tree, new: &store::Tree) -> Vec<Change> {
        let paths: BTreeSet<_> = new.keys().chain(old.keys()).collect();
        let mut changes = Vec::new();
        for path in paths {
            let a = old.get(path);
            let b = new.get(path);
            let before = a.and_then(Entry::size);
            let after = b.and_then(Entry::size);
            let status = match (before, after) {
                (None, None) => continue,
                (None, Some(_)) => "added",
                (Some(_), None) => "removed",
                _ if a == b => "same",
                _ => "edited",
            };
            changes.push(Change {
                path: path.clone(),
                before,
                after,
                status,
            });
        }
        changes
    }

    pub fn find_files(&self, folder: i64, branch: &str) -> Result<Vec<SavedFile>> {
        let f = self.folder(folder)?;
        let mut files = BTreeMap::<String, Vec<(i64, u64)>>::new();
        let mut previous = store::Tree::new();
        let mut last_root = None;
        for v in self.overview(folder)?.versions {
            if v.branch != branch {
                continue;
            }
            let root = store::root_of(&self.db, folder, v.id)?;
            if last_root == Some(root) {
                continue;
            }
            let tree = store::flatten(&self.db, &root)?;
            for (path, entry) in &tree {
                if let Some(size) = entry.size()
                    && previous.get(path) != Some(entry)
                {
                    files.entry(path.clone()).or_default().push((v.id, size));
                }
            }
            previous = tree;
            last_root = Some(root);
        }
        let root = Path::new(&f.path);
        let available = store::validate_root(root).is_ok();
        let missing_root = matches!(root.try_exists(), Ok(false));
        let mut results: Vec<_> = files
            .into_iter()
            .map(|(path, revisions)| SavedFile {
                missing: missing_root
                    || available && matches!(root.join(&path).try_exists(), Ok(false)),
                path,
                revisions,
            })
            .collect();
        results.sort_by_key(|f| !f.missing);
        Ok(results)
    }

    pub fn verify(&self, folder: i64) -> Result<usize> {
        let integrity: String = self
            .db
            .query_row("PRAGMA quick_check(1)", [], |r| r.get(0))?;
        ensure!(
            integrity == "ok",
            "History database failed its integrity check. Keep a copy of your working files."
        );
        let versions = self.overview(folder)?.versions;
        let mut checked = HashSet::new();
        for version in &versions {
            let tree = self.tree(folder, version.id)?;
            for (path, entry) in tree {
                if let Entry::File { size, chunks } = &entry
                    && checked.insert((*size, chunks.clone()))
                {
                    store::write_file(&self.db, &entry, std::io::sink())
                        .with_context(|| format!("Could not verify {path} in {}", version.label))?;
                }
            }
        }
        Ok(versions.len())
    }

    pub fn preview(&self, folder: i64, id: i64, path: &str) -> Result<Preview> {
        let tree = self.tree(folder, id)?;
        let entry = tree.get(path).context("File not in version")?;
        let size = entry.size().context("Select a file")?;
        let unavailable = Preview {
            format: "binary",
            data: String::new(),
        };
        let word = path.to_ascii_lowercase().ends_with(".docx");
        if size
            > if word {
                24 * 1024 * 1024
            } else {
                8 * 1024 * 1024
            }
        {
            return Ok(unavailable);
        }
        let mut buf = Vec::new();
        store::write_file(&self.db, entry, &mut buf)?;
        if word {
            return Ok(crate::document::word_text(&buf)
                .map(|data| Preview {
                    format: "document",
                    data,
                })
                .unwrap_or(unavailable));
        }
        let image = if buf.starts_with(b"\x89PNG\r\n\x1a\n") {
            Some("png")
        } else if buf.starts_with(b"\xff\xd8\xff") {
            Some("jpeg")
        } else if buf.starts_with(b"GIF8") {
            Some("gif")
        } else if buf.starts_with(b"RIFF") && buf.get(8..12) == Some(b"WEBP") {
            Some("webp")
        } else {
            None
        };
        if let Some(mime) = image {
            return Ok(Preview {
                format: "image",
                data: format!("data:image/{mime};base64,{}", STANDARD.encode(buf)),
            });
        }
        if size <= 128 * 1024
            && !buf.contains(&0)
            && let Ok(text) = String::from_utf8(buf)
        {
            return Ok(Preview {
                format: "text",
                data: text,
            });
        }
        Ok(unavailable)
    }
}
