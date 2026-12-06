//! Screenshot and log watchers (the "screenshot watcher", "log watcher" and "raid history" sections of main.js).
//! The game's files are opened READ-ONLY only; reading resumes where it left off.
use crate::emit;
use crate::state::{self, ST};
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tc_core::{mtime_ms, now_ms, read_json, user_dir, write_json, J};
use tc_logs::{
    merge_raids, parse_application_log, parse_backend_log, parse_network_log, parse_push_log, parse_screenshot_name,
    position_shots_in_raid, raid_time_ms, RaidTracker, Session, MAX_RAIDS,
};

#[derive(Default)]
struct W {
    // screenshots
    last_screens: Vec<Value>, // newest first, at most 50
    shots_ok: bool,
    seen: HashSet<String>,
    // logs
    offsets: HashMap<PathBuf, u64>,
    last_raid: Option<Value>,
    log_status: (Option<String>, bool),
    game_running: bool,
    trackers: HashMap<String, RaidTracker>,
    raid_store: Option<Vec<Value>>,
    selected_map: Option<String>,
    /// start (ms) of the first raid of a transit chain / reconnect not yet followed by a return to the menu
    cleanup_from: Option<f64>,
}
static WS: Lazy<Mutex<W>> = Lazy::new(|| Mutex::new(W::default()));
static GEN: AtomicU64 = AtomicU64::new(0);
static INITIAL: Lazy<tokio::sync::watch::Sender<bool>> = Lazy::new(|| tokio::sync::watch::channel(true).0);
static SESSION: Lazy<Session> = Lazy::new(|| {
    Session::new(user_dir().join("session.json"), crate::core_emit(), Box::new(|map: &str| crate::services::raid_minutes(map)))
});
static RAID_SAVE: AtomicU64 = AtomicU64::new(0);

fn raids_file() -> PathBuf {
    user_dir().join("raids.json")
}

pub fn is_position_shot(name: &str) -> bool {
    parse_screenshot_name(name).is_some()
}

/// The mode is unknown until the first log scan finishes: mode-dependent requests wait for it
pub async fn initial_scan_done() {
    let mut rx = INITIAL.subscribe();
    let _ = tokio::time::timeout(Duration::from_secs(60), rx.wait_for(|done| *done)).await;
}

pub fn stop() {
    GEN.fetch_add(1, Ordering::SeqCst);
    SESSION.flush();
}

pub fn restart() {
    let gen = GEN.fetch_add(1, Ordering::SeqCst) + 1;
    {
        let mut w = WS.lock();
        w.seen.clear();
        w.last_screens.clear();
        w.offsets.clear();
        w.trackers.clear();
        if w.raid_store.is_none() {
            w.raid_store =
                Some(read_json(&raids_file()).and_then(|d| d.get("raids").and_then(Value::as_array).cloned()).unwrap_or_default());
        }
    }
    {
        let mut st = ST.lock();
        st.mode_timeline.clear();
        st.log_mode = None;
    }
    let _ = INITIAL.send(false);
    tauri::async_runtime::spawn(async move {
        scan_screenshots(true);
        scan_logs(true).await;
        let _ = INITIAL.send(true);
        // so the raid timer knows map durations (in the background, from cache)
        tauri::async_runtime::spawn(async {
            tokio::time::sleep(Duration::from_secs(3)).await;
            crate::services::prefetch_intel().await;
        });
        let mut tick = 0u64;
        while GEN.load(Ordering::SeqCst) == gen {
            tokio::time::sleep(Duration::from_millis(200)).await;
            tick += 1;
            if GEN.load(Ordering::SeqCst) != gen {
                break;
            }
            // screenshots: 5 times a second (only the folder's file names are read, so the position follows a new
            // screenshot almost at once), logs: every 2 s
            scan_screenshots(false);
            if tick.is_multiple_of(10) {
                scan_logs(false).await;
            }
        }
    });
}

