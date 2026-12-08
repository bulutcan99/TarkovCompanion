//! Windows that sit on top of the game: minimap, GPS, item finder, cursor-side info box (overlays.js).
//! Windows only; never touches the game. Hotkeys are registered with Windows:
//! it does NOT SEND keys to the game, it only listens for presses. In Tarkov's "Fullscreen" mode no window can appear
//! on top; "Borderless" is required.
use crate::{app, emit, emit_to, state::ST, win32, window_builder};
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{Manager, PhysicalPosition, PhysicalSize, WebviewWindow};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tc_core::T;

struct Kind {
    w: f64,
    h: f64,
    transparent: bool,
    title: &'static str,
    interactive: bool,
    tip: bool,
}
const KINDS: [(&str, Kind); 4] = [
    ("minimap", Kind { w: 420.0, h: 420.0, transparent: false, title: "Minimap", interactive: false, tip: false }),
    ("gps", Kind { w: 260.0, h: 370.0, transparent: true, title: "GPS", interactive: false, tip: false }),
    // Item finder: the window you type in, unaffected by the lock; takes focus when opened, closes with Esc
    ("finder", Kind { w: 420.0, h: 600.0, transparent: false, title: "Eşya bul", interactive: true, tip: false }),
    // Recognition result next to the cursor: clicks pass through, takes no focus, hides itself
    ("tip", Kind { w: 320.0, h: 150.0, transparent: true, title: "Eşya bilgisi", interactive: false, tip: true }),
];
fn kind(k: &str) -> Option<&'static Kind> {
    KINDS.iter().find(|(n, _)| *n == k).map(|(_, v)| v)
}

pub const DEFAULT_KEYS: [(&str, &str); 10] = [
    ("toggleMinimap", "F10"),
    ("toggleGps", "F9"),
    ("seeThrough", "F6"),
    ("zoomPlayer", "F7"),
    ("overview", "F8"),
    ("lock", "CommandOrControl+Shift+L"),
    ("toggleFinder", "CommandOrControl+Shift+F"),
    ("scanItem", "F3"),
    ("openLastWiki", ""),
    ("openLastDev", ""),
];
const KEY_LABELS: [(&str, &str); 10] = [
    ("toggleMinimap", "Minimap aç/kapa"),
    ("toggleGps", "GPS aç/kapa"),
    ("seeThrough", "Minimap yarı saydam"),
    ("zoomPlayer", "Oyuncuya yakınlaş"),
    ("overview", "Tüm harita"),
    ("lock", "Kilitle / taşı"),
    ("toggleFinder", "Eşya bul penceresi"),
    ("scanItem", "İmlecin altındaki eşyayı tanı"),
    ("openLastWiki", "Son tanınan eşyanın wiki sayfası"),
    ("openLastDev", "Son tanınan eşyanın tarkov.dev sayfası"),
];
struct Ov {
    locked: bool,
    loaded: HashMap<String, bool>,
    /// command to send when the window finishes loading
    pending: HashMap<String, Value>,
    key_errors: Vec<String>,
    tip_anchor: Option<(f64, f64)>,
    tip_gen: u64,
    hide_gen: u64,
    /// F8 whole-map view: the minimap's own position and size while it is enlarged
    big_prev: Option<(i32, i32, u32, u32)>,
    /// the minimap was closed and F8 opened it: the next F8 closes it again
    big_opened: bool,
    /// minimap/GPS made ahead of time but kept hidden, so opening them later is instant (no page to load)
    warm: std::collections::HashSet<String>,
}
static OV: Lazy<Mutex<Ov>> = Lazy::new(|| {
    Mutex::new(Ov {
        locked: true,
        big_prev: None,
        big_opened: false,
        warm: std::collections::HashSet::new(),
        loaded: HashMap::new(),
        pending: HashMap::new(),
        key_errors: vec![],
        tip_anchor: None,
        tip_gen: 0,
        hide_gen: 0,
    })
});

fn win(k: &str) -> Option<WebviewWindow> {
    app().get_webview_window(k)
}

