//! Wiring the domain crates into the app: squad, phone, mouse hook, stats, scan history,
//! tarkov.dev data (tc-data), OCR / kit / item recognition (tc-vision).
use crate::state::{self, ST};
use crate::{app, emit, handlers, overlays, watch};
use anyhow::{anyhow, Result};
use once_cell::sync::{Lazy, OnceCell};
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::sync::Arc;
use tc_core::{read_json, user_dir, write_json, J, T};
use tc_net::{create_click_hook, create_phone_server, create_squad, qr_data_url, ClickHook, PhoneOptions, PhoneServer, Squad};

static SQUAD: OnceCell<Squad> = OnceCell::new();
static PHONE: OnceCell<PhoneServer> = OnceCell::new();
static HOOK: OnceCell<ClickHook> = OnceCell::new();

struct Shared {
    squad_needs: Option<Value>,
    squad_quests: Option<Value>,
    scan_history: Option<Vec<Value>>,
    stats_mem: Option<(i64, Value)>,
}
static SH: Lazy<Mutex<Shared>> =
    Lazy::new(|| Mutex::new(Shared { squad_needs: None, squad_quests: None, scan_history: None, stats_mem: None }));

fn setting(k: &str) -> Value {
    ST.lock().settings.get(k).cloned().unwrap_or(Value::Null)
}

pub fn start() {
    // ---------- squad (serverless; one person creates it, the others join with a code) ----------
    let squad = create_squad(
        || {
            let s = setting("squad");
            let last = watch::last_screens().into_iter().next();
            let sh = SH.lock();
            json!({
                "name": s.s("name").map(String::from).unwrap_or_else(|| T!("Oyuncu")),
                "map": watch::current_map_name(),
                "pos": last.as_ref().and_then(|l| l.get("position").cloned()),
                "yaw": last.as_ref().and_then(|l| l.get("yaw").cloned()),
                "posAt": last.as_ref().and_then(|l| l.get("mtime").cloned()),
                "needs": if s.b("shareNeeds") { sh.squad_needs.clone() } else { None },
                "quests": if s.get("shareQuests").and_then(Value::as_bool) != Some(false) { sh.squad_quests.clone() } else { None },
            })
        },
        {
            let gen = Arc::new(std::sync::atomic::AtomicU64::new(0));
            move |st: Value| {
                // changes arriving within 250 ms are merged
                let g = gen.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
                let gen = gen.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_millis(250)).await;
                    if gen.load(std::sync::atomic::Ordering::SeqCst) == g {
                        emit("squad", st, None);
                    }
                });
            }
        },
    );
    let _ = SQUAD.set(squad);

    // ---------- phone map (local network, read-only) ----------
    let phone = create_phone_server(PhoneOptions {
        get_token: Arc::new(phone_token),
        build_state: Arc::new(|| Box::pin(phone_state())),
        get_svg: Arc::new(|name: String| Box::pin(phone_svg(name))),
        base_port: std::env::var("TQ_PHONE_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(8765),
    });
    let _ = PHONE.set(phone);
    let selftest = std::env::var("TQ_SELFTEST").is_ok();
    let phone_on = if selftest { std::env::var("TQ_PHONE_PORT").is_ok() } else { setting("phone").b("enabled") };
    if phone_on {
        PHONE.get().unwrap().start();
    }

    // ---------- Shift+Click recognition (only LISTENS to the mouse) ----------
    tc_net::clickhook::set_need_alt(setting("clickMod").as_str() != Some("shift"));
    let hook = create_click_hook(|| setting("shiftClick").as_bool() != Some(false), scan_now);
    let _ = HOOK.set(hook);
    if setting("shiftClick").as_bool() != Some(false) && (!selftest || std::env::var("TQ_SELFTEST_CLICK").is_ok()) {
        click_hook_start();
    }
}
pub fn stop() {
    if let Some(h) = HOOK.get() {
        h.stop();
    }
    if let Some(s) = SQUAD.get() {
        s.leave();
    }
    if let Some(p) = PHONE.get() {
        p.stop();
    }
}
pub fn phone_notify() {
    if let Some(p) = PHONE.get() {
        p.notify();
    }
}
pub fn squad_update() {
    if let Some(s) = SQUAD.get() {
        s.update();
    }
}
pub fn click_hook_state() -> Value {
    HOOK.get().map(|h| h.state()).unwrap_or_else(|| json!({ "running": false, "error": null }))
}
pub fn click_hook_start() {
    if let Some(h) = HOOK.get() {
        // start() waits for the hook to be installed: don't block the UI
        std::thread::spawn(|| {
            HOOK.get().unwrap().start();
        });
        let _ = h;
    }
}
pub fn click_hook_stop() {
    if let Some(h) = HOOK.get() {
        h.stop();
    }
}

