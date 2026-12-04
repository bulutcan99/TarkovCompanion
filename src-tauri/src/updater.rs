//! Auto-update (updater.js): checks latest.json on GitHub Releases, verifies the signature,
//! downloads in the background; installs when the user confirms or when the app closes.
//! Unrelated to the game; no account, progress or personal data is sent.
use crate::emit;
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::time::Duration;
use tauri::AppHandle;
use tauri_plugin_updater::{Update, UpdaterExt};
use tc_core::now_ms;

const CHECK_EVERY: Duration = Duration::from_secs(6 * 3600);

struct Up {
    state: Value,
    update: Option<Update>,
    bytes: Option<Vec<u8>>,
}
static UP: Lazy<Mutex<Up>> = Lazy::new(|| {
    Mutex::new(Up {
        state: json!({ "state": "idle", "version": null, "percent": 0, "error": null, "checkedAt": null }),
        update: None,
        bytes: None,
    })
});

fn set(patch: Value) {
    let s = {
        let mut u = UP.lock();
        if let (Some(o), Some(p)) = (u.state.as_object_mut(), patch.as_object()) {
            for (k, v) in p {
                o.insert(k.clone(), v.clone());
            }
        }
        u.state.clone()
    };
    emit("update-status", s.clone(), None);
    if let Ok(f) = std::env::var("TQ_UPDATE_LOG") {
        use std::io::Write;
        if let Ok(mut fh) = std::fs::OpenOptions::new().create(true).append(true).open(f) {
            let _ = writeln!(fh, "{s}");
        }
    }
}
pub fn status() -> Value {
    UP.lock().state.clone()
}
fn state_is(s: &str) -> bool {
    UP.lock().state["state"] == s
}
fn auto_download() -> bool {
    crate::state::ST.lock().settings.get("autoUpdate").and_then(Value::as_bool) != Some(false)
}

/// Disabled in development builds and in self-test
fn disabled_reason() -> Option<&'static str> {
    if cfg!(debug_assertions) && std::env::var("TQ_UPDATE_FORCE").is_err() {
        return Some("dev");
    }
    if std::env::var("TQ_SELFTEST").is_ok() {
        return Some("test");
    }
    None
}

pub fn init(_app: &AppHandle) {
    if let Some(r) = disabled_reason() {
        return set(json!({ "state": "disabled", "error": r }));
    }
    tauri::async_runtime::spawn(async {
        tokio::time::sleep(Duration::from_secs(15)).await; // don't slow down startup
        loop {
            check().await;
            tokio::time::sleep(CHECK_EVERY).await;
        }
    });
}

pub async fn check() -> Value {
    if disabled_reason().is_some() || state_is("checking") || state_is("downloading") || state_is("ready") {
        return status();
    }
    set(json!({ "state": "checking", "error": null }));
    let res = async {
        let updater = crate::app().updater_builder().build()?;
        updater.check().await
    }
    .await;
    match res {
        Ok(Some(u)) => {
            let v = u.version.clone();
            UP.lock().update = Some(u);
            if auto_download() {
                set(json!({ "state": "downloading", "version": v, "percent": 0, "checkedAt": now_ms() }));
                tauri::async_runtime::spawn(download());
            } else {
                set(json!({ "state": "available", "version": v, "percent": 0, "checkedAt": now_ms() }));
            }
        }
        Ok(None) => set(json!({ "state": "latest", "checkedAt": now_ms() })),
        Err(e) => set(json!({ "state": "error", "error": first_line(&e.to_string()) })),
    }
    status()
}
fn first_line(s: &str) -> String {
    s.lines().next().unwrap_or("").chars().take(200).collect()
}

pub async fn download() {
    let Some(u) = UP.lock().update.clone() else { return };
    set(json!({ "state": "downloading", "version": u.version, "percent": 0 }));
    let total = std::sync::Arc::new(Mutex::new((0u64, 0i64)));
    let t2 = total.clone();
    let r = u
        .download(
            move |chunk, len| {
                let mut t = t2.lock();
                t.0 += chunk as u64;
                let pct = len.map(|l| (t.0 as f64 / l as f64 * 100.0).round() as i64).unwrap_or(0);
                if pct != t.1 {
                    t.1 = pct;
                    set(json!({ "percent": pct }));
                }
            },
            || {},
        )
        .await;
    match r {
        Ok(bytes) => {
            UP.lock().bytes = Some(bytes); // signature verified
            set(json!({ "state": "ready", "version": u.version, "percent": 100 }));
        }
        Err(e) => set(json!({ "state": "error", "error": first_line(&e.to_string()) })),
    }
}

/// "Restart and install": the install runs silently and relaunches the app
pub fn install() {
    let (u, b) = {
        let mut g = UP.lock();
        (g.update.clone(), g.bytes.take())
    };
    if let (Some(u), Some(b)) = (u, b) {
        crate::handlers::shutdown();
        if let Err(e) = u.install(b) {
            set(json!({ "state": "error", "error": first_line(&e.to_string()) }));
            return;
        }
        crate::app().restart();
    }
}
/// On app exit: install the downloaded update if there is one
pub fn on_quit() {
    let (u, b) = {
        let mut g = UP.lock();
        (g.update.clone(), g.bytes.take())
    };
    if let (Some(u), Some(b)) = (u, b) {
        let _ = u.install(b);
    }
}
