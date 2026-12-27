use crate::{Engine, history::History};
use anyhow::Result;
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        mpsc::{self, Sender},
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter};

const QUIET: Duration = Duration::from_secs(20);
const MAX_DELAY: Duration = Duration::from_secs(300);
pub type Errors = Arc<Mutex<HashMap<i64, String>>>;

pub enum Message {
    Sync,
    Change(i64, notify::Result<Event>),
}

struct Pending {
    since: Instant,
    last: Instant,
    paths: HashSet<PathBuf>,
}

impl Pending {
    fn new() -> Self {
        let now = Instant::now();
        Self {
            since: now,
            last: now,
            paths: HashSet::new(),
        }
    }

    fn ready(&self) -> bool {
        self.last.elapsed() >= QUIET || self.since.elapsed() >= MAX_DELAY
    }
}

pub fn observe(tx: Sender<Message>, id: i64, path: &Path) -> Result<RecommendedWatcher> {
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<Event>| {
        if !matches!(&result,Ok(e) if matches!(e.kind,EventKind::Access(_))) {
            let _ = tx.send(Message::Change(id, result));
        }
    })?;
    watcher.watch(path, RecursiveMode::Recursive)?;
    Ok(watcher)
}

fn report(app: &AppHandle, errors: &Errors, id: i64, error: Option<String>) {
    if let Ok(mut state) = errors.lock() {
        let old = match error.as_ref() {
            Some(e) => state.insert(id, e.clone()),
            None => state.remove(&id),
        };
        if error != old {
            let _ = app.emit("watch-status", id);
        }
    }
}

fn save(history: &Engine, id: i64, dirty: &HashSet<PathBuf>) -> Result<bool> {
    let mut db = history
        .lock()
        .map_err(|_| anyhow::anyhow!("Restart Checkpoint"))?;
    let f = db.folder(id)?;
    if !f.automatic {
        return Ok(false);
    }
    let last = db.head(id, &f.active)?;
    Ok(db.save(id, "Automatic save", "auto", Some(dirty))? != last)
}

pub fn run(app: AppHandle, history: Arc<Mutex<History>>, errors: Errors) -> Sender<Message> {
    let (tx, rx) = mpsc::channel();
    let sender = tx.clone();
    thread::spawn(move || {
        let mut watchers = HashMap::new();
        let mut pending = HashMap::new();
        let mut next_sync = Instant::now();
        let mut sync = true;
        loop {
            if sync || next_sync <= Instant::now() {
                sync = false;
                next_sync = Instant::now() + Duration::from_secs(60);
                let Ok(folders) = history.lock().map(|h| h.folders()) else {
                    return;
                };
                if let Ok(folders) = folders {
                    let active: HashMap<_, _> = folders
                        .into_iter()
                        .filter(|f| f.automatic)
                        .map(|f| (f.id, f.path))
                        .collect();
                    watchers.retain(|id, _| active.contains_key(id));
                    pending.retain(|id, _| active.contains_key(id));
                    if let Ok(mut status) = errors.lock() {
                        status.retain(|id, _| active.contains_key(id));
                    }
                    for (id, path) in active {
                        if !Path::new(&path).is_dir() {
                            watchers.remove(&id);
                            report(
                                &app,
                                &errors,
                                id,
                                Some(
                                    "Folder unavailable. Reconnect it to resume automatic saves."
                                        .into(),
                                ),
                            );
                            continue;
                        }
                        if let std::collections::hash_map::Entry::Vacant(entry) = watchers.entry(id)
                        {
                            match observe(sender.clone(), id, Path::new(&path)) {
                                Ok(w) => {
                                    entry.insert(w);
                                    // Reconcile edits made while Checkpoint was closed.
                                    let mut p = Pending::new();
                                    p.paths.insert(PathBuf::from(path));
                                    pending.insert(id, p);
                                    report(&app, &errors, id, None);
                                }
                                Err(e) => report(
                                    &app,
                                    &errors,
                                    id,
                                    Some(format!("Watching paused: {e:#}")),
                                ),
                            }
                        }
                    }
                }
            }
            match rx.recv_timeout(Duration::from_millis(500)) {
                Ok(Message::Sync) => sync = true,
                Ok(Message::Change(id, result)) if watchers.contains_key(&id) => match result {
                    Ok(event) if !event.need_rescan() && !event.paths.is_empty() => {
                        let p = pending.entry(id).or_insert_with(Pending::new);
                        p.last = Instant::now();
                        p.paths.extend(event.paths);
                    }
                    _ => {
                        watchers.remove(&id);
                        sync = true;
                    }
                },
                Err(mpsc::RecvTimeoutError::Disconnected) => return,
                _ => {}
            }
            let ready: Vec<_> = pending
                .iter()
                .filter_map(|(&id, p)| p.ready().then_some(id))
                .collect();
            for id in ready {
                let Some(mut change) = pending.remove(&id) else {
                    continue;
                };
                if !watchers.contains_key(&id) {
                    continue;
                }
                match save(&history, id, &change.paths) {
                    Ok(changed) => {
                        report(&app, &errors, id, None);
                        if changed {
                            let _ = app.emit("version-saved", id);
                        }
                    }
                    Err(e) => {
                        report(
                            &app,
                            &errors,
                            id,
                            Some(format!("Automatic save failed: {e:#}")),
                        );
                        change.since = Instant::now();
                        change.last = change.since;
                        pending.insert(id, change);
                    }
                }
            }
        }
    });
    tx
}