// ---------- settings: settings.overlays[kind] = {visible, bounds, seeThrough, opacity} ----------
fn cfg_get(kind: &str) -> Map<String, Value> {
    let mut st = ST.lock();
    let ov = st.settings.entry("overlays").or_insert_with(|| json!({}));
    if !ov.is_object() {
        *ov = json!({});
    }
    let e = ov
        .as_object_mut()
        .unwrap()
        .entry(kind.to_string())
        .or_insert_with(|| json!({ "visible": false, "bounds": null, "seeThrough": false, "opacity": 0.55 }));
    e.as_object().cloned().unwrap_or_default()
}
fn cfg_set(kind: &str, key: &str, v: Value) {
    cfg_get(kind);
    let mut st = ST.lock();
    st.settings["overlays"][kind][key] = v;
    persist();
}
static SAVE_GEN: Lazy<Mutex<u64>> = Lazy::new(|| Mutex::new(0));
fn persist() {
    let g = {
        let mut s = SAVE_GEN.lock();
        *s += 1;
        *s
    };
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(400)).await;
        if *SAVE_GEN.lock() == g {
            let st = ST.lock();
            crate::state::save_settings(&st);
        }
    });
}

fn apply_lock(k: &str) {
    let Some(w) = win(k) else { return };
    let locked = OV.lock().locked;
    if k == "finder" {
        return emit_to(k, "overlay-lock", false);
    }
    if k == "tip" {
        let _ = w.set_ignore_cursor_events(true); // the info box is always click-through
        win32::set_no_activate(&w, true);
        return;
    }
    // the window library re-applies its own idea of the window's styles here, and it doesn't know about the
    // no-focus show (win32::show_inactive), so it would hide the window again: show it again if so
    let was_visible = w.is_visible().unwrap_or(false);
    let _ = w.set_ignore_cursor_events(locked);
    let _ = w.set_resizable(!locked);
    win32::set_no_activate(&w, locked);
    if was_visible && !w.is_visible().unwrap_or(false) {
        win32::show_inactive(&w);
    }
    emit_to(k, "overlay-lock", locked);
}
fn apply_see_through(k: &str) {
    let Some(w) = win(k) else { return };
    let c = cfg_get(k);
    let on = c.get("seeThrough").and_then(Value::as_bool).unwrap_or(false);
    let op = c.get("opacity").and_then(Value::as_f64).unwrap_or(0.55);
    win32::set_opacity(&w, if on { op } else { 1.0 });
}

fn work_areas() -> Vec<(f64, f64, f64, f64)> {
    app()
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| {
            let a = m.work_area();
            (a.position.x as f64, a.position.y as f64, a.size.width as f64, a.size.height as f64)
        })
        .collect()
}
fn primary_area() -> (f64, f64, f64, f64) {
    app()
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| {
            let a = m.work_area();
            (a.position.x as f64, a.position.y as f64, a.size.width as f64, a.size.height as f64)
        })
        .unwrap_or((0.0, 0.0, 1920.0, 1040.0))
}
fn default_bounds(k: &str) -> (f64, f64, f64, f64) {
    let (x, y, w, h) = primary_area();
    let kd = kind(k).unwrap();
    match k {
        "finder" => (x + ((w - kd.w) / 2.0).round(), y + 80.0, kd.w, kd.h),
        "gps" => (x + w - kd.w - 40.0, y + h - kd.h - 60.0, kd.w, kd.h),
        _ => (x + w - kd.w - 40.0, y + 60.0, kd.w, kd.h),
    }
}
fn visible_on_some_screen(b: (f64, f64, f64, f64)) -> bool {
    work_areas().iter().any(|a| b.0 < a.0 + a.2 - 40.0 && b.0 + b.2 > a.0 + 40.0 && b.1 < a.1 + a.3 - 40.0 && b.1 + b.3 > a.1)
}

/// Minimap and GPS are kept (hidden) when closed so they open instantly; for them "open" means shown.
fn kept(k: &str) -> bool {
    kind(k).is_some_and(|kd| !kd.interactive && !kd.tip)
}
pub fn is_open(k: &str) -> bool {
    win(k).is_some_and(|w| !kept(k) || w.is_visible().unwrap_or(false))
}

