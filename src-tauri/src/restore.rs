//! Stage verified files on the same volume, then change only affected paths.
//! No recursive deletion of a working folder, even on error.
use crate::{
    history::History,
    store::{self, Entry, Tree},
};
use anyhow::{Context, Result, bail, ensure};
use std::{
    fs, io,
    path::{Path, PathBuf},
};
use tempfile::{Builder, NamedTempFile};

#[derive(serde::Serialize)]
pub struct Impact {
    pub fingerprint: store::Key,
    pub changes: Vec<crate::history::Change>,
    pub folders: usize,
}

fn safe_parent(root: &Path, path: &Path) -> Result<()> {
    let parent = path.parent().context("Missing parent folder")?;
    for ancestor in parent.ancestors() {
        let meta = fs::symlink_metadata(ancestor)?;
        ensure!(
            meta.is_dir() && !store::link(&meta),
            "An unsafe link or file blocks {}",
            path.display()
        );
        if ancestor == root {
            return Ok(());
        }
    }
    bail!("Invalid destination")
}

fn install(file: NamedTempFile, path: &Path) -> Result<()> {
    file.persist_noclobber(path)
        .map_err(|e| e.error)
        .with_context(|| {
            format!(
                "Could not write {}. Check for new files or open editors.",
                path.display()
            )
        })?;
    Ok(())
}

enum Undo {
    PutBack(PathBuf, PathBuf),
    Recreate(PathBuf),
    RemoveEmpty(PathBuf),
    RemoveNew(PathBuf, String),
}

impl Undo {
    fn apply(&self, root: &Path, target: &Tree) -> Result<()> {
        match self {
            Self::PutBack(from, to) => {
                safe_parent(root, to)?;
                ensure!(!to.try_exists()?, "A file appeared during recovery");
                fs::rename(from, to)?;
            }
            Self::Recreate(p) => {
                safe_parent(root, p)?;
                fs::create_dir(p)?;
            }
            Self::RemoveEmpty(p) => {
                safe_parent(root, p)?;
                fs::remove_dir(p)?;
            }
            Self::RemoveNew(p, rel) => {
                safe_parent(root, p)?;
                ensure!(
                    store::matches_file(p, &target[rel])?,
                    "A restored file changed"
                );
                fs::remove_file(p)?;
            }
        }
        Ok(())
    }
}

impl History {
    pub fn impact(&self, folder: i64, version: i64) -> Result<Impact> {
        let target = self.tree(folder, version)?;
        let f = self.folder(folder)?;
        let (fingerprint, live) = store::Scan::inspect(Path::new(&f.path))?;
        let changes = Self::changes(&live, &target)
            .into_iter()
            .filter(|r| r.status != "same")
            .collect();
        let missing_dirs = |a: &Tree, b: &Tree| {
            a.iter()
                .filter(|(p, e)| {
                    matches!(e, Entry::Directory(_))
                        && !matches!(b.get(*p), Some(Entry::Directory(_)))
                })
                .count()
        };
        Ok(Impact {
            fingerprint,
            changes,
            folders: missing_dirs(&live, &target) + missing_dirs(&target, &live),
        })
    }

    pub fn copy_file(&self, folder: i64, id: i64, rel: &str, parent: &Path) -> Result<PathBuf> {
        let tree = self.tree(folder, id)?;
        let entry = tree
            .get(rel)
            .context("This file isn't in the selected version.")?;
        let name = Path::new(rel);
        let stem = name
            .file_stem()
            .context("Invalid file name")?
            .to_string_lossy();
        let ext = name
            .extension()
            .map(|s| format!(".{}", s.to_string_lossy()))
            .unwrap_or_default();
        let dest = store::canonical(parent)?;
        store::validate_root(&dest)?;
        let mut temp = NamedTempFile::new_in(&dest)?;
        store::write_file(&self.db, entry, &mut temp)?;
        temp.as_file().sync_all()?;
        for index in 1..=1000 {
            let suffix = if index == 1 {
                String::new()
            } else {
                format!(" {index}")
            };
            let path = dest.join(format!("{stem} (recovered{suffix}){ext}"));
            if !path.try_exists()? {
                install(temp, &path)?;
                return Ok(path);
            }
        }
        bail!("Too many copies here. Choose another folder.")
    }

    pub fn export(&self, folder: i64, id: i64, parent: &Path) -> Result<PathBuf> {
        let dest = store::canonical(parent)?;
        ensure!(
            !self
                .folders()?
                .iter()
                .any(|f| dest.starts_with(f.path.as_str())),
            "Choose a location outside your tracked folders."
        );
        let tree = self.tree(folder, id)?;
        let temp = Builder::new().prefix(".checkpoint-").tempdir_in(&dest)?;
        for (rel, entry) in tree {
            let path = temp.path().join(rel);
            match entry {
                Entry::Directory(_) => fs::create_dir(path)?,
                Entry::File { .. } => {
                    let mut file = fs::File::create_new(path)?;
                    store::write_file(&self.db, &entry, &mut file)?;
                    file.sync_all()?;
                }
            }
        }
        let folder = self.folder(folder)?;
        let name = Path::new(&folder.path)
            .file_name()
            .context("Invalid folder name")?
            .to_string_lossy();
        let final_path = dest.join(format!("{name} - Version {id}"));
        ensure!(
            !final_path.try_exists()?,
            "That copy already exists here. Choose another folder."
        );
        fs::rename(temp.path(), &final_path)?;
        Ok(final_path)
    }

