//! IPC handlers (counterparts of ipcMain.handle in main.js). Channel names are the same as in Electron.
use crate::state::{self, ST};
use crate::{app, emit, overlays, updater, watch};
use anyhow::{anyhow, Result};
use serde_json::{json, Map, Value};
use std::path::PathBuf;
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use tc_core::{is_hex24, now_ms, rand_hex, read_json, user_dir, write_json, J, MODES, T};

pub fn start(_app: &AppHandle) {
    watch::restart();
    // production timers
    tauri::async_runtime::spawn(async {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(5)).await;
            check_timers();
        }
    });
    crate::services::start();
}
pub fn shutdown() {
    overlays::dispose();
    crate::services::stop();
    watch::stop();
}
pub fn phone_notify() {
    crate::services::phone_notify();
}

pub fn open_external(url: &str) {
    if url.starts_with("https://") {
        let _ = app().opener().open_url(url, None::<&str>);
    }
}

fn arg_bool(a: &Value, k: &str) -> bool {
    a.get(k).and_then(Value::as_bool).unwrap_or(false)
}

pub async fn dispatch(sender: &str, ch: &str, a: Value) -> Result<Value> {
    // mode-dependent requests wait for the first log scan
    if matches!(
        ch,
        "data:tasks"
            | "data:traders"
            | "data:hideout"
            | "data:items"
            | "data:intel"
            | "data:guns"
            | "data:mapLayers"
            | "progress:get"
            | "raids:get"
            | "session:get"
    ) {
        watch::initial_scan_done().await;
    }
    Ok(match ch {
        // ---------- settings ----------
        // Windows notification from the page (price alerts, trader restocks); the webview's own Notification API isn't exposed
        "app:notify" => {
            let cut = |k: &str, n: usize| a.s(k).unwrap_or("").chars().take(n).collect::<String>();
            notify(&cut("title", 80), &cut("body", 300));
            json!(true)
        }
        "settings:get" => settings_get(),
        "settings:set" => settings_set(&a)?,
        "settings:browse" => {
            let cur = a.as_str().map(PathBuf::from).filter(|p| p.is_dir());
            let mut d = app().dialog().file();
            if let Some(c) = cur {
                d = d.set_directory(c);
            }
            let r = tokio::task::spawn_blocking(move || d.blocking_pick_folder()).await?;
            json!(r.and_then(|p| p.into_path().ok()).map(|p| p.to_string_lossy().to_string()))
        }
        "logs:info" => tokio::task::spawn_blocking(watch::logs_info).await?,
        "settings:detect" => json!({
            "logsDir": state::detect_logs_dir().map(|p| p.to_string_lossy().to_string()),
            "screenshotsDir": state::detect_shots_dir().map(|p| p.to_string_lossy().to_string()),
        }),

        // ---------- progress ----------
        "progress:get" => ST.lock().progress_payload(),
        "progress:setQuests" => {
            let mut st = ST.lock();
            let mode = st.active_mode();
            let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
            let m = st.mode_data(&mode);
            for it in a.as_array().cloned().unwrap_or_default() {
                let id = it.s("id").unwrap_or("");
                if !is_hex24(id) {
                    continue;
                }
                match it.get("status").filter(|s| !s.is_null() && s.as_str() != Some("")) {
                    Some(status) => {
                        // "bulk": marked with the setup wizard or a whole chain; not counted in the weekly pace
                        let source = if it.get("bulk").and_then(Value::as_bool) == Some(true) { "bulk" } else { "manual" };
                        m["quests"][id] = json!({ "status": status, "source": source, "time": now });
                    }
                    None => {
                        m["quests"].as_object_mut().unwrap().remove(id);
                    }
                }
            }
            state::progress_changed(&mut st, Some(sender))
        }
        "progress:setObjective" => {
            let mut st = ST.lock();
            let mode = st.active_mode();
            let m = st.mode_data(&mode);
            let id = a.s("id").unwrap_or("").to_string();
            // count: which step you are on in a multi-step objective (e.g. 5 kills); tracked manually
            if let Some(c) = a.get("count").and_then(Value::as_i64).filter(|c| (0..=10000).contains(c)) {
                if !id.is_empty() {
                    let oc = m.entry("objCounts").or_insert_with(|| json!({}));
                    if c > 0 {
                        oc[&id] = json!(c);
                    } else if let Some(o) = oc.as_object_mut() {
                        o.remove(&id);
                    }
                }
            }
            if arg_bool(&a, "done") {
                m["objectives"][&id] = json!(true);
            } else {
                m["objectives"].as_object_mut().unwrap().remove(&id);
            }
            state::progress_changed(&mut st, Some(sender))
        }
        "progress:setMeta" => {
            let mut st = ST.lock();
            let mode = st.active_mode();
            let m = st.mode_data(&mode);
            // itemHave: { item, count 0-9999 } — number of items the user has collected
            if let Some(ih) = a.get("itemHave") {
                let item = ih.s("item").unwrap_or("");
                if let Some(c) = ih.get("count").and_then(Value::as_i64).filter(|c| (0..=9999).contains(c)) {
                    if is_hex24(item) {
                        let items = m.entry("items").or_insert_with(|| json!({}));
                        if c > 0 {
                            items[item] = json!(c);
                        } else if let Some(o) = items.as_object_mut() {
                            o.remove(item);
                        }
                    }
                }
            }
            // itemFir: { item, count 0-9999 } — how many of the collected ones are found in raid
            if let Some(ih) = a.get("itemFir") {
                let item = ih.s("item").unwrap_or("");
                if let Some(c) = ih.get("count").and_then(Value::as_i64).filter(|c| (0..=9999).contains(c)) {
                    if is_hex24(item) {
                        let items = m.entry("itemsFir").or_insert_with(|| json!({}));
                        if c > 0 {
                            items[item] = json!(c);
                        } else if let Some(o) = items.as_object_mut() {
                            o.remove(item);
                        }
                    }
                }
            }
            // stationLevel: { station, level 0-6 }
            if let Some(sl) = a.get("stationLevel") {
                let s = sl.s("station").unwrap_or("");
                if let Some(l) = sl.get("level").and_then(Value::as_i64).filter(|l| (0..=6).contains(l)) {
                    if is_hex24(s) {
                        m.entry("hideout").or_insert_with(|| json!({}))[s] = json!(l);
                    }
                }
            }
            match a.get("level") {
                Some(Value::Null) => {
                    m.insert("level".into(), Value::Null);
                }
                Some(l) if l.as_i64().is_some_and(|l| (1..=100).contains(&l)) => {
                    m.insert("level".into(), l.clone());
                }
                _ => {}
            }
            if let Some(b) = a.get("setupDone").and_then(Value::as_bool) {
                m.insert("setupDone".into(), json!(b));
            }
            // traderLevel: { trader: 'prapor', level 1-6 | null }
            if let Some(tl) = a.get("traderLevel") {
                let t = tl.s("trader").unwrap_or("");
                if t.len() >= 2 && t.len() <= 40 && t.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') {
                    let tls = m.entry("traderLevels").or_insert_with(|| json!({}));
                    match tl.get("level").and_then(Value::as_i64).filter(|v| (1..=6).contains(v)) {
                        Some(v) => tls[t] = json!(v),
                        None => {
                            if let Some(o) = tls.as_object_mut() {
                                o.remove(t);
                            }
                        }
                    }
                }
            }
            state::progress_changed(&mut st, Some(sender))
        }
        "progress:export" => {
            let stamp = chrono::Local::now().format("%Y-%m-%d");
            let docs = state::documents_dir().unwrap_or_else(user_dir);
            let d = app()
                .dialog()
                .file()
                .set_title(T!("İlerlemeyi dışa aktar"))
                .set_directory(docs)
                .set_file_name(format!("tarkov-yardimci-ilerleme-{stamp}.json"))
                .add_filter("JSON", &["json"]);
            let r = tokio::task::spawn_blocking(move || d.blocking_save_file()).await?;
            match r.and_then(|p| p.into_path().ok()) {
                Some(p) => {
                    // the whole profile: progress, kits and the page settings the window keeps (builds, favourites,
                    // price alerts, filters); folder paths stay out, they belong to this PC
                    let progress = ST.lock().progress.clone();
                    let kits = read_json(&user_dir().join("kits.json")).unwrap_or(Value::Null);
                    write_json(
                        &p,
                        &json!({ "app": "tarkov-yardimci", "format": 2, "exportedAt": chrono::Utc::now().to_rfc3339(),
                                 "progress": progress, "kits": kits, "ui": a.get("ui").cloned().unwrap_or(Value::Null) }),
                    )?;
                    json!({ "ok": true, "file": p.to_string_lossy() })
                }
                None => json!({ "ok": false }),
            }
        }
        "progress:import" => {
            let d = app().dialog().file().set_title(T!("İlerlemeyi içe aktar")).add_filter("JSON", &["json"]);
            let r = tokio::task::spawn_blocking(move || d.blocking_pick_file()).await?;
            let Some(p) = r.and_then(|p| p.into_path().ok()) else { return Ok(json!({ "ok": false })) };
            let d = read_json(&p).unwrap_or(Value::Null);
            let (kits, ui) = (d.get("kits").cloned(), d.get("ui").cloned());
            let prog = d.get("progress").cloned().unwrap_or(d);
            if !state::valid_progress(&prog) {
                return Ok(json!({ "ok": false, "error": T!("Bu dosya Tarkov Companion ilerleme dosyası değil.") }));
            }
            let backup = state::backup_progress("ice-aktarma-oncesi");
            let mut st = ST.lock();
            st.progress = prog;
            state::progress_changed(&mut st, None);
            // kits and page settings come back to the window, which restores them (kits:save, localStorage)
            json!({ "ok": true, "backup": backup, "kits": kits, "ui": ui })
        }
        // the setup wizard starts over: a copy is kept first
        "progress:backup" => json!({ "backup": state::backup_progress("kurulum-oncesi") }),
        "progress:reset" => {
            // New wipe or prestige: only the selected mode's progress is reset
            let backup = state::backup_progress("sifirlama-oncesi");
            let mut st = ST.lock();
            let mode = st.active_mode();
            let level =
                if arg_bool(&a, "keepLevel") { st.mode_data(&mode).get("level").cloned().unwrap_or(Value::Null) } else { Value::Null };
            let mut fresh = state::empty_mode();
            fresh["level"] = level;
            fresh["resetAt"] = json!(chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true));
            st.progress["modes"][&mode] = fresh;
            state::progress_changed(&mut st, None);
            json!({ "ok": true, "backup": backup, "mode": mode })
        }
        "progress:backups" => {
            let mut list: Vec<String> = std::fs::read_dir(state::backup_dir())
                .map(|r| {
                    r.filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().to_string()).filter(|f| f.ends_with(".json")).collect()
                })
                .unwrap_or_default();
            list.sort();
            list.reverse();
            list.truncate(30);
            json!({ "dir": state::backup_dir(), "list": list })
        }
        "progress:openBackups" => {
            let _ = std::fs::create_dir_all(state::backup_dir());
            let _ = app().opener().open_path(state::backup_dir().to_string_lossy(), None::<&str>);
            json!("")
        }

        // ---------- production timers (the game doesn't write them to logs; the user says "I started it") ----------
        "timers:add" => {
            let mut st = ST.lock();
            let mode = st.active_mode();
            let secs = a.n("seconds").unwrap_or(0.0);
            let m = st.mode_data(&mode);
            let timers = m.entry("timers").or_insert_with(|| json!([])).as_array_mut().unwrap();
            if timers.len() < 30 && secs > 0.0 && secs < 30.0 * 24.0 * 3600.0 {
                let craft: String = a
                    .get("craftId")
                    .map(|v| v.as_str().map(String::from).unwrap_or_else(|| v.to_string()))
                    .unwrap_or_default()
                    .chars()
                    .take(40)
                    .collect();
                let name: String = a.s("name").unwrap_or("").chars().take(120).collect();
                timers.push(json!({ "id": rand_hex(6), "craftId": craft, "name": name, "endsAt": now_ms() + (secs * 1000.0) as i64, "notified": false }));
                state::progress_changed(&mut st, Some(sender))
            } else {
                st.progress_payload()
            }
        }
        "timers:remove" => {
            let mut st = ST.lock();
            let mode = st.active_mode();
            let id = a.as_str().unwrap_or("").to_string();
            if let Some(t) = st.mode_data(&mode).get_mut("timers").and_then(Value::as_array_mut) {
                t.retain(|x| x.s("id") != Some(&id));
            }
            state::progress_changed(&mut st, Some(sender))
        }

        // ---------- your own markers (per map, independent of modes) ----------
        "markers:get" => {
            let map = a.as_str().unwrap_or("");
            read_json(&markers_file()).and_then(|m| m.get(map).cloned()).unwrap_or_else(|| json!([]))
        }
        "markers:set" => {
            let map = a.s("map").unwrap_or("").to_string();
            let mut all = read_json(&markers_file()).filter(Value::is_object).unwrap_or_else(|| json!({}));
            let list: Vec<Value> = a
                .arr("list")
                .iter()
                .take(500)
                .map(|m| {
                    let p = m.get("position").cloned().unwrap_or(Value::Null);
                    let num = |k: &str| p.get(k).and_then(Value::as_f64).unwrap_or(0.0);
                    json!({
                        "id": m.get("id").map(|v| v.as_str().map(String::from).unwrap_or_else(|| v.to_string())).unwrap_or_default().chars().take(40).collect::<String>(),
                        "name": m.s("name").unwrap_or("").chars().take(80).collect::<String>(),
                        "position": { "x": num("x"), "y": num("y"), "z": num("z") },
                    })
                })
                .collect();
            all[&map] = json!(list);
            write_json(&markers_file(), &all)?;
            emit("markers", json!({ "map": map, "list": list }), Some(sender));
            json!(list)
        }

        // ---------- bug reports: the app's own log, nothing is sent ----------
        "app:openLogs" => {
            let _ = std::fs::create_dir_all(tc_core::applog::dir());
            let _ = app().opener().open_path(tc_core::applog::dir().to_string_lossy(), None::<&str>);
            Value::Null
        }
        // an error from a page (window.onerror, unhandled promise)
        "app:log" => {
            let msg: String = a.as_str().unwrap_or("").chars().take(600).collect();
            tc_core::applog::error(&format!("page:{sender}"), msg);
            Value::Null
        }
        "app:ocrInfo" => {
            let lang = tokio::task::spawn_blocking(|| tc_vision::ocr::ocr_language().unwrap_or_default()).await?;
            json!({ "lang": lang, "english": lang.to_ascii_lowercase().starts_with("en") })
        }
        "app:diagnostics" => tokio::task::spawn_blocking(diagnostics).await?,
        // "What's new" after an update: this version's lines from CHANGELOG.md (built into the app)
        "app:changelog" => {
            let ver = app().package_info().version.to_string();
            json!({ "version": ver, "lines": changelog_section(include_str!("../../CHANGELOG.md"), &ver) })
        }
        "app:openExternal" => {
            if let Some(u) = a.as_str().and_then(|s| url::Url::parse(s).ok()) {
                if u.scheme() == "https" {
                    open_external(u.as_str());
                }
            }
            Value::Null
        }
        "map:select" => {
            watch::set_selected_map(a.as_str().map(String::from));
            emit("map-select", a, Some(sender));
            Value::Null
        }
        "state:get" => watch::state_payload(),
        "status:get" => watch::status_payload(),
        "raids:get" => watch::raids_payload(),
        "session:get" => watch::session_summary(),

        // ---------- overlays ----------
        "overlay:toggle" => {
            let k = a.as_str().unwrap_or("").to_string();
            on_main(move || overlays::toggle(&k)).await;
            overlays::state()
        }
        "overlay:lock" => {
            let v = a.as_bool().unwrap_or(true);
            on_main(move || overlays::set_locked(v)).await;
            overlays::state()
        }
        "overlay:seeThrough" => {
            let k = a.as_str().unwrap_or("").to_string();
            on_main(move || overlays::toggle_see_through(&k)).await;
            overlays::state()
        }
        "overlay:state" => overlays::state(),
        "hotkeys:pause" => overlays::pause_keys(a.as_bool().unwrap_or(false)),
        "tip:size" => {
            overlays::tip_size(sender, a.as_f64().unwrap_or(150.0));
            json!(true)
        }

        // ---------- update ----------
        "update:check" => updater::check().await,
        "update:download" => {
            tauri::async_runtime::spawn(updater::download());
            updater::status()
        }
        "update:install" => {
            tauri::async_runtime::spawn(updater::update_now()); // downloads first if needed
            updater::status()
        }

        "selftest:report" => {
            crate::selftest::report(&a);
            Value::Null
        }

        // data, recognition, kit, squad, phone, stats
        _ => return crate::services::dispatch(sender, ch, a).await,
    })
}

