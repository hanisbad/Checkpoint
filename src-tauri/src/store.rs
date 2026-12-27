//! Immutable, content-addressed directories and file chunks in one transactional store.
use anyhow::{Context, Result, bail, ensure};
use fastcdc::v2020::StreamCDC;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs::{self, File, Metadata},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    time::SystemTime,
};

pub type Key = [u8; 32];
pub type Tree = BTreeMap<String, Entry>;
const MIN: u32 = 64 * 1024;
const AVG: u32 = 256 * 1024;
const MAX: u32 = 1024 * 1024;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub enum Entry {
    File { size: u64, chunks: Vec<Key> },
    Directory(Key),
}

impl Entry {
    pub fn size(&self) -> Option<u64> {
        match *self {
            Self::File { size, .. } => Some(size),
            Self::Directory(_) => None,
        }
    }

    fn links(&self) -> &[Key] {
        match self {
            Self::File { chunks, .. } => chunks,
            Self::Directory(k) => std::slice::from_ref(k),
        }
    }
}

pub fn link(meta: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        meta.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    meta.is_symlink()
}

pub fn check_name(name: &str) -> Result<()> {
    ensure!(
        !name.is_empty()
            && name != "."
            && name != ".."
            && !name.contains(['/', '\\', ':', '\0'])
            && !name.ends_with([' ', '.']),
        "Unsupported file name: {name:?}"
    );
    Ok(())
}

pub fn validate_root(root: &Path) -> Result<()> {
    let meta = fs::symlink_metadata(root).with_context(|| {
        format!(
            "Cannot open {}. Reconnect the folder and try again.",
            root.display()
        )
    })?;
    ensure!(
        meta.is_dir() && !link(&meta) && canonical(root)? == root,
        "The original folder moved or became a link. Reconnect it before continuing."
    );
    Ok(())
}

pub fn canonical(path: &Path) -> io::Result<PathBuf> {
    #[cfg(windows)]
    return dunce::canonicalize(path);
    #[cfg(not(windows))]
    fs::canonicalize(path)
}

fn digest(dir: bool, raw: &[u8]) -> Key {
    let mut h = blake3::Hasher::new();
    h.update(&[u8::from(dir)]).update(raw);
    *h.finalize().as_bytes()
}

// An object owns one reference per child, regardless of how many versions share it.
// The caller links the root and commits in the same transaction as all new objects.
fn put(db: &Connection, dir: bool, raw: &[u8]) -> Result<(Key, bool)> {
    let hash = digest(dir, raw);
    if db
        .prepare_cached("SELECT 1 FROM objects WHERE hash=?")?
        .exists([&hash])?
    {
        // Never report a successful manual save or safety copy backed by
        // unreadable data, even when the content already exists in the store.
        get(db, &hash, dir).context("Could not verify previously saved data")?;
        return Ok((hash, false));
    }
    let compressed = zstd::bulk::compress(raw, 3)?;
    let data = if compressed.len() < raw.len() {
        &compressed[..]
    } else {
        raw
    };
    db.prepare_cached("INSERT INTO objects(hash,dir,len,data) VALUES(?,?,?,?)")?
        .execute(params![hash, dir, raw.len(), data])?;
    Ok((hash, true))
}

fn get(db: &Connection, key: &Key, dir: bool) -> Result<Vec<u8>> {
    let (len, data): (usize, Vec<u8>) = db
        .prepare_cached("SELECT len,data FROM objects WHERE hash=? AND dir=?")?
        .query_row(params![key, dir], |r| Ok((r.get(0)?, r.get(1)?)))
        .context("A piece of this version is missing")?;
    ensure!(dir || len <= MAX as usize, "Invalid file chunk length");
    let raw = if len == data.len() {
        data
    } else {
        zstd::bulk::decompress(&data, len).context("Damaged compressed data")?
    };
    ensure!(
        raw.len() == len && digest(dir, &raw) == *key,
        "Damaged version. Content verification failed."
    );
    Ok(raw)
}

pub fn retain(db: &Connection, hash: &Key) -> Result<()> {
    ensure!(
        db.prepare_cached("UPDATE objects SET refs=refs+1 WHERE hash=?")?
            .execute([hash])?
            == 1,
        "Missing version data"
    );
    Ok(())
}

pub fn release(db: &Connection, hash: &Key) -> Result<()> {
    let (refs, dir): (u64, bool) = db
        .prepare_cached("UPDATE objects SET refs=refs-1 WHERE hash=? RETURNING refs,dir")?
        .query_row([hash], |r| Ok((r.get(0)?, r.get(1)?)))?;
    if refs == 0 {
        if dir {
            for child in directory(db, hash)?.values().flat_map(Entry::links) {
                release(db, child)?;
            }
        }
        db.prepare_cached("DELETE FROM objects WHERE hash=?")?
            .execute([hash])?;
    }
    Ok(())
}

fn directory(db: &Connection, key: &Key) -> Result<Tree> {
    let tree: Tree = bincode::deserialize(&get(db, key, true)?)?;
    for name in tree.keys() {
        check_name(name)?;
    }
    Ok(tree)
}

pub fn flatten(db: &Connection, key: &Key) -> Result<Tree> {
    fn walk(db: &Connection, key: &Key, prefix: &str, out: &mut Tree) -> Result<()> {
        for (name, entry) in directory(db, key)? {
            let path = format!("{prefix}{name}");
            if let Entry::Directory(child) = &entry {
                walk(db, child, &format!("{path}/"), out)?;
            }
            out.insert(path, entry);
        }
        Ok(())
    }
    let mut out = Tree::new();
    walk(db, key, "", &mut out)?;
    Ok(out)
}

