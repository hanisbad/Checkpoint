#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod document;
mod explorer;
mod history;
mod restore;
mod store;
#[cfg(test)]
mod tests;
mod watch;

use anyhow::{Context, Result};
use history::History;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    env,
    path::Path,
    sync::{Arc, Mutex, mpsc::Sender},
};
use tauri::{
    AppHandle, Emitter, Manager, WindowEvent,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

type Engine = Arc<Mutex<History>>;
#[derive(serde::Serialize)]
struct Launch {
    path: String,
    action: String,
    version: Option<i64>,
}
struct State {
    history: Engine,
    watcher: Sender<watch::Message>,
    errors: watch::Errors,
    launch: Mutex<Option<Launch>>,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
enum Action {
    View,
    Start {
        path: String,
        title: String,
        automatic: bool,
    },
    Save {
        title: String,
    },
    Automatic {
        on: bool,
    },
    Delete {
        id: i64,
    },
    Rename {
        id: i64,
        title: String,
    },
    Forget {
        branch: Option<String>,
    },
    Fork {
        id: i64,
        name: String,
    },
    Restore {
        id: i64,
        file: Option<String>,
        switch: Option<String>,
        expected: Option<store::Key>,
    },
    Impact {
        id: i64,
    },
    FindFiles {
        branch: String,
    },
    Verify,
    CopyFile {
        id: i64,
        path: String,
        parent: String,
    },
    Compare {
        id: i64,
        base: Option<i64>,
    },
    Preview {
        id: i64,
        path: String,
    },
    Export {
        id: i64,
        parent: String,
    },
    Explorer {
        on: bool,
    },
    Reveal,
}

fn execute(state: &State, mut folder: i64, action: Action) -> Result<Value> {
    let mut h = state
        .history
        .lock()
        .map_err(|_| anyhow::anyhow!("Restart Checkpoint to continue"))?;
    let sync = matches!(
        action,
        Action::Start { .. } | Action::Automatic { .. } | Action::Forget { .. }
    );
    match action {
        Action::View => {}
        Action::Start {
            path,
            title,
            automatic,
        } => folder = h.start(Path::new(&path), &title, automatic)?,
        Action::Save { title } => {
            h.save(folder, &title, "manual", None)?;
        }
        Action::Automatic { on } => h.set_automatic(folder, on)?,
        Action::Delete { id } => h.delete(folder, id)?,
        Action::Rename { id, title } => h.rename(folder, id, &title)?,
        Action::Forget { branch } => {
            h.forget(folder, branch.as_deref())?;
            if branch.is_none() {
                folder = 0;
            }
        }
        Action::Fork { id, name } => h.fork(folder, id, &name)?,
        Action::Restore {
            id,
            file,
            switch,
            expected,
        } => {
            anyhow::ensure!(
                file.is_some() || expected.is_some(),
                "Review the changes before restoring this folder."
            );
            h.checkout_checked(folder, id, file.as_deref(), switch.as_deref(), expected)?
        }
        Action::Impact { id } => return Ok(json!(h.impact(folder, id)?)),
        Action::FindFiles { branch } => return Ok(json!(h.find_files(folder, &branch)?)),
        Action::Verify => return Ok(json!(h.verify(folder)?)),
        Action::CopyFile { id, path, parent } => {
            return Ok(json!(h.copy_file(folder, id, &path, Path::new(&parent))?));
        }
        Action::Compare { id, base } => return Ok(json!(h.compare(folder, id, base)?)),
        Action::Preview { id, path } => return Ok(json!(h.preview(folder, id, &path)?)),
        Action::Export { id, parent } => {
            return Ok(json!(h.export(folder, id, Path::new(&parent))?));
        }
        Action::Explorer { on } => explorer::set(on)?,
        Action::Reveal => {
            let f = h.folder(folder)?;
            store::validate_root(Path::new(&f.path))?;
            std::process::Command::new("explorer.exe")
                .arg(&f.path)
                .spawn()?;
        }
    }
    if sync {
        let _ = state.watcher.send(watch::Message::Sync);
    }
    let mut view = json!(h.overview(folder)?);
    view["current"] = json!(folder);
    view["explorer"] = json!(explorer::enabled());
    view["modern"] = json!(explorer::modern());
    view["warning"] = json!(
        state
            .errors
            .lock()
            .ok()
            .and_then(|m| m.get(&folder).cloned())
    );
    Ok(view)
}

#[tauri::command]
async fn operate(app: AppHandle, folder: i64, action: Action) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        execute(&app.state::<State>(), folder, action).map_err(|e| format!("{e:#}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn launch_folder(state: tauri::State<'_, State>) -> Option<Launch> {
    state.launch.lock().ok()?.take()
}

#[tauri::command]
async fn pick_folder() -> Option<String> {
    let result = rfd::AsyncFileDialog::new()
        .set_title("Choose a folder")
        .pick_folder()
        .await?;
    Some(result.path().to_string_lossy().into_owned())
}

fn selection(args: &[String]) -> Option<Launch> {
    let action = match args.get(1)?.as_str() {
        "--versions" => "open",
        "--save" => "save",
        "--delete-version" => "delete",
        "--restore-version" => "restore",
        _ => return None,
    };
    let path = args.get(2)?;
    let version = if action == "restore" {
        Some(args.get(3)?.parse().ok()?)
    } else {
        None
    };
    Some(Launch {
        action: action.into(),
        version,
        path: store::canonical(Path::new(path))
            .ok()
            .and_then(|p| p.into_os_string().into_string().ok())
            .unwrap_or_else(|| path.clone()),
    })
}

fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

#[cfg(windows)]
fn round_window(app: &tauri::App) {
    use windows::Win32::Graphics::Dwm::{
        DWMWA_BORDER_COLOR, DWMWA_COLOR_NONE, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND,
        DwmSetWindowAttribute,
    };

    let Some(hwnd) = app.get_webview_window("main").and_then(|w| w.hwnd().ok()) else {
        return;
    };
    // DWM clips the whole window, including the WebView, and squares it when
    // maximized or snapped. Older Windows versions ignore these preferences.
    for (attribute, value) in [
        (DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND.0 as u32),
        (DWMWA_BORDER_COLOR, DWMWA_COLOR_NONE),
    ] {
        // SAFETY: both attributes take a 32-bit value read during this call.
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd,
                attribute,
                std::ptr::from_ref(&value).cast(),
                size_of_val(&value) as u32,
            );
        }
    }
}

fn main() {
    let args: Vec<_> = env::args().collect();
    if matches!(
        args.get(1).map(String::as_str),
        Some("--register" | "--unregister")
    ) {
        if let Err(e) = explorer::set(args[1] == "--register") {
            eprintln!("{e:#}");
            std::process::exit(1);
        }
        return;
    }
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if let Some(path) = selection(&args)
                && let Some(state) = app.try_state::<State>()
            {
                if let Ok(mut next) = state.launch.lock() {
                    *next = Some(path);
                }
                let _ = app.emit("open-folder", ());
            }
            show(app);
        }))
        .setup(move |app| {
            #[cfg(windows)]
            round_window(app);
            let handle = app.handle().clone();
            let dir = app.path().app_local_data_dir()?;
            let history = Arc::new(Mutex::new(History::open(&dir)?));
            let errors = watch::Errors::default();
            let watcher = watch::run(handle, history.clone(), errors.clone());
            app.manage(State {
                history,
                watcher,
                errors,
                launch: Mutex::new(selection(&args)),
            });
            let open = MenuItem::with_id(app, "open", "Open Checkpoint", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit Checkpoint", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &quit])?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().context("Missing icon")?.clone())
                .tooltip("Checkpoint • Folder versions")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "open" => show(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if matches!(
                        event,
                        TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        }
                    ) {
                        show(tray.app_handle());
                    }
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let state = window.state::<State>();
                let watching = state
                    .history
                    .try_lock()
                    .ok()
                    .and_then(|h| h.folders().ok())
                    .is_none_or(|folders| folders.iter().any(|f| f.automatic));
                if watching {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            operate,
            launch_folder,
            pick_folder
        ])
        .build(tauri::generate_context!());
    match app {
        Ok(app) => app.run(|handle, event| {
            if let tauri::RunEvent::ExitRequested { api, .. } = event
                && handle.state::<State>().history.try_lock().is_err()
            {
                api.prevent_exit();
                show(handle);
                let _ = handle.emit("busy-exit", ());
            }
        }),
        Err(e) => {
            rfd::MessageDialog::new()
                .set_title("Checkpoint could not start")
                .set_description(e.to_string())
                .set_level(rfd::MessageLevel::Error)
                .show();
        }
    }
}