/// Window operations run on the main thread
pub async fn on_main<F: FnOnce() + Send + 'static>(f: F) {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let _ = app().run_on_main_thread(move || {
        f();
        let _ = tx.send(());
    });
    let _ = rx.await;
}

fn markers_file() -> PathBuf {
    user_dir().join("markers.json")
}

fn folder_info(dir: &str, kind: &str) -> Value {
    let p = PathBuf::from(dir);
    if !p.is_dir() {
        return json!({ "ok": false, "text": T!("Klasör bulunamadı") });
    }
    match std::fs::read_dir(&p) {
        Ok(r) => {
            let names: Vec<String> = r.filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().to_string()).collect();
            if kind == "logs" {
                let n = names.iter().filter(|x| x.starts_with("log_")).count();
                json!({ "ok": n > 0, "text": T!("{n} log oturumu bulundu", n = n) })
            } else {
                let n = names.iter().filter(|x| watch::is_position_shot(x)).count();
                json!({ "ok": true, "text": T!("{n} konumlu ekran görüntüsü (toplam {total} dosya)", n = n, total = names.len()) })
            }
        }
        Err(e) => json!({ "ok": false, "text": e.to_string() }),
    }
}

/// "Copy diagnostics": a plain text block the user pastes into a bug report themselves. Versions, whether the
/// folders were found, the OCR language and the last log lines; the user's profile folder is written as %USERPROFILE%.
fn diagnostics() -> Value {
    let (s, mode) = {
        let st = ST.lock();
        (st.settings.clone(), st.active_mode())
    };
    let home = std::env::var("USERPROFILE").unwrap_or_default();
    let home_fwd = home.replace('\\', "/");
    let mask =
        |t: &str| if home.is_empty() { t.to_string() } else { t.replace(&home, "%USERPROFILE%").replace(&home_fwd, "%USERPROFILE%") };
    let dir_line = |k: &str| {
        let p = s.get(k).and_then(Value::as_str).unwrap_or("");
        let found = !p.is_empty() && std::path::Path::new(p).is_dir();
        format!("{k}: {} ({})", if p.is_empty() { "-".into() } else { mask(p) }, if found { "found" } else { "NOT FOUND" })
    };
    let os = std::process::Command::new("cmd")
        .args(["/C", "ver"])
        .creation_flags_no_window()
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();
    let ocr = tc_vision::ocr::ocr_language().unwrap_or_else(|e| format!("error: {e}"));
    let mut out = vec![
        format!("Tarkov Companion {}", app().package_info().version),
        format!("Windows: {os}"),
        format!("Game mode: {mode} (setting: {})", s.get("gameMode").and_then(Value::as_str).unwrap_or("auto")),
        format!("UI language: {}", s.get("uiLang").and_then(Value::as_str).unwrap_or("en")),
        dir_line("logsDir"),
        dir_line("screenshotsDir"),
        format!("OCR language: {ocr}"),
        String::new(),
        "Last log lines:".into(),
    ];
    out.extend(tc_core::applog::tail(40).iter().map(|l| mask(l)));
    json!(out.join("\n"))
}