pub fn write_file(db: &Connection, entry: &Entry, mut dest: impl Write) -> Result<()> {
    let Entry::File { size, chunks } = entry else {
        bail!("Select a file")
    };
    let mut written = 0;
    for hash in chunks {
        let bytes = get(db, hash, false)?;
        dest.write_all(&bytes)?;
        written += bytes.len() as u64;
    }
    ensure!(written == *size, "Incomplete version data");
    Ok(())
}

fn read_file(path: &Path, meta: &Metadata, db: Option<&Connection>) -> Result<Entry> {
    let mut f = File::open(path)?;
    let mut chunks = Vec::new();
    let mut size = 0;
    let mut record = |bytes: &[u8]| -> Result<()> {
        size += bytes.len() as u64;
        chunks.push(match db {
            Some(db) => put(db, false, bytes)?.0,
            None => digest(false, bytes),
        });
        Ok(())
    };
    if meta.len() <= MIN.into() {
        let mut buf = Vec::with_capacity(meta.len() as usize);
        Read::by_ref(&mut f)
            .take(u64::from(MIN) + 1)
            .read_to_end(&mut buf)?;
        if !buf.is_empty() {
            record(&buf)?;
        }
    } else {
        for chunk in StreamCDC::new(&mut f, MIN, AVG, MAX) {
            record(&chunk?.data)?;
        }
    }
    let after = fs::symlink_metadata(path)?;
    ensure!(
        !link(&after)
            && size == meta.len()
            && size == after.len()
            && meta.modified()? == after.modified()?,
        "File changed during the save. Please retry."
    );
    Ok(Entry::File { size, chunks })
}

pub fn matches_file(path: &Path, expected: &Entry) -> Result<bool> {
    let meta = fs::symlink_metadata(path)?;
    Ok(!link(&meta) && meta.is_file() && &read_file(path, &meta, None)? == expected)
}

#[derive(Clone)]
pub struct CachedFile(SystemTime, u64, Entry);
pub type Cache = HashMap<PathBuf, CachedFile>;

#[derive(Default)]
pub struct Scan {
    pub cache: Cache,
    pub files: u64,
    pub bytes: u64,
    inspected: Tree,
}

impl Scan {
    // Only watcher-triggered saves may reuse data. A reported path always gets re-read.
    pub fn capture(
        &mut self,
        db: &Connection,
        root: &Path,
        previous: Option<(&Cache, &HashSet<PathBuf>)>,
    ) -> Result<Key> {
        validate_root(root)?;
        self.walk(Some(db), root, root, previous)
            .with_context(|| format!("Could not save {}", root.display()))
    }

    // Compute a read-only fingerprint and file list for restore confirmation.
    // Nothing is inserted into the database before the user confirms.
    pub fn inspect(root: &Path) -> Result<(Key, Tree)> {
        validate_root(root)?;
        let mut scan = Self::default();
        let key = scan.walk(None, root, root, None)?;
        Ok((key, scan.inspected))
    }

    fn walk(
        &mut self,
        db: Option<&Connection>,
        root: &Path,
        path: &Path,
        previous: Option<(&Cache, &HashSet<PathBuf>)>,
    ) -> Result<Key> {
        let mut tree = Tree::new();
        for child in fs::read_dir(path)? {
            let child = child?;
            let p = child.path();
            let name = child
                .file_name()
                .into_string()
                .map_err(|_| anyhow::anyhow!("A file name cannot be represented as text"))?;
            check_name(&name)?;
            let meta = fs::symlink_metadata(&p)?;
            ensure!(
                !link(&meta),
                "Cannot safely save links, junctions or cloud placeholders: {}",
                p.display()
            );
            let entry = if meta.is_dir() {
                Entry::Directory(self.walk(db, root, &p, previous)?)
            } else {
                ensure!(meta.is_file(), "Unsupported file: {}", p.display());
                let stamp = meta.modified()?;
                let cached = previous.and_then(|(cache, dirty)| {
                    let file = cache.get(&p)?;
                    (file.0 == stamp
                        && file.1 == meta.len()
                        && !p.ancestors().any(|a| dirty.contains(a)))
                    .then_some(&file.2)
                });
                let file = match cached {
                    Some(e) => e.clone(),
                    None => read_file(&p, &meta, db)
                        .with_context(|| format!("Cannot read {}", p.display()))?,
                };
                self.bytes += meta.len();
                self.files += 1;
                if db.is_some() {
                    self.cache
                        .insert(p.clone(), CachedFile(stamp, meta.len(), file.clone()));
                }
                file
            };
            if db.is_none() {
                self.inspected.insert(
                    p.strip_prefix(root)?.to_string_lossy().replace('\\', "/"),
                    entry.clone(),
                );
            }
            tree.insert(name, entry);
        }
        let encoded = bincode::serialize(&tree)?;
        let Some(db) = db else {
            return Ok(digest(true, &encoded));
        };
        let (key, fresh) = put(db, true, &encoded)?;
        if fresh {
            for hash in tree.values().flat_map(Entry::links) {
                retain(db, hash)?;
            }
        }
        Ok(key)
    }
}

pub fn root_of(db: &Connection, folder: i64, version: i64) -> Result<Key> {
    db.query_row(
        "SELECT root FROM versions WHERE folder=? AND id=?",
        params![folder, version],
        |r| r.get(0),
    )
    .optional()?
    .context("This version is no longer available")
}
