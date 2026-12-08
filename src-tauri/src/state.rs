//! Settings and progress (the "settings", "progress" and "backups" sections of main.js).
//! Progress format: { version: 2, modes: { [mode]: { quests: {id:{status,source,time}}, objectives: {id:true}, level, setupDone, ... } } }
use crate::emit;
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};
use tc_core::{read_json, user_dir, write_json, MODES};

pub fn settings_file() -> PathBuf {
    user_dir().join("settings.json")
}
pub fn progress_file() -> PathBuf {
    user_dir().join("progress.json")
}
pub fn backup_dir() -> PathBuf {
    user_dir().join("backups")
}

pub struct State {
    pub settings: Map<String, Value>,
    pub progress: Value,
    /// Mode timeline read from the logs [(time, mode)], sorted by time
    pub mode_timeline: Vec<(String, String)>,
    pub log_mode: Option<String>,
}

pub static ST: Lazy<Mutex<State>> = Lazy::new(|| {
    Mutex::new(State { settings: Map::new(), progress: json!({ "version": 2, "modes": {} }), mode_timeline: vec![], log_mode: None })
});

// ---------- auto-detect folders ----------
pub fn log_candidates() -> Vec<PathBuf> {
    let mut out = vec![];
    for d in "CDEFGHIJKLMNOPQRSTUVWXYZ".chars() {
        let r = PathBuf::from(format!("{d}:\\"));
        out.push(r.join("Battlestate Games").join("Escape from Tarkov").join("Logs"));
        out.push(r.join("Battlestate Games").join("EFT").join("Logs"));
        for steam in [r.join("SteamLibrary"), r.join("Steam"), r.join("Program Files (x86)").join("Steam")] {
            out.push(steam.join("steamapps").join("common").join("Escape from Tarkov").join("build").join("logs"));
        }
    }
    out
}
pub fn screenshot_candidates() -> Vec<PathBuf> {
    let home = std::env::var("USERPROFILE").map(PathBuf::from).unwrap_or_default();
    let docs = documents_dir().unwrap_or_else(|| home.join("Documents"));
    vec![
        docs.join("Escape from Tarkov").join("Screenshots"),
        home.join("Documents").join("Escape from Tarkov").join("Screenshots"),
        home.join("OneDrive").join("Documents").join("Escape from Tarkov").join("Screenshots"),
        home.join("OneDrive").join("Belgeler").join("Escape from Tarkov").join("Screenshots"),
    ]
}
pub fn documents_dir() -> Option<PathBuf> {
    use tauri::Manager;
    crate::APP.get().and_then(|a| a.path().document_dir().ok())
}
/// Where the BSG launcher installed the game, from its uninstall entry in the registry (read only).
#[cfg(windows)]
fn launcher_install_dir() -> Option<PathBuf> {
    use windows::core::w;
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ};
    let mut buf = [0u16; 1024];
    let mut len = (buf.len() * 2) as u32;
    let r = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            w!(r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\EscapeFromTarkov"),
            w!("InstallLocation"),
            RRF_RT_REG_SZ,
            None,
            Some(buf.as_mut_ptr().cast()),
            Some(&mut len),
        )
    };
    if r.is_err() {
        return None;
    }
    let n = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    let s = String::from_utf16_lossy(&buf[..n]);
    (!s.trim().is_empty()).then(|| PathBuf::from(s.trim()))
}
#[cfg(not(windows))]
fn launcher_install_dir() -> Option<PathBuf> {
    None
}
/// The game's Logs folder: where the launcher says the game is, else the usual places on every drive
pub fn detect_logs_dir() -> Option<PathBuf> {
    launcher_install_dir().map(|d| d.join("Logs")).filter(|p| p.is_dir()).or_else(|| log_candidates().into_iter().find(|p| p.is_dir()))
}
pub fn detect_shots_dir() -> Option<PathBuf> {
    screenshot_candidates().into_iter().find(|p| p.is_dir())
}
fn default_settings() -> Map<String, Value> {
    let shots = detect_shots_dir().unwrap_or_else(|| screenshot_candidates()[0].clone());
    // not found: left empty, so the setup wizard and the Raids page ask for it
    let logs = detect_logs_dir().unwrap_or_default();
    let mut m = Map::new();
    m.insert("screenshotsDir".into(), json!(shots.to_string_lossy()));
    m.insert("logsDir".into(), json!(logs.to_string_lossy()));
    m.insert("gameMode".into(), json!("auto"));
    m.insert("lang".into(), json!("en"));
    m
}

pub fn load() {
    let mut s = default_settings();
    if let Some(Value::Object(saved)) = read_json(&settings_file()) {
        s.extend(saved);
    }
    // A saved Logs folder that no longer exists (the game moved, or an old default that never existed here):
    // use the detected one instead, so the logs are read without a trip to Settings
    let saved_logs = s.get("logsDir").and_then(Value::as_str).map(PathBuf::from);
    if !saved_logs.as_ref().is_some_and(|p| p.is_dir()) {
        if let Some(d) = detect_logs_dir() {
            s.insert("logsDir".into(), json!(d.to_string_lossy()));
        }
    }
    if let Ok(d) = std::env::var("TQ_SHOTS_DIR") {
        s.insert("screenshotsDir".into(), json!(d));
    }
    if let Ok(l) = std::env::var("TQ_LANG") {
        s.insert("uiLang".into(), json!(l));
        s.insert("lang".into(), json!(l));
    }
    tc_core::i18n::set_lang(s.get("uiLang").and_then(Value::as_str).unwrap_or("en"));
    let progress = load_progress();
    let mut st = ST.lock();
    st.settings = s;
    st.progress = progress;
}