/// The lines under `## <version> (date)` up to the next `## ` heading
pub(crate) fn changelog_section(text: &str, ver: &str) -> Vec<String> {
    let head = format!("## {ver} ");
    let mut lines = text.lines().skip_while(|l| !(l.starts_with(&head) || *l == format!("## {ver}"))).skip(1);
    let mut out = vec![];
    for l in lines.by_ref() {
        if l.starts_with("## ") {
            break;
        }
        if !l.trim().is_empty() {
            out.push(l.to_string());
        }
    }
    out
}

/// `Command` without a console window flashing up (release builds are GUI apps)
trait NoWindow {
    fn creation_flags_no_window(&mut self) -> &mut Self;
}
impl NoWindow for std::process::Command {
    fn creation_flags_no_window(&mut self) -> &mut Self {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            self.creation_flags(0x0800_0000) // CREATE_NO_WINDOW
        }
        #[cfg(not(windows))]
        self
    }
}

fn settings_get() -> Value {
    let (mut s, mode, log_mode) = {
        let st = ST.lock();
        (st.settings.clone(), st.active_mode(), st.log_mode.clone())
    };
    let logs = s.get("logsDir").and_then(Value::as_str).unwrap_or("").to_string();
    let shots = s.get("screenshotsDir").and_then(Value::as_str).unwrap_or("").to_string();
    s.insert("appVersion".into(), json!(app().package_info().version.to_string()));
    s.insert("update".into(), updater::status());
    s.insert("activeMode".into(), json!(mode));
    s.insert("logMode".into(), json!(log_mode));
    s.insert("info".into(), json!({ "logs": folder_info(&logs, "logs"), "shots": folder_info(&shots, "shots") }));
    Value::Object(s)
}