pub fn open(k: &str, inactive: bool) -> Option<WebviewWindow> {
    if let Some(w) = win(k) {
        if kept(k) && !w.is_visible().unwrap_or(false) {
            cfg_set(k, "visible", json!(true));
            OV.lock().warm.remove(k); // still loading: on_loaded shows it, since it's no longer in "warm"
            if loaded(k) {
                // made ahead of time (or closed earlier) and ready: just show it
                apply_lock(k);
                win32::show_inactive(&w);
                apply_see_through(k);
                emit("overlay-state", state(), None);
            }
        }
        return Some(w);
    }
    create(k, inactive)
}
/// Makes the minimap/GPS window now but leaves it hidden (see Ov::warm).
fn prewarm(k: &str) {
    if win(k).is_none() {
        OV.lock().warm.insert(k.to_string());
        create(k, true);
    }
}
fn create(k: &str, inactive: bool) -> Option<WebviewWindow> {
    let warm = OV.lock().warm.contains(k);
    let kd = kind(k)?;
    let c = cfg_get(k);
    let b = c
        .get("bounds")
        .and_then(|b| Some((b.get("x")?.as_f64()?, b.get("y")?.as_f64()?, b.get("width")?.as_f64()?, b.get("height")?.as_f64()?)))
        .filter(|b| visible_on_some_screen(*b))
        .unwrap_or_else(|| default_bounds(k));
    let locked = OV.lock().locked;
    OV.lock().loaded.insert(k.to_string(), false);
    let kk = k.to_string();
    let w = window_builder(app(), k, k)
        .title(T!(kd.title))
        .decorations(false)
        .transparent(kd.transparent)
        .background_color(if kd.transparent { tauri::window::Color(0, 0, 0, 0) } else { tauri::window::Color(0x0e, 0x10, 0x13, 0xff) })
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(!kd.tip && (kd.interactive || !locked))
        .shadow(!kd.transparent) // a transparent window (GPS, info box) would show its shadow and edge as an empty box
        .minimizable(false)
        .maximizable(false)
        .focused(false)
        .visible(false)
        .on_page_load(move |_w, p| {
            if p.event() == tauri::webview::PageLoadEvent::Finished {
                let kk = kk.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(250)).await;
                    on_loaded(&kk, inactive);
                });
            }
        })
        .build()
        .ok()?;
    let _ = w.set_position(PhysicalPosition::new(b.0, b.1));
    let _ = w.set_size(PhysicalSize::new(b.2, b.3));
    if !kd.tip {
        let kk = k.to_string();
        w.on_window_event(move |e| match e {
            tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) => remember(&kk),
            tauri::WindowEvent::Focused(true) if kk == "finder" => {
                OV.lock().hide_gen += 1; // the user is interacting with the window: don't auto-hide it
                emit_to("finder", "overlay-cmd", json!({ "cmd": "stopAutoHide" }));
            }
            tauri::WindowEvent::Destroyed => {
                OV.lock().loaded.remove(&kk);
                OV.lock().warm.remove(&kk);
                emit("overlay-state", state(), None);
            }
            _ => {}
        });
        if !warm {
            cfg_set(k, "visible", json!(true));
        }
    }
    emit("overlay-state", state(), None);
    Some(w)
}
fn on_loaded(k: &str, inactive: bool) {
    let Some(w) = win(k) else { return };
    let kd = kind(k).unwrap();
    OV.lock().loaded.insert(k.to_string(), true);
    apply_lock(k); // before showing: it changes the window's styles
    if !kd.tip && !OV.lock().warm.contains(k) {
        if kd.interactive && !inactive {
            let _ = w.show(); // focus is needed to type
            let _ = w.set_focus();
        } else {
            win32::show_inactive(&w); // don't steal focus from the game
        }
        apply_see_through(k);
    }
    let pending = OV.lock().pending.remove(k);
    if let Some(cmd) = pending {
        emit_to(k, "overlay-cmd", cmd);
        if k == "tip" {
            place_and_show_tip(None);
        }
    }
}
fn loaded(k: &str) -> bool {
    OV.lock().loaded.get(k).copied().unwrap_or(false)
}
/// Send the command to the window; if the window is still loading, it is sent once loaded
fn send_cmd(k: &str, cmd: Value) {
    if loaded(k) {
        emit_to(k, "overlay-cmd", cmd);
    } else {
        OV.lock().pending.insert(k.to_string(), cmd);
    }
}
fn remember(k: &str) {
    if k == "minimap" && OV.lock().big_prev.is_some() {
        return; // enlarged for the whole map (F8): keep the user's own size
    }
    let Some(w) = win(k) else { return };
    // inner size: the size is set back with set_size, which sets the inner size (outer would grow it each start)
    if let (Ok(p), Ok(s)) = (w.outer_position(), w.inner_size()) {
        cfg_set(k, "bounds", json!({ "x": p.x, "y": p.y, "width": s.width, "height": s.height }));
    }
}