fn phone_token() -> String {
    let mut st = ST.lock();
    let ph = st.settings.entry("phone").or_insert_with(|| json!({}));
    if !ph.is_object() {
        *ph = json!({});
    }
    let ok = ph.s("token").is_some_and(|t| t.len() == 32 && t.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()));
    if !ok {
        ph["token"] = json!(tc_core::rand_hex(16));
        state::save_settings(&st);
    }
    st.settings["phone"]["token"].as_str().unwrap_or("").to_string()
}
async fn phone_status() -> Value {
    let mut s = PHONE.get().map(|p| p.status()).unwrap_or(Value::Null);
    if let Some(u) = s.pointer("/urls/0/url").and_then(Value::as_str).map(String::from) {
        s["qr"] = json!(qr_data_url(&u));
    }
    s
}

/// State of the phone page: map, last position, active quest objectives, extracts, markers
async fn phone_state() -> Result<Value> {
    watch::initial_scan_done().await;
    let name = watch::current_map_name();
    let maps_json = data::maps_json().await?["data"].take();
    let md = tc_data::find_interactive_map(&maps_json, &name);
    let (mode, prog) = {
        let mut st = ST.lock();
        let mode = st.active_mode();
        (mode.clone(), Value::Object(st.mode_data(&mode).clone()))
    };
    let mut targets = vec![];
    let mut map_name = name.clone();
    if let Ok(t) = data::tasks(false).await {
        let t = &t["data"];
        if let Some(m) = t.arr("maps").iter().find(|m| m.s("normalizedName") == Some(&name)) {
            map_name = m.s("name").unwrap_or(&name).to_string();
        }
        for task in t.arr("tasks") {
            let id = task.s("id").unwrap_or("");
            if prog["quests"].get(id).and_then(|q| q.s("status")) != Some("started") {
                continue;
            }
            for o in task.arr("objectives") {
                if prog["objectives"].get(o.s("id").unwrap_or("")).is_some() {
                    continue;
                }
                for pl in o.arr("places") {
                    if pl.s("map") == Some(&name) {
                        targets.push(json!({ "quest": task.get("name"), "text": o.get("description"), "position": pl.get("position"), "outline": pl.get("outline"), "possible": pl.b("possible") }));
                    }
                }
            }
        }
    }
    let (mut extracts, mut transits) = (json!([]), json!([]));
    if let Ok(l) = data::map_layers(&name).await {
        extracts = l.get("extracts").cloned().unwrap_or(extracts);
        transits = l.get("transits").cloned().unwrap_or(transits);
    }
    let markers = read_json(&user_dir().join("markers.json")).and_then(|m| m.get(&name).cloned()).unwrap_or_else(|| json!([]));
    Ok(json!({
        "map": name, "mapName": map_name, "mode": mode, "mapData": md,
        "lastPos": watch::last_screens().into_iter().next(),
        "targets": targets, "extracts": extracts, "transits": transits, "markers": markers,
        "now": tc_core::now_ms(),
    }))
}
async fn phone_svg(name: String) -> Result<String> {
    let maps_json = data::maps_json().await?["data"].take();
    let md = tc_data::find_interactive_map(&maps_json, &name);
    let svg = md.s("svgPath").ok_or_else(|| anyhow!(T!("Bu haritanın çizimi yok")))?.to_string();
    data::asset(&svg).await
}