fn settings_set(patch: &Value) -> Result<Value> {
    let mut clean = Map::new();
    if let Some(v) = patch.s("screenshotsDir") {
        clean.insert("screenshotsDir".into(), json!(v));
    }
    if let Some(v) = patch.s("logsDir") {
        clean.insert("logsDir".into(), json!(v));
    }
    if let Some(v) = patch.s("gameMode").filter(|m| *m == "auto" || MODES.contains(m)) {
        clean.insert("gameMode".into(), json!(v));
    }
    if let Some(v) = patch.s("scanDisplay").filter(|m| *m == "tip" || *m == "window") {
        clean.insert("scanDisplay".into(), json!(v));
    }
    if let Some(v) = patch.get("betaUpdates").and_then(Value::as_bool) {
        clean.insert("betaUpdates".into(), json!(v));
    }
    if let Some(v) = patch.get("cleanPositionShots").and_then(Value::as_bool) {
        clean.insert("cleanPositionShots".into(), json!(v));
    }
    // UI language; the language of the tarkov.dev data (quest/item names) follows it
    let cur_lang = ST.lock().settings.get("uiLang").and_then(Value::as_str).unwrap_or("en").to_string();
    let lang_changed = patch.s("uiLang").filter(|l| tc_core::i18n::LANGS.contains(l) && *l != cur_lang).map(String::from);
    if let Some(l) = &lang_changed {
        clean.insert("uiLang".into(), json!(l));
        clean.insert("lang".into(), json!(l));
    }
    if let Some(h) = patch.get("hotkeys").and_then(Value::as_object) {
        let re = regex::Regex::new(r"^([A-Za-z0-9]+\+)*[A-Za-z0-9]+$|^$").unwrap();
        let mut hk = Map::new();
        for (k, _) in overlays::DEFAULT_KEYS.iter() {
            if let Some(v) = h.get(*k).and_then(Value::as_str) {
                if v.len() <= 40 && re.is_match(v) {
                    hk.insert(k.to_string(), json!(v));
                }
            }
        }
        clean.insert("hotkeys".into(), Value::Object(hk));
    }
    let (before, after) = {
        let mut st = ST.lock();
        let before = st.active_mode();
        for (k, v) in clean.clone() {
            st.settings.insert(k, v);
        }
        state::save_settings(&st);
        (before, st.active_mode())
    };
    if clean.contains_key("hotkeys") {
        overlays::register_keys();
    }
    if clean.contains_key("screenshotsDir") || clean.contains_key("logsDir") {
        watch::restart();
    }
    if after != before {
        let p = ST.lock().progress_payload();
        emit("mode", p, None);
    }
    if let Some(l) = lang_changed {
        tc_core::i18n::set_lang(&l);
        crate::services::lang_changed();
        // reload all windows with the new language (the translation pack is loaded in the init script)
        tauri::async_runtime::spawn(async {
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            crate::reload_all_windows();
        });
    }
    Ok(json!(true))
}