pub fn save_settings(st: &State) {
    let _ = write_json(&settings_file(), &st.settings);
}
pub fn setting_str(k: &str) -> String {
    ST.lock().settings.get(k).and_then(Value::as_str).unwrap_or("").to_string()
}
pub fn shots_dir() -> PathBuf {
    PathBuf::from(setting_str("screenshotsDir"))
}
pub fn logs_dir() -> PathBuf {
    PathBuf::from(setting_str("logsDir"))
}
pub fn data_lang() -> String {
    let l = setting_str("lang");
    if l.is_empty() {
        "en".into()
    } else {
        l
    }
}

// ---------- mode ----------
impl State {
    pub fn active_mode(&self) -> String {
        let gm = self.settings.get("gameMode").and_then(Value::as_str).unwrap_or("auto");
        if MODES.contains(&gm) {
            gm.to_string()
        } else {
            self.log_mode.clone().unwrap_or_else(|| "regular".into())
        }
    }
    pub fn mode_at(&self, time: &str) -> Option<String> {
        let mut m = None;
        for (t, mode) in &self.mode_timeline {
            if t.as_str() <= time {
                m = Some(mode.clone());
            }
        }
        m
    }
    /// The mode's data; created empty if missing
    pub fn mode_data(&mut self, mode: &str) -> &mut Map<String, Value> {
        let modes = self.progress.as_object_mut().unwrap().entry("modes").or_insert_with(|| json!({}));
        let m = modes.as_object_mut().unwrap().entry(mode.to_string()).or_insert_with(empty_mode);
        if !m.is_object() {
            *m = empty_mode();
        }
        let o = m.as_object_mut().unwrap();
        for k in ["quests", "objectives"] {
            if !o.get(k).is_some_and(Value::is_object) {
                o.insert(k.into(), json!({}));
            }
        }
        o
    }
    pub fn progress_payload(&mut self) -> Value {
        let mode = self.active_mode();
        let log_mode = self.log_mode.clone();
        let data = self.mode_data(&mode).clone();
        let mut out = Map::new();
        out.insert("mode".into(), json!(mode));
        out.insert("logMode".into(), json!(log_mode));
        out.extend(data);
        Value::Object(out)
    }
}
pub fn empty_mode() -> Value {
    json!({ "quests": {}, "objectives": {}, "level": null, "setupDone": false })
}

fn load_progress() -> Value {
    let p = read_json(&progress_file()).unwrap_or_else(|| json!({}));
    if p.get("version").and_then(Value::as_i64) != Some(2) {
        // old format (single mode): migrate to PvP
        let mut out = json!({ "version": 2, "modes": {} });
        if let Some(q) = p.get("quests") {
            let mut m = empty_mode();
            m["quests"] = q.clone();
            m["objectives"] = p.get("objectives").cloned().unwrap_or_else(|| json!({}));
            out["modes"]["regular"] = m;
        }
        return out;
    }
    let mut p = p;
    if !p.get("modes").is_some_and(Value::is_object) {
        p["modes"] = json!({});
    }
    p
}
pub fn save_progress(st: &State) {
    let _ = write_json(&progress_file(), &st.progress);
}
/// Progress changed: save and notify windows (except: the window that made the change)
pub fn progress_changed(st: &mut State, except: Option<&str>) -> Value {
    save_progress(st);
    let p = st.progress_payload();
    emit("progress", p.clone(), except);
    p
}

pub fn valid_progress(p: &Value) -> bool {
    p.get("version").and_then(Value::as_i64) == Some(2)
        && p.get("modes").and_then(Value::as_object).is_some_and(|m| m.iter().all(|(k, v)| MODES.contains(&k.as_str()) && v.is_object()))
}

// ---------- backups ----------
pub fn local_stamp() -> String {
    chrono::Local::now().format("%Y-%m-%d_%H-%M-%S").to_string()
}
pub fn backup_progress(tag: &str) -> Option<PathBuf> {
    let src = progress_file();
    if !src.exists() {
        return None;
    }
    let name = if tag.is_empty() { format!("progress-{}.json", local_stamp()) } else { format!("progress-{tag}-{}.json", local_stamp()) };
    let file = backup_dir().join(name);
    std::fs::create_dir_all(backup_dir()).ok()?;
    std::fs::copy(&src, &file).ok()?;
    Some(file)
}
/// Automatic backup on the first launch each day; the last 10 days are kept
pub fn daily_backup() {
    let today = &local_stamp()[..10];
    let _ = std::fs::create_dir_all(backup_dir());
    let list = |dir: &Path| -> Vec<String> {
        let mut v: Vec<String> = std::fs::read_dir(dir)
            .map(|r| {
                r.filter_map(|e| e.ok())
                    .map(|e| e.file_name().to_string_lossy().to_string())
                    .filter(|f| f.starts_with("progress-auto-"))
                    .collect()
            })
            .unwrap_or_default();
        v.sort();
        v
    };
    if !list(&backup_dir()).iter().any(|f| f.starts_with(&format!("progress-auto-{today}"))) {
        backup_progress("auto");
    }
    let all = list(&backup_dir());
    if all.len() > 10 {
        for f in &all[..all.len() - 10] {
            let _ = std::fs::remove_file(backup_dir().join(f));
        }
    }
}