pub fn close(k: &str) {
    if k == "minimap" {
        let mut ov = OV.lock();
        ov.big_opened = false;
    }
    let prev = if k == "minimap" { OV.lock().big_prev.take() } else { None };
    cfg_set(k, "visible", json!(false));
    if let Some(w) = win(k) {
        if kept(k) {
            // hide instead of destroying it: it opens again instantly
            win32::hide(&w);
            // closed while enlarged (F8): back to its own size, so it doesn't open full size next time
            let saved = || {
                let b = cfg_get(k).get("bounds")?.clone();
                Some((
                    b.get("x")?.as_f64()? as i32,
                    b.get("y")?.as_f64()? as i32,
                    b.get("width")?.as_f64()? as u32,
                    b.get("height")?.as_f64()? as u32,
                ))
            };
            if let Some((x, y, wd, ht)) = prev.or_else(|| if k == "minimap" { saved() } else { None }) {
                let _ = w.set_position(PhysicalPosition::new(x, y));
                let _ = w.set_size(PhysicalSize::new(wd, ht));
                emit_to("minimap", "overlay-cmd", "overviewOff");
            }
        } else {
            let _ = w.destroy();
        }
    }
    emit("overlay-state", state(), None);
}
pub fn toggle(k: &str) {
    let Some(w) = win(k).filter(|_| is_open(k) || !kept(k)) else {
        open(k, false);
        return;
    };
    // Item finder: if open but behind (or hidden), bring to front; if in front, close
    if kind(k).is_some_and(|x| x.interactive) && (!w.is_focused().unwrap_or(false) || !w.is_visible().unwrap_or(false)) {
        OV.lock().hide_gen += 1;
        let _ = w.show();
        let _ = w.set_focus();
        emit_to(k, "overlay-cmd", "focusSearch");
        emit("overlay-state", state(), None);
        return;
    }
    close(k);
}
pub fn set_locked(v: bool) {
    OV.lock().locked = v;
    for (k, _) in KINDS.iter() {
        apply_lock(k);
    }
    emit("overlay-state", state(), None);
}
pub fn toggle_see_through(k: &str) {
    let on = cfg_get(k).get("seeThrough").and_then(Value::as_bool).unwrap_or(false);
    cfg_set(k, "seeThrough", json!(!on));
    apply_see_through(k);
    emit("overlay-state", state(), None);
}

pub fn keys() -> Map<String, Value> {
    let mut m: Map<String, Value> = DEFAULT_KEYS.iter().map(|(k, v)| (k.to_string(), json!(v))).collect();
    if let Some(Value::Object(h)) = ST.lock().settings.get("hotkeys") {
        for (k, v) in h {
            m.insert(k.clone(), v.clone());
        }
    }
    m
}
pub fn state() -> Value {
    let see = |k: &str| cfg_get(k).get("seeThrough").and_then(Value::as_bool).unwrap_or(false);
    let ov = OV.lock();
    let finder_open = win("finder").is_some_and(|w| w.is_visible().unwrap_or(false));
    json!({
        "locked": ov.locked,
        "minimap": { "open": is_open("minimap"), "seeThrough": see("minimap") },
        "gps": { "open": is_open("gps"), "seeThrough": see("gps") },
        "finder": { "open": finder_open },
        "keys": keys(),
        "defaults": DEFAULT_KEYS.iter().map(|(k, v)| (k.to_string(), json!(v))).collect::<Map<_, _>>(),
        "labels": KEY_LABELS.iter().map(|(k, v)| (k.to_string(), json!(T!(v)))).collect::<Map<_, _>>(),
        "keyErrors": ov.key_errors,
    })
}