fn check_timers() {
    let mut fired = vec![];
    {
        let mut st = ST.lock();
        let now = now_ms();
        if let Some(modes) = st.progress.get_mut("modes").and_then(Value::as_object_mut) {
            for (mode, m) in modes.iter_mut() {
                for t in m.get_mut("timers").and_then(Value::as_array_mut).into_iter().flatten() {
                    if t.b("notified") || t.get("endsAt").and_then(Value::as_i64).unwrap_or(i64::MAX) > now {
                        continue;
                    }
                    t["notified"] = json!(true);
                    let label = match mode.as_str() {
                        "regular" => "PvP",
                        "pve" => "PvE",
                        "pvp-season" => "Season",
                        o => o,
                    };
                    let scav = t.s("craftId") == Some("scav");
                    fired.push((scav, format!("{} ({label})", t.s("name").unwrap_or(""))));
                }
            }
        }
        if !fired.is_empty() {
            state::progress_changed(&mut st, None);
        }
    }
    for (scav, body) in fired {
        let title = if scav { T!("Scav hazır") } else { T!("Üretim bitti") };
        let _ = app().notification().builder().title(title).body(body).show();
    }
}

pub fn notify(title: &str, body: &str) {
    let _ = app().notification().builder().title(title).body(body).show();
}

pub fn scan_now() {
    crate::services::scan_now();
}
pub fn open_last_scanned(kind: &str) {
    crate::services::open_last_scanned(kind.to_string());
}

#[allow(dead_code)]
fn bad(msg: &str) -> anyhow::Error {
    anyhow!(msg.to_string())
}

#[cfg(test)]
mod changelog_tests {
    #[test]
    fn section_of_one_version() {
        let t = "# Changelog\n\n## 1.2.0 (2026-12-09)\n- A\n  - a1\n\n## 1.1.0 (2026-12-01)\n- B\n";
        assert_eq!(super::changelog_section(t, "1.2.0"), vec!["- A", "  - a1"]);
        assert_eq!(super::changelog_section(t, "1.1.0"), vec!["- B"]);
        assert!(super::changelog_section(t, "1.0.0").is_empty());
    }
}