// ---------- scan history (last 40; scans.json) ----------
fn scans_file() -> std::path::PathBuf {
    user_dir().join("scans.json")
}
fn scan_hist() -> Vec<Value> {
    let mut sh = SH.lock();
    if sh.scan_history.is_none() {
        let l = read_json(&scans_file()).map(|d| d.arr("list").iter().take(40).cloned().collect()).unwrap_or_default();
        sh.scan_history = Some(l);
    }
    sh.scan_history.clone().unwrap()
}
fn add_scan(r: &Value) {
    let mut list = scan_hist();
    let alts: Vec<Value> = r.arr("alts").iter().take(3).map(|a| a.get("id").cloned().unwrap_or(Value::Null)).collect();
    list.insert(
        0,
        json!({ "id": r.get("id"), "at": tc_core::now_ms(), "sure": r.b("ok"), "via": r.s("via").unwrap_or("icon"), "alts": alts }),
    );
    list.truncate(40);
    SH.lock().scan_history = Some(list.clone());
    let _ = write_json(&scans_file(), &json!({ "list": list }));
    emit("scan-history", list, None);
}
/// How long each scan took and where the time went (scan-timing.log in the data folder, last ~200 lines).
/// Only times and the result; no image.
fn log_scan_timing(r: &Value) {
    let line = format!(
        "{} {} ms [{}] {}
",
        chrono::Local::now().format("%H:%M:%S"),
        r.get("ms").and_then(Value::as_u64).unwrap_or(0),
        r.s("steps").unwrap_or(""),
        if r.b("ok") {
            format!("ok {} via {}", r.s("id").unwrap_or(""), r.s("via").unwrap_or("icon"))
        } else {
            format!("no: {}", r.s("error").unwrap_or(""))
        }
    );
    let p = user_dir().join("scan-timing.log");
    let old = std::fs::read_to_string(&p).unwrap_or_default();
    let mut lines: Vec<&str> = old.lines().collect();
    if lines.len() > 200 {
        lines.drain(..lines.len() - 200);
    }
    let _ = std::fs::write(
        &p,
        lines
            .iter()
            .map(|l| {
                format!(
                    "{l}
"
                )
            })
            .collect::<String>()
            + &line,
    );
}
/// Recognition result: a small box next to the cursor or (per setting) the Item finder window
pub fn on_scan_result(r: Value) {
    log_scan_timing(&r);
    // Only a sure result is shown as the item. An unsure guess (often an item you don't even have) is shown as
    // "not recognized" with the guesses listed as candidates, and isn't added to the scan history.
    let sure = r.b("ok") && r.get("id").is_some_and(|v| !v.is_null());
    if sure {
        add_scan(&r);
    }
    let payload = if sure {
        json!({ "id": r["id"], "alts": r.get("alts").cloned().unwrap_or(json!([])), "score": r.get("score"), "ms": r.get("ms"), "sure": r.b("ok"), "note": if r.b("ok") { Value::Null } else { r.get("error").cloned().unwrap_or(Value::Null) }, "via": r.s("via").unwrap_or("icon") })
    } else {
        let guess = r.get("id").filter(|v| !v.is_null()).map(|id| json!({ "id": id }));
        let alts: Vec<Value> = guess.into_iter().chain(r.get("alts").and_then(Value::as_array).cloned().unwrap_or_default()).collect();
        json!({ "id": null, "alts": alts, "error": r.s("error").map(String::from).unwrap_or_else(|| T!("Eşya tanınamadı")), "ms": r.get("ms") })
    };
    let window = setting("scanDisplay").as_str() == Some("window");
    let _ = app().run_on_main_thread(move || {
        if window {
            overlays::show_item(payload);
        } else {
            overlays::show_tip(payload.clone());
            // if the Item finder window is already open, update it too
            if overlays::finder_visible() {
                let mut p = payload;
                p["cmd"] = json!("showItem");
                p["hideMs"] = json!(0);
                crate::emit_to("finder", "overlay-cmd", p);
            }
        }
    });
}
pub fn scan_now() {
    crate::power::boost(); // full speed while recognizing
    tauri::async_runtime::spawn(vision::scan_now());
}
/// Wiki / tarkov.dev page of the last recognized item (hotkey)
pub fn open_last_scanned(kind: String) {
    tauri::async_runtime::spawn(async move {
        let Some(last) = scan_hist().into_iter().next() else { return };
        let id = last.s("id").unwrap_or("").to_string();
        if let Ok(db) = data::item_db(false).await {
            let it = &db["items"][&id];
            let url = if kind == "wiki" { it.s("wiki") } else { it.s("link") };
            if let Some(u) = url {
                handlers::open_external(u);
            }
        }
    });
}