// ---------- screenshots (NAMES only; menu screenshots go to the kit check) ----------
fn scan_screenshots(initial: bool) {
    let dir = state::shots_dir();
    let names: Vec<String> = match std::fs::read_dir(&dir) {
        Ok(r) => r.filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().to_string()).collect(),
        Err(_) => {
            WS.lock().shots_ok = false;
            return;
        }
    };
    let mut fresh = vec![];
    let mut menu = vec![];
    {
        let mut w = WS.lock();
        w.shots_ok = true;
        for name in names {
            if !w.seen.insert(name.clone()) {
                continue;
            }
            match parse_screenshot_name(&name) {
                Some(mut p) => {
                    p["mtime"] = json!(mtime_ms(&dir.join(&name)).unwrap_or(0));
                    fresh.push(p);
                }
                None => {
                    if !initial && crate::services::is_menu_shot(&name) {
                        menu.push(name); // taken in the menu: kit check
                    }
                }
            }
        }
    }
    if !menu.is_empty() && current_raid().is_none() {
        emit("kit-shot", json!({ "names": menu, "at": now_ms() }), None);
    }
    if fresh.is_empty() {
        return;
    }
    let mt = |v: &Value| v.get("mtime").and_then(Value::as_i64).unwrap_or(0);
    let screens = {
        let mut w = WS.lock();
        let mut all = fresh.clone();
        all.append(&mut w.last_screens);
        all.sort_by_key(|v| std::cmp::Reverse(mt(v)));
        all.truncate(50);
        w.last_screens = all.clone();
        all
    };
    if initial {
        emit("screens", screens, None);
    } else {
        fresh.sort_by_key(mt);
        for f in fresh {
            emit("position", f, None);
        }
        crate::services::squad_update(); // if squad is on, share the new position
    }
}

// ---------- logs ----------
/// Read the new part of the file (whole lines); read-only
fn read_new(file: &Path) -> String {
    let start = WS.lock().offsets.get(file).copied().unwrap_or(0);
    let Ok(mut fh) = std::fs::OpenOptions::new().read(true).open(file) else { return String::new() };
    let size = fh.metadata().map(|m| m.len()).unwrap_or(0);
    let start = if size < start { 0 } else { start };
    if size == start {
        return String::new();
    }
    let mut buf = Vec::with_capacity((size - start) as usize);
    if fh.seek(SeekFrom::Start(start)).is_err() || fh.take(size - start).read_to_end(&mut buf).is_err() {
        return String::new();
    }
    // the last line may be incomplete
    let Some(last_nl) = buf.iter().rposition(|&b| b == b'\n') else { return String::new() };
    WS.lock().offsets.insert(file.to_path_buf(), start + last_nl as u64 + 1);
    String::from_utf8_lossy(&buf[..=last_nl]).into_owned()
}

fn mode_at(time: &str) -> Option<String> {
    ST.lock().mode_at(time)
}

/// Quest event is applied to progress (a newer manual change is not overwritten)
fn apply_quest_event(ev: &Value, live: bool) -> bool {
    let time = ev.s("time").unwrap_or("");
    let quest = ev.s("questId").unwrap_or("").to_string();
    let ev_time = chrono::NaiveDateTime::parse_from_str(&time.replace(' ', "T"), "%Y-%m-%dT%H:%M:%S%.f")
        .ok()
        .and_then(|t| t.and_local_timezone(chrono::Local).earliest())
        .map(|t| t.with_timezone(&chrono::Utc).to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
        .unwrap_or_default();
    let mut st = ST.lock();
    let mode = st.mode_at(time).unwrap_or_else(|| st.active_mode());
    let active = st.active_mode();
    let m = st.mode_data(&mode);
    if let Some(r) = m.get("resetAt").and_then(Value::as_str) {
        if ev_time.as_str() < r {
            return false; // new wipe / prestige: old log events don't count
        }
    }
    if let Some(cur) = m["quests"].get(&quest) {
        let ct = cur.s("time").unwrap_or("");
        if !ct.is_empty() && ct >= ev_time.as_str() && (cur.s("source") == Some("manual") || ct > ev_time.as_str()) {
            return false;
        }
    }
    m["quests"][&quest] = json!({ "status": ev.get("status").cloned().unwrap_or(Value::Null), "source": "log", "time": ev_time });
    drop(st);
    if live && mode == active {
        emit("quest-event", ev.clone(), None);
    }
    true
}

/// Is the game still open? The backend log writes a keepalive about every 2.5 minutes even during a raid.
fn game_running_in(dir: &Path, files: &[String]) -> bool {
    files.iter().find(|f| is_log(f, "backend")).and_then(|b| mtime_ms(&dir.join(b))).is_some_and(|m| now_ms() - m < 5 * 60 * 1000)
}
/// "<prefix> <kind>_<number>.log"
fn is_log(f: &str, kind: &str) -> bool {
    let Some(rest) = f.strip_suffix(".log") else { return false };
    let Some(i) = rest.rfind(&format!(" {kind}_")) else { return false };
    let n = &rest[i + kind.len() + 2..];
    !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()) && rest[..i].len() + kind.len() + 2 + n.len() == rest.len()
}