// ---------- hotkeys ----------
/// F8: enlarge the minimap to nearly the whole screen and show the whole map; again: back to its own size and the player.
fn whole_map() {
    let Some(w) = win("minimap").filter(|w| w.is_visible().unwrap_or(false)) else {
        // closed: open it and enlarge it in the same press (at once if it was made ahead of time)
        open("minimap", true);
        if loaded("minimap") && is_open("minimap") {
            whole_map();
            OV.lock().big_opened = true;
            return;
        }
        std::thread::spawn(|| {
            for _ in 0..100 {
                std::thread::sleep(Duration::from_millis(50));
                if loaded("minimap") && win("minimap").is_some_and(|w| w.is_visible().unwrap_or(false)) {
                    let _ = app().run_on_main_thread(|| {
                        whole_map();
                        OV.lock().big_opened = true;
                    });
                    return;
                }
            }
        });
        return;
    };
    let prev = OV.lock().big_prev.take();
    if prev.is_some() && std::mem::take(&mut OV.lock().big_opened) {
        OV.lock().big_prev = prev; // close() puts it back to this size before hiding it
        close("minimap"); // F8 opened it, so F8 closes it again
        return;
    }
    let cmd = if prev.is_some() { "overviewOff" } else { "overview" };
    match prev {
        Some((x, y, wd, ht)) => {
            let _ = w.set_position(PhysicalPosition::new(x, y));
            let _ = w.set_size(PhysicalSize::new(wd, ht));
        }
        None => {
            let (Ok(p), Ok(sz)) = (w.outer_position(), w.inner_size()) else { return };
            let Some(m) = w.current_monitor().ok().flatten() else { return };
            let (mp, ms) = (m.position(), m.size());
            // 92 % of the screen, centred, so the game's edges (and its own HUD) stay a little visible
            let (bw, bh) = ((ms.width as f64 * 0.92) as u32, (ms.height as f64 * 0.92) as u32);
            OV.lock().big_prev = Some((p.x, p.y, sz.width, sz.height));
            let _ = w.set_position(PhysicalPosition::new(mp.x + (ms.width - bw) as i32 / 2, mp.y + (ms.height - bh) as i32 / 2));
            let _ = w.set_size(PhysicalSize::new(bw, bh));
        }
    }
    // after the window has its new size, so the map fits the right area
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(120));
        emit_to("minimap", "overlay-cmd", cmd); // overviewOff: back to the player
    });
}
fn run_action(action: &str) {
    match action {
        "toggleMinimap" => toggle("minimap"),
        "toggleGps" => toggle("gps"),
        "seeThrough" => toggle_see_through("minimap"),
        "zoomPlayer" => emit("overlay-cmd", "zoomPlayer", None),
        "overview" => whole_map(),
        "lock" => {
            let l = OV.lock().locked;
            set_locked(!l)
        }
        "toggleFinder" => toggle("finder"),
        "scanItem" => crate::handlers::scan_now(),
        "openLastWiki" => crate::handlers::open_last_scanned("wiki"),
        "openLastDev" => crate::handlers::open_last_scanned("dev"),
        _ => {}
    }
}
/// Registers the global hotkeys. Keys another program (or a second copy of this app) already holds are
/// tried again every 15 s for 10 minutes, so they start working once that program lets go.
pub fn register_keys() {
    let gs = app().global_shortcut();
    let _ = gs.unregister_all();
    // self-test windows never take hotkeys, so they can't steal them from the real app
    if std::env::var("TQ_SELFTEST").is_ok() && std::env::var("TQ_SELFTEST_KEYS").is_err() {
        OV.lock().key_errors = vec![];
        return;
    }
    let mut errors = vec![];
    let mut binds = vec![];
    for (action, accel) in keys() {
        let accel = accel.as_str().unwrap_or("").to_string();
        if accel.is_empty() {
            continue;
        }
        binds.extend(tc_net::keyhook::parse_accel(&accel, &action));
        let a = action.clone();
        let ok = gs
            .on_shortcut(accel.as_str(), move |_app, _sc, ev| {
                // with the game in front the keyboard hook runs it (Windows hotkeys don't arrive there); never twice
                if ev.state() == ShortcutState::Pressed && !(tc_net::keyhook::running() && tc_net::keyhook::tarkov_foreground()) {
                    // creating a window in the hotkey handler can deadlock: leave it to the main thread
                    let a = a.clone();
                    let _ = app().run_on_main_thread(move || run_action(&a));
                }
            })
            .is_ok();
        if !ok {
            errors.push(accel);
        }
    }
    tc_net::keyhook::set_binds(binds);
    start_key_hook();
    let retry = !errors.is_empty();
    OV.lock().key_errors = errors;
    emit("overlay-state", state(), None);
    if retry && !KEY_RETRY.swap(true, Ordering::SeqCst) {
        std::thread::spawn(|| {
            for _ in 0..40 {
                std::thread::sleep(Duration::from_secs(15));
                // keys being captured in settings (paused) or already fine: nothing to do
                if PAUSED.load(Ordering::SeqCst) || OV.lock().key_errors.is_empty() {
                    break;
                }
                register_keys(); // the shortcut plugin runs the OS calls on the main thread itself
            }
            KEY_RETRY.store(false, Ordering::SeqCst);
        });
    }
}
/// Listen-only keyboard hook: the same hotkeys while the game is in front (see tc_net::keyhook).
fn start_key_hook() {
    let r = tc_net::keyhook::start(|a| {
        if !PAUSED.load(Ordering::SeqCst) {
            let _ = app().run_on_main_thread(move || run_action(&a));
        }
    });
    if let Err(e) = r {
        tc_core::applog::error("keyhook", &e);
    }
}
static KEY_RETRY: AtomicBool = AtomicBool::new(false);
static PAUSED: AtomicBool = AtomicBool::new(false);
/// While a new key is being captured in settings, hotkeys are temporarily released (otherwise Windows swallows the key)
pub fn pause_keys(pause: bool) -> Value {
    PAUSED.store(pause, Ordering::SeqCst);
    if pause {
        let _ = app().global_shortcut().unregister_all();
    } else {
        register_keys();
    }
    state()
}