pub fn lang_changed() {
    data::lang_changed();
}
pub fn raid_minutes(map: &str) -> Option<f64> {
    data::raid_minutes(map)
}
pub async fn prefetch_intel() {
    let _ = data::intel(false).await;
}
pub fn is_menu_shot(name: &str) -> bool {
    tc_vision::is_menu_shot(name)
}

// ---------- IPC ----------
pub async fn dispatch(sender: &str, ch: &str, a: Value) -> Result<Value> {
    if let Some(r) = data::dispatch(ch, &a).await {
        return r;
    }
    if let Some(r) = vision::dispatch(sender, ch, &a).await {
        return r;
    }
    let squad = || SQUAD.get().ok_or_else(|| anyhow!("ekip başlamadı"));
    Ok(match ch {
        "squad:state" => squad()?.state(),
        "squad:host" => {
            let port = std::env::var("TQ_SQUAD_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(8766);
            let s = squad()?;
            tokio::task::block_in_place(|| s.host(port))
        }
        "squad:join" => {
            let code = a.as_str().unwrap_or("").to_string();
            let s = squad()?;
            tokio::task::block_in_place(|| s.join(&code))
        }
        "squad:leave" => {
            squad()?.leave();
            squad()?.state()
        }
        "squad:profile" => {
            let name: String =
                a.s("name").map(String::from).unwrap_or_else(|| T!("Oyuncu")).replace(['<', '>'], "").chars().take(24).collect();
            {
                let mut st = ST.lock();
                let sq = st.settings.entry("squad").or_insert_with(|| json!({}));
                if !sq.is_object() {
                    *sq = json!({});
                }
                sq["name"] = json!(name);
                sq["shareNeeds"] = json!(a.b("shareNeeds"));
                sq["shareQuests"] = json!(a.get("shareQuests").and_then(Value::as_bool) != Some(false));
                state::save_settings(&st);
            }
            squad()?.update();
            squad()?.state()
        }
        "squad:profileGet" => {
            let s = setting("squad");
            json!({ "name": s.s("name").unwrap_or(""), "shareNeeds": s.b("shareNeeds"), "shareQuests": s.get("shareQuests").and_then(Value::as_bool) != Some(false) })
        }
        "squad:quests" => {
            let next = a.as_array().map(|l| json!(l.iter().take(80).cloned().collect::<Vec<_>>()));
            let changed = SH.lock().squad_quests != next;
            if changed {
                SH.lock().squad_quests = next;
                if setting("squad").get("shareQuests").and_then(Value::as_bool) != Some(false) {
                    squad()?.update();
                }
            }
            json!(true)
        }
        "squad:needs" => {
            SH.lock().squad_needs = a.as_array().map(|l| json!(l.iter().take(400).cloned().collect::<Vec<_>>()));
            if setting("squad").b("shareNeeds") {
                squad()?.update();
            }
            json!(true)
        }
        "phone:status" => phone_status().await,
        "phone:toggle" => {
            let on = a.as_bool().unwrap_or(false);
            {
                let mut st = ST.lock();
                let ph = st.settings.entry("phone").or_insert_with(|| json!({}));
                ph["enabled"] = json!(on);
                state::save_settings(&st);
            }
            let p = PHONE.get().unwrap();
            if on {
                phone_token();
                p.start();
            } else {
                p.stop();
            }
            phone_status().await
        }
        "phone:newKey" => {
            {
                let mut st = ST.lock();
                st.settings.entry("phone").or_insert_with(|| json!({}))["token"] = json!(tc_core::rand_hex(16));
                state::save_settings(&st);
            }
            let p = PHONE.get().unwrap();
            if p.status().b("running") {
                p.stop(); // drop old connections
                p.start();
            }
            phone_status().await
        }
        "scan:history" => json!(scan_hist()),
        "scan:historyClear" => {
            SH.lock().scan_history = Some(vec![]);
            write_json(&scans_file(), &json!({ "list": [] }))?;
            emit("scan-history", json!([]), None);
            json!([])
        }

        // ---------- player stats (OPTIONAL; only with permission) ----------
        "stats:findAid" => {
            // The account ID is read locally from the logs; it is not sent anywhere
            let re = regex::Regex::new(r"AccountId[:=]\s*(\d{4,12})").unwrap();
            let logs = state::logs_dir();
            let mut folders: Vec<String> = std::fs::read_dir(&logs)
                .map(|r| {
                    r.filter_map(|e| e.ok())
                        .filter(|e| e.path().is_dir())
                        .map(|e| e.file_name().to_string_lossy().to_string())
                        .filter(|n| n.starts_with("log_"))
                        .collect()
                })
                .unwrap_or_default();
            folders.sort();
            folders.reverse();
            for f in folders.iter().take(15) {
                let dir = logs.join(f);
                for e in std::fs::read_dir(&dir).into_iter().flatten().filter_map(|e| e.ok()) {
                    let n = e.file_name().to_string_lossy().to_string();
                    if !(n.contains(" application_") && n.ends_with(".log")) {
                        continue;
                    }
                    if let Ok(t) = std::fs::read(e.path()) {
                        if let Some(c) = re.captures(&String::from_utf8_lossy(&t)) {
                            return Ok(json!({ "aid": &c[1] }));
                        }
                    }
                }
            }
            json!({ "aid": null })
        }
        "stats:settings" => {
            if a.is_object() {
                let cur = setting("stats");
                let aid = a
                    .get("aid")
                    .and_then(|v| v.as_str().map(String::from).or_else(|| (!v.is_null()).then(|| v.to_string())))
                    .or_else(|| cur.s("aid").map(String::from))
                    .unwrap_or_default();
                let aid = aid.trim().to_string();
                let ok = (4..=12).contains(&aid.len()) && aid.bytes().all(|b| b.is_ascii_digit());
                let mut st = ST.lock();
                st.settings.insert("stats".into(), json!({ "aid": if ok { aid } else { String::new() }, "consent": a.b("consent") }));
                state::save_settings(&st);
            }
            let s = setting("stats");
            if s.is_object() {
                s
            } else {
                json!({ "aid": "", "consent": false })
            }
        }
        "stats:get" => {
            let s = setting("stats");
            let aid = s.s("aid").unwrap_or("").to_string();
            if !s.b("consent") || !((4..=12).contains(&aid.len()) && aid.bytes().all(|b| b.is_ascii_digit())) {
                return Ok(json!({ "error": T!("İzin verilmedi ya da hesap kimliği yok") }));
            }
            let mode = if ST.lock().active_mode() == "pve" { "pve" } else { "profile" };
            if !a.b("force") {
                if let Some((at, d)) = SH.lock().stats_mem.clone() {
                    if tc_core::now_ms() - at < tc_core::HOUR && d["mode"] == mode {
                        return Ok(d);
                    }
                }
            }
            let res = match tc_core::HTTP.get(format!("https://players.tarkov.dev/{mode}/{aid}.json")).send().await {
                Ok(r) => r,
                Err(e) => return Ok(json!({ "error": e.to_string() })),
            };
            if res.status().as_u16() == 404 {
                return Ok(
                    json!({ "error": T!("tarkov.dev bu hesabı henüz tanımıyor (profilin tarkov.dev/players sayfasında bir kez aranmış olmalı)") }),
                );
            }
            if !res.status().is_success() {
                return Ok(json!({ "error": format!("tarkov.dev HTTP {}", res.status().as_u16()) }));
            }
            let profile: Value = match res.json().await {
                Ok(p) => p,
                Err(e) => return Ok(json!({ "error": e.to_string() })),
            };
            let d = json!({ "profile": profile, "mode": mode, "at": tc_core::now_ms() });
            SH.lock().stats_mem = Some((tc_core::now_ms(), d.clone()));
            d
        }
        _ => return Err(anyhow!("bilinmeyen kanal: {ch}")),
    })
}

pub mod data;
pub mod vision;