async fn scan_logs(initial: bool) {
    let logs = state::logs_dir();
    let mut folders: Vec<String> = match std::fs::read_dir(&logs) {
        Ok(r) => r
            .filter_map(|e| e.ok())
            .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|n| n.starts_with("log_"))
            .collect(),
        Err(_) => {
            WS.lock().log_status = (None, false);
            return;
        }
    };
    folders.sort();
    let last = folders.last().cloned();
    WS.lock().log_status = (last.clone(), true);
    // first scan: the whole history. When live, the last two folders: so the end of the old one is read too after the game restarts
    let targets: Vec<String> = if initial { folders.clone() } else { folders.iter().rev().take(2).rev().cloned().collect() };
    let prev_active = ST.lock().active_mode();
    let raids_before = current_raid().map(|v| v.to_string());
    let mut changed = false;
    let mut finished = vec![];
    for folder in targets {
        let dir = logs.join(&folder);
        let mut files: Vec<String> = match std::fs::read_dir(&dir) {
            Ok(r) => r.filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().to_string()).collect(),
            Err(_) => continue,
        };
        files.sort();
        let pick = |kind: &str| -> Vec<PathBuf> { files.iter().filter(|f| is_log(f, kind)).map(|f| dir.join(f)).collect() };
        // Order matters: first mode (backend), then map (application), then quest events (push)
        for full in pick("backend") {
            for ev in parse_backend_log(&read_new(&full)) {
                let mut st = ST.lock();
                let (t, m) = (ev.s("time").unwrap_or("").to_string(), ev.s("mode").unwrap_or("").to_string());
                st.mode_timeline.push((t, m));
                st.mode_timeline.sort_by(|a, b| a.0.cmp(&b.0));
                st.log_mode = st.mode_timeline.last().map(|x| x.1.clone());
            }
        }
        WS.lock().trackers.entry(folder.clone()).or_insert_with(|| RaidTracker::new(Some(Box::new(|t: &str| mode_at(t)))));
        for full in pick("application") {
            for ev in parse_application_log(&read_new(&full)) {
                let time = ev.s("time").unwrap_or("").to_string();
                let m = mode_at(&time);
                SESSION.ingest(&ev, !initial, m.as_deref());
                let done = WS.lock().trackers.get_mut(&folder).and_then(|t| t.feed(&ev));
                if let Some(d) = done {
                    finished.push(d);
                }
                if ev.s("kind") != Some("raid-map") {
                    continue;
                }
                let mut lr = ev.clone();
                lr["mode"] = json!(m);
                WS.lock().last_raid = Some(lr.clone());
                if !initial {
                    emit("raid-map", lr, None);
                }
            }
        }
        // old session or closed game: an ongoing raid is saved without knowing its end
        let is_last = Some(&folder) == last.as_ref();
        let running = is_last && game_running_in(&dir, &files);
        if is_last {
            WS.lock().game_running = running;
        }
        if !is_last || !running {
            if let Some(d) = WS.lock().trackers.get_mut(&folder).and_then(|t| t.close()) {
                finished.push(d);
            }
        }
        // some versions name the file "notifications_"
        let mut push = pick("push-notifications");
        push.extend(pick("notifications"));
        for full in push {
            for ev in parse_push_log(&read_new(&full)) {
                if ev.s("kind") == Some("quest") {
                    changed = apply_quest_event(&ev, !initial) || changed;
                } else {
                    let m = mode_at(ev.s("time").unwrap_or(""));
                    SESSION.ingest(&ev, !initial, m.as_deref());
                }
            }
        }
        // ping / packet loss: only the last folder
        if is_last {
            for full in pick("network-connection") {
                for ev in parse_network_log(&read_new(&full)) {
                    SESSION.ingest(&ev, !initial, None);
                }
            }
        }
    }
    if changed {
        let mut st = ST.lock();
        state::progress_changed(&mut st, None);
    }
    if !initial {
        position_cleanup(&finished);
        // back in the menu: fresh prices before the next raid, so a lookup in raid never waits for a download
        if finished.iter().any(|r| r.s("endReason") == Some("menu")) {
            crate::services::data::refresh_items_outside_raid();
        }
    }
    add_raids(&finished);
    if !initial && (!finished.is_empty() || current_raid().map(|v| v.to_string()) != raids_before) {
        emit("raids", raids_payload(), None);
    }
    let p = ST.lock().progress_payload();
    if initial || p["mode"].as_str() != Some(prev_active.as_str()) {
        emit("mode", p, None);
    }
    if initial {
        if let Some(lr) = WS.lock().last_raid.clone() {
            emit("raid-map", lr, None);
        }
    }
}