// ---------- recognition info box: top right, next to the minimap ----------
const TIP_MS: u64 = 3500;
fn place_and_show_tip(height: Option<f64>) {
    let Some(w) = win("tip") else { return };
    let Some((ax, ay)) = OV.lock().tip_anchor else { return };
    let areas = work_areas();
    let wa = areas.iter().copied().find(|a| ax >= a.0 && ax < a.0 + a.2 && ay >= a.1 && ay < a.1 + a.3).unwrap_or_else(primary_area);
    let width = kind("tip").unwrap().w;
    let cur_h = w.outer_size().map(|s| s.height as f64).unwrap_or(150.0);
    let height = height.unwrap_or(cur_h).round().clamp(60.0, 480.0);
    // Not over the middle of the game: at the top right of the game's screen. If the minimap is open there, to its
    // left (below it when there's no room); otherwise where the minimap would be.
    let inside = |b: (f64, f64, f64, f64)| {
        b.0 + b.2 / 2.0 >= wa.0 && b.0 + b.2 / 2.0 < wa.0 + wa.2 && b.1 + b.3 / 2.0 >= wa.1 && b.1 + b.3 / 2.0 < wa.1 + wa.3
    };
    let minimap = win("minimap").filter(|m| m.is_visible().unwrap_or(false)).and_then(|m| {
        let (p, s) = (m.outer_position().ok()?, m.outer_size().ok()?);
        Some((p.x as f64, p.y as f64, s.width as f64, s.height as f64))
    });
    let (mut x, mut y) = match minimap.filter(|b| inside(*b)) {
        Some((mx, my, _, _)) if mx - width - 8.0 >= wa.0 => (mx - width - 8.0, my),
        Some((mx, my, mw, mh)) => (mx + mw - width, my + mh + 8.0),
        None => {
            let kd = kind("minimap").unwrap();
            let spot = (wa.0 + wa.2 - kd.w - 40.0, wa.1 + 60.0, kd.w, kd.h);
            (spot.0 + spot.2 - width, spot.1)
        }
    };
    x = x.clamp(wa.0, (wa.0 + wa.2 - width).max(wa.0));
    y = y.clamp(wa.1, (wa.1 + wa.3 - height).max(wa.1));
    let _ = w.set_position(PhysicalPosition::new(x, y));
    let _ = w.set_size(PhysicalSize::new(width, height));
    win32::show_inactive(&w);
    let _ = w.set_ignore_cursor_events(true);
}
pub fn show_tip(payload: Value) {
    let anchor = app().cursor_position().ok().map(|p| (p.x, p.y));
    let gen = {
        let mut o = OV.lock();
        o.tip_anchor = anchor;
        o.tip_gen += 1;
        o.tip_gen
    };
    let mut cmd = payload;
    cmd["cmd"] = json!("showTip");
    cmd["hideMs"] = json!(TIP_MS);
    if win("tip").is_none() {
        open("tip", true);
    }
    send_cmd("tip", cmd);
    if loaded("tip") {
        place_and_show_tip(None);
    }
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(TIP_MS)).await;
        let mut o = OV.lock();
        if o.tip_gen == gen {
            // expired: a late size report from the tip window (first open, slow load) must not show it again
            o.tip_anchor = None;
            drop(o);
            if let Some(w) = win("tip") {
                win32::hide(&w);
            }
        }
    });
}
/// Reports height based on the info box content (only from the tip window)
pub fn tip_size(sender: &str, h: f64) {
    if sender == "tip" {
        place_and_show_tip(Some(h));
    }
}

