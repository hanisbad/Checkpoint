use anyhow::{Context, Result, ensure};
use std::{env, io, path::Path};
use winreg::{RegKey, enums::HKEY_CURRENT_USER};

const SETTINGS: &str = r"Software\Checkpoint\Versions";
const VERBS: [(&str, &str, &str); 2] = [
    (
        r"Software\Classes\Directory\shell\Checkpoint.Versions",
        "%1",
        "{FD9DB2C3-E702-4B51-8911-F247705B4E54}",
    ),
    (
        r"Software\Classes\Directory\Background\shell\Checkpoint.Versions",
        "%V",
        "{09E8B35C-EF73-477C-92A3-C45D5FBCD6CF}",
    ),
];

pub fn command(exe: &str, selection: &str) -> String {
    format!(r#""{exe}" --versions "{selection}""#)
}

fn location() -> Result<String> {
    env::current_exe()?
        .into_os_string()
        .into_string()
        .ok()
        .context("Unreadable app location")
}
fn handler(exe: &str) -> String {
    Path::new(exe)
        .with_file_name("CheckpointShell.dll")
        .to_string_lossy()
        .into_owned()
}

fn class(id: &str) -> String {
    format!(r"Software\Classes\CLSID\{id}")
}

fn owned(user: &RegKey, verb: &RegKey, exe: &str, token: &str, id: &str) -> bool {
    let classic = verb
        .open_subkey("command")
        .and_then(|k| k.get_value::<String, _>(""))
        .is_ok_and(|s| s.eq_ignore_ascii_case(&command(exe, token)));
    let flyout = verb
        .get_value::<String, _>("ExplorerCommandHandler")
        .is_ok_and(|s| s.eq_ignore_ascii_case(id))
        && user
            .open_subkey(format!(r"{}\InprocServer32", class(id)))
            .and_then(|k| k.get_value::<String, _>(""))
            .is_ok_and(|s| s.eq_ignore_ascii_case(&handler(exe)));
    classic || flyout
}

pub fn enabled() -> bool {
    let Ok(exe) = location() else { return false };
    let user = RegKey::predef(HKEY_CURRENT_USER);
    VERBS.iter().all(|(key, token, id)| {
        user.open_subkey(key)
            .is_ok_and(|k| owned(&user, &k, &exe, token, id))
    })
}

pub fn modern() -> bool {
    RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(SETTINGS)
        .and_then(|k| k.get_value::<u32, _>("Modern"))
        .is_ok_and(|n| n == 1)
}

fn remove(user: &RegKey, key: &str) -> Result<()> {
    if let Err(e) = user.delete_subkey_all(key)
        && e.kind() != io::ErrorKind::NotFound
    {
        return Err(e.into());
    }
    Ok(())
}

pub fn set(on: bool) -> Result<()> {
    let user = RegKey::predef(HKEY_CURRENT_USER);
    let exe = location()?;
    let dll = handler(&exe);
    for (key, token, id) in VERBS {
        if let Ok(prior) = user.open_subkey(key) {
            ensure!(
                owned(&user, &prior, &exe, token, id),
                "Another installation owns the Versions menu. Disable it in that copy first."
            );
        }
        if let Ok(c) = user.open_subkey(class(id)) {
            ensure!(
                c.open_subkey("InprocServer32")
                    .and_then(|k| k.get_value::<String, _>(""))
                    .is_ok_and(|s| s.eq_ignore_ascii_case(&dll)),
                "A different copy of the menu is installed."
            );
        }
    }
    user.create_subkey(SETTINGS)?
        .0
        .set_value("Enabled", &u32::from(on))?;
    for (key, token, id) in VERBS {
        remove(&user, key)?;
        remove(&user, &class(id))?;
        if on {
            let (verb, _) = user.create_subkey(key)?;
            verb.set_value("", &"Versions")?;
            verb.set_value("MUIVerb", &"Versions")?;
            verb.set_value("Icon", &format!(r#""{exe}",0"#))?;
            verb.set_value("MultiSelectModel", &"Single")?;
            if Path::new(&dll).is_file() {
                let server = user
                    .create_subkey(format!(r"{}\InprocServer32", class(id)))?
                    .0;
                server.set_value("", &dll)?;
                server.set_value("ThreadingModel", &"Apartment")?;
                verb.set_value("ExplorerCommandHandler", &id)?;
            } else {
                verb.create_subkey("command")?
                    .0
                    .set_value("", &command(&exe, token))?;
            }
        }
    }
    ensure!(enabled() == on, "Explorer settings did not update.");
    Ok(())
}