// ---------- optional: position screenshots to the Recycle Bin after the raid ----------
/// Off unless the user turns it on (Settings → General). Runs only on a live return to the menu
/// ("GC mode switched to Enabled" after GameStarted), never on the first scan, a transit or a closed game.
/// The window starts at the first raid of a transit chain or a reconnect, at most 4 hours back.
fn position_cleanup(finished: &[Value]) {
    const MAX_CHAIN: f64 = 4.0 * 3600e3;
    for r in finished {
        let start = raid_time_ms(r.get("start"));
        let from = {
            let mut w = WS.lock();
            let from = match (w.cleanup_from, start.is_finite()) {
                (Some(a), true) => a.min(start),
                (Some(a), false) => a,
                (None, true) => start,
                (None, false) => continue,
            };
            if r.s("endReason") != Some("menu") {
                w.cleanup_from = Some(from); // transit or game closed: the raid may go on
                continue;
            }
            w.cleanup_from = None;
            from
        };
        let end = raid_time_ms(r.get("end"));
        let on = ST.lock().settings.get("cleanPositionShots").and_then(Value::as_bool) == Some(true);
        if !on || !end.is_finite() {
            continue;
        }
        let from = from.max(end - MAX_CHAIN);
        let dir = state::shots_dir();
        tauri::async_runtime::spawn_blocking(move || {
            let files: Vec<(String, f64)> = match std::fs::read_dir(&dir) {
                Ok(rd) => rd
                    .filter_map(|e| e.ok())
                    .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
                    .map(|e| (e.file_name().to_string_lossy().to_string(), mtime_ms(&e.path()).map_or(f64::NAN, |v| v as f64)))
                    .collect(),
                Err(_) => return,
            };
            let names = position_shots_in_raid(&files, from, end);
            if names.is_empty() {
                return;
            }
            let paths: Vec<PathBuf> = names.iter().map(|n| dir.join(n)).collect();
            let ok = crate::win32::recycle(&paths);
            emit("shots-cleaned", json!({ "count": names.len(), "ok": ok }), None);
        });
    }
}

// ---------- raid history (raids.json; kept even if logs are deleted) ----------
fn add_raids(list: &[Value]) {
    if list.is_empty() {
        return;
    }
    {
        let mut w = WS.lock();
        let store = w.raid_store.take().unwrap_or_default();
        w.raid_store = Some(merge_raids(&store, list, MAX_RAIDS));
    }
    let g = RAID_SAVE.fetch_add(1, Ordering::SeqCst) + 1;
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(500)).await;
        if RAID_SAVE.load(Ordering::SeqCst) == g {
            let raids = WS.lock().raid_store.clone().unwrap_or_default();
            let _ = write_json(&raids_file(), &json!({ "version": 1, "raids": raids }));
        }
    });
}
pub fn current_raid() -> Option<Value> {
    WS.lock().trackers.values().find_map(|t| t.current())
}
pub fn raids_payload() -> Value {
    let raids = WS.lock().raid_store.clone().unwrap_or_default();
    json!({ "raids": raids, "current": current_raid(), "mode": ST.lock().active_mode() })
}
pub fn session_summary() -> Value {
    SESSION.summary()
}