    #[cfg(test)]
    pub fn checkout(
        &mut self,
        folder: i64,
        version: i64,
        file: Option<&str>,
        switch: Option<&str>,
    ) -> Result<()> {
        self.checkout_checked(folder, version, file, switch, None)
    }

    pub fn checkout_checked(
        &mut self,
        folder: i64,
        version: i64,
        file: Option<&str>,
        switch: Option<&str>,
        expected: Option<store::Key>,
    ) -> Result<()> {
        let f = self.folder(folder)?;
        let root = Path::new(&f.path);
        if let Some(branch) = switch {
            ensure!(
                file.is_none() && self.head(folder, branch)? == version,
                "Branch changed. Open it and try again."
            );
        }
        let requested = self.tree(folder, version)?;
        if let Some(rel) = file {
            ensure!(
                requested.get(rel).is_some_and(|e| e.size().is_some()),
                "File not in the selected version"
            );
        }
        let safety = self
            .save(
                folder,
                if switch.is_some() {
                    "Before switching branches"
                } else {
                    "Before restore"
                },
                "safety",
                None,
            )
            .context("Unable to save a safety version. Nothing was replaced")?;
        let current = self.tree(folder, safety)?;
        if let Some(expected) = expected {
            ensure!(
                store::root_of(&self.db, folder, safety)? == expected,
                "Files changed since you opened this preview. Nothing was replaced. Review the changes again."
            );
        }
        let target = if let Some(rel) = file {
            let mut merged = current.clone();
            let mut path = Some(rel);
            while let Some(p) = path {
                let entry = requested.get(p).context("Missing file")?;
                if let Some(existing) = merged.get(p) {
                    ensure!(
                        existing.size().is_some() == entry.size().is_some(),
                        "Another file or folder is in the way. Save a separate copy instead."
                    );
                }
                merged.insert(p.to_string(), entry.clone());
                path = p.rsplit_once('/').map(|(parent, _)| parent);
            }
            merged
        } else {
            requested
        };
        let changed = |name: &String, entry: &Entry| {
            entry.size().is_some() && target.get(name) != Some(entry)
        };
        let staging = Builder::new()
            .prefix(".checkpoint-restore-")
            .tempdir_in(root.parent().context("Cannot restore a drive")?)
            .context("Needs a writable space next to the folder to stage the restore")?;
        let mut prepared = Vec::new();
        for (name, entry) in &target {
            if entry.size().is_some() && current.get(name) != Some(entry) {
                let mut temp = NamedTempFile::new_in(staging.path())?;
                store::write_file(&self.db, entry, &mut temp)?;
                temp.as_file().sync_all()?;
                prepared.push((name, temp));
            }
        }
        for (name, entry) in &current {
            if changed(name, entry) {
                store::write_file(&self.db, entry, io::sink())?;
            }
        }
        store::validate_root(root)?;
        // Once working files enter the staging folder, never recursively clean it on Drop.
        let stage = staging.keep();
        let mut undo = Vec::new();
        let result = (|| -> Result<()> {
            for (name, entry) in &current {
                if !changed(name, entry) {
                    continue;
                }
                let path = root.join(name);
                safe_parent(root, &path)?;
                let old = stage.join(format!("old-{}", undo.len()));
                fs::rename(&path, &old)
                    .with_context(|| format!("Close any app using {}", path.display()))?;
                undo.push(Undo::PutBack(old.clone(), path));
                ensure!(
                    store::matches_file(&old, entry)?,
                    "{name} changed while restoring. Please retry."
                );
            }
            for (name, entry) in current.iter().rev() {
                if entry.size().is_none() && !matches!(target.get(name), Some(Entry::Directory(_)))
                {
                    let path = root.join(name);
                    safe_parent(root, &path)?;
                    fs::remove_dir(&path).with_context(|| {
                        format!("{} is no longer empty or is in use", path.display())
                    })?;
                    undo.push(Undo::Recreate(path));
                }
            }
            for (name, entry) in &target {
                if entry.size().is_none() && !matches!(current.get(name), Some(Entry::Directory(_)))
                {
                    let path = root.join(name);
                    safe_parent(root, &path)?;
                    fs::create_dir(&path)?;
                    undo.push(Undo::RemoveEmpty(path));
                }
            }
            for (name, temp) in prepared {
                let path = root.join(name);
                safe_parent(root, &path)?;
                install(temp, &path)?;
                undo.push(Undo::RemoveNew(path, name.clone()));
            }
            if file.is_some() {
                self.save(folder, "Restored file", "restore", None)?;
            } else {
                self.record_checkout(folder, version, switch)?;
            }
            Ok(())
        })();
        if let Err(e) = result {
            let mut failed = false;
            for step in undo.iter().rev() {
                if step.apply(root, &target).is_err() {
                    failed = true;
                }
            }
            if failed || fs::remove_dir(&stage).is_err() {
                bail!(
                    "Restore stopped: {e:#}. Check the safety version and preserved files in {}",
                    stage.display()
                );
            }
            return Err(e.context("Restore stopped. Changes were rolled back"));
        }
        for step in undo {
            if let Undo::PutBack(p, _) = step {
                let _ = fs::remove_file(p);
            }
        }
        fs::remove_dir(&stage).with_context(|| {
            format!(
                "Restore complete, but some originals remain in {}",
                stage.display()
            )
        })?;
        Ok(())
    }
}