// ---------- show the recognized item in the Item finder window (without stealing focus, hides itself) ----------
const AUTO_HIDE_MS: u64 = 9000;
fn cursor_over(w: &WebviewWindow) -> bool {
    let (Ok(p), Ok(pos), Ok(size)) = (app().cursor_position(), w.outer_position(), w.outer_size()) else { return false };
    p.x >= pos.x as f64 && p.x < (pos.x + size.width as i32) as f64 && p.y >= pos.y as f64 && p.y < (pos.y + size.height as i32) as f64
}
fn schedule_auto_hide(ms: u64) {
    let gen = {
        let mut o = OV.lock();
        o.hide_gen += 1;
        o.hide_gen
    };
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(ms)).await;
        if OV.lock().hide_gen != gen {
            return;
        }
        let Some(w) = win("finder") else { return };
        if !w.is_visible().unwrap_or(false) || w.is_focused().unwrap_or(false) {
            return;
        }
        if cursor_over(&w) {
            return schedule_auto_hide(2500);
        }
        win32::hide(&w);
        emit("overlay-state", state(), None);
    });
}
pub fn show_item(payload: Value) {
    let w = match win("finder") {
        Some(w) => w,
        None => match open("finder", true) {
            Some(w) => w,
            None => return,
        },
    };
    let auto = ST.lock().settings.get("finderAutoHide").and_then(Value::as_bool) != Some(false) && !w.is_focused().unwrap_or(false);
    let mut cmd = payload;
    cmd["cmd"] = json!("showItem");
    cmd["hideMs"] = json!(if auto { AUTO_HIDE_MS } else { 0 });
    send_cmd("finder", cmd);
    if loaded("finder") && !w.is_visible().unwrap_or(false) {
        win32::show_inactive(&w);
    }
    if auto {
        schedule_auto_hide(AUTO_HIDE_MS);
    } else {
        OV.lock().hide_gen += 1;
    }
}
/// If the Item finder window is visible, update its content too
pub fn finder_visible() -> bool {
    win("finder").is_some_and(|w| w.is_visible().unwrap_or(false))
}

pub fn restore() {
    for (k, kd) in KINDS.iter() {
        if !kd.interactive && !kd.tip {
            if cfg_get(k).get("visible").and_then(Value::as_bool).unwrap_or(false) {
                open(k, true);
            } else {
                prewarm(k);
            }
        }
    }
}
pub fn dispose() {
    let _ = app().global_shortcut().unregister_all();
}