// ---------- state ----------
pub fn set_selected_map(m: Option<String>) {
    WS.lock().selected_map = m;
}
pub fn last_screens() -> Vec<Value> {
    WS.lock().last_screens.clone()
}
pub fn last_raid() -> Option<Value> {
    WS.lock().last_raid.clone()
}
/// Current map: the manually selected one, otherwise the last raid's map
pub fn current_map_name() -> String {
    let w = WS.lock();
    w.selected_map.clone().or_else(|| w.last_raid.as_ref().and_then(|r| r.s("guess")).map(String::from)).unwrap_or_else(|| "customs".into())
}
pub fn game_running() -> bool {
    WS.lock().game_running
}
pub fn state_payload() -> Value {
    let w = WS.lock();
    let selftest = std::env::var("TQ_SELFTEST").is_ok() && std::env::var("TQ_SELFTEST_WIZARD").is_err();
    json!({
        "lastScreens": w.last_screens,
        "lastRaid": w.last_raid,
        "logStatus": { "folder": w.log_status.0, "ok": w.log_status.1 },
        "selectedMap": w.selected_map,
        "selftest": selftest,
    })
}
pub fn status_payload() -> Value {
    let raid = current_raid();
    let (mode, log_mode) = {
        let st = ST.lock();
        (st.active_mode(), st.log_mode.clone())
    };
    let w = WS.lock();
    json!({
        "logsOk": w.log_status.1 && w.log_status.0.is_some(),
        "logsFolder": w.log_status.0,
        "shotsOk": w.shots_ok,
        "shots": w.last_screens.len(),
        "lastShot": w.last_screens.first().and_then(|s| s.get("mtime").cloned()),
        "gameRunning": w.game_running,
        "raid": raid,
        "mode": mode,
        "logMode": log_mode,
    })
}

// ---------- setup: what the logs cover ----------
/// For the setup wizard: how far back the logs go, game versions and accounts seen.
/// `{ok, folders, oldest, newest, versions:[{version, from}], accounts:[id]}`. Read-only; only the start of
/// each application log is read (the account id is written right after login).
pub fn logs_info() -> Value {
    static ACC_RE: Lazy<regex::Regex> = Lazy::new(|| regex::Regex::new(r"AccountId:(\d+)").unwrap());
    let logs = state::logs_dir();
    let Ok(rd) = std::fs::read_dir(&logs) else { return json!({ "ok": false }) };
    let mut folders: Vec<String> = rd
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .map(|e| e.file_name().to_string_lossy().to_string())
        .filter(|n| n.starts_with("log_"))
        .collect();
    folders.sort();
    // "log_2026.12.03_13-47-07_1.3.5.1.48982" → ("2026-12-03 13:47", "1.3.5.1")
    let parse = |n: &str| -> Option<(String, String)> {
        let mut p = n.strip_prefix("log_")?.splitn(3, '_');
        let (d, t, v) = (p.next()?, p.next()?, p.next().unwrap_or(""));
        let when = format!("{} {}", d.replace('.', "-"), t.get(..5)?.replace('-', ":"));
        let ver = v.split('.').take(4).collect::<Vec<_>>().join(".");
        Some((when, ver))
    };
    let mut versions: Vec<Value> = vec![];
    let mut accounts: Vec<String> = vec![];
    for f in &folders {
        let Some((when, ver)) = parse(f) else { continue };
        if !ver.is_empty() && versions.last().and_then(|v| v.s("version")) != Some(ver.as_str()) {
            versions.push(json!({ "version": ver, "from": when }));
        }
        let dir = logs.join(f);
        let Ok(files) = std::fs::read_dir(&dir) else { continue };
        for e in files.flatten() {
            let n = e.file_name().to_string_lossy().to_string();
            if !is_log(&n, "application") {
                continue;
            }
            let mut head = Vec::new();
            if let Ok(fh) = std::fs::File::open(dir.join(&n)) {
                let _ = fh.take(256 * 1024).read_to_end(&mut head);
            }
            if let Some(c) = ACC_RE.captures(&String::from_utf8_lossy(&head)) {
                let id = c[1].to_string();
                if !accounts.contains(&id) {
                    accounts.push(id);
                }
            }
        }
    }
    let when = |f: Option<&String>| f.and_then(|n| parse(n)).map(|x| x.0);
    json!({
        "ok": true,
        "folders": folders.len(),
        "oldest": when(folders.first()),
        "newest": when(folders.last()),
        "versions": versions,
        "accounts": accounts,
    })
}

#[cfg(test)]
mod tests {
    use super::is_log;
    #[test]
    fn log_names() {
        assert!(is_log("2026.12.03_19-40-01_0.16.0.1 backend_000.log", "backend"));
        assert!(is_log("x push-notifications_1.log", "push-notifications"));
        assert!(!is_log("x push-notifications_1.log", "notifications"));
        assert!(is_log("x notifications_1.log", "notifications"));
        assert!(!is_log("x backend_.log", "backend"));
    }
}
