//! Tarkov Companion — main application (counterpart of Electron's main.js).
//! RULE: never touches the game process, memory, network traffic or BattlEye. It only reads the
//! NAMES of the screenshots the game writes to disk, and its log files, read-only.
pub mod handlers;
pub mod overlays;
pub mod power;
pub mod selftest;
pub mod services;
pub mod state;
pub mod updater;
pub mod watch;
pub mod win32;

use once_cell::sync::OnceCell;
use serde::Serialize;
use serde_json::Value;
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, EventTarget, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const APP_NAME: &str = "Tarkov Companion";
pub static APP: OnceCell<AppHandle> = OnceCell::new();

pub fn app() -> &'static AppHandle {
    APP.get().expect("app has not started")
}

// ---------- events ----------
/// Broadcast to all windows (Electron's send). `except`: label of the sending window.
pub fn emit<S: Serialize + Clone>(channel: &str, payload: S, except: Option<&str>) {
    if let Some(app) = APP.get() {
        let r = match except {
            Some(label) => {
                let label = label.to_string();
                app.emit_filter(channel, payload, move |t| match t {
                    EventTarget::WebviewWindow { label: l } | EventTarget::Webview { label: l } | EventTarget::Window { label: l } => {
                        *l != label
                    }
                    _ => true,
                })
            }
            None => app.emit(channel, payload),
        };
        if let Err(e) = r {
            tc_core::applog::error("emit", format!("{channel}: {e}"));
        }
    }
    if tc_core::PHONE_CHANNELS.contains(&channel) {
        handlers::phone_notify();
    }
}
pub fn emit_to<S: Serialize + Clone>(label: &str, channel: &str, payload: S) {
    if let Some(app) = APP.get() {
        let _ = app.emit_to(EventTarget::webview_window(label), channel, payload);
    }
}
pub fn core_emit() -> tc_core::Emit {
    std::sync::Arc::new(|ch: &str, v: Value| emit(ch, v, None))
}

// ---------- windows ----------
/// Before the page loads: translation pack and view (main | minimap | gps | finder | tip).
/// The init script is fixed when the window is opened; after a language change, the language written to the window session
/// (sessionStorage) overrides it on reload.
static DICT_JSON: once_cell::sync::Lazy<String> = once_cell::sync::Lazy::new(|| tc_core::i18n::en_dict().to_string());
fn init_script(view: &str) -> String {
    format!(
        "(function(){{var l={lang};try{{var o=sessionStorage.getItem('tqLang');if(o)l=o;}}catch(e){{}}window.__TQ_I18N__={{lang:l,dict:{dict}}};window.__TQ_VIEW__={view};}})();",
        lang = serde_json::to_string(&tc_core::i18n::lang()).unwrap(),
        dict = *DICT_JSON,
        view = serde_json::to_string(view).unwrap()
    )
}
/// Language changed: reload all windows with the new language
pub fn reload_all_windows() {
    let l = serde_json::to_string(&tc_core::i18n::lang()).unwrap();
    for (_, w) in app().webview_windows() {
        let _ = w.eval(format!("try{{sessionStorage.setItem('tqLang',{l})}}catch(e){{}};location.reload();"));
    }
}
pub fn window_builder<'a>(app: &'a AppHandle, label: &'a str, view: &str) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    WebviewWindowBuilder::new(app, label, WebviewUrl::App(PathBuf::from("renderer/index.html")))
        .initialization_script(init_script(view))
        .on_navigation(|url| {
            // no navigation outside the app's own pages; https links open in the browser
            let own = url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost");
            if !own && url.scheme() == "https" {
                handlers::open_external(url.as_str());
            }
            own
        })
}

fn create_main_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    // Test mode only: TQ_SELFTEST_POS="x,y" opens the window there (e.g. on a second monitor)
    let test_pos = std::env::var("TQ_SELFTEST").ok().and(std::env::var("TQ_SELFTEST_POS").ok()).and_then(|p| {
        let (x, y) = p.split_once(',')?;
        Some((x.trim().parse::<i32>().ok()?, y.trim().parse::<i32>().ok()?))
    });
    let w = window_builder(app, "main", "main")
        .title(APP_NAME)
        .inner_size(1500.0, 900.0)
        .min_inner_size(900.0, 560.0)
        .background_color(tauri::window::Color(0x14, 0x16, 0x1a, 0xff))
        .visible(test_pos.is_none())
        .build()?;
    // Test mode only: the window is created hidden, moved, then shown, so it never flashes on the main monitor
    if let Some((x, y)) = test_pos {
        let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
        let _ = w.show();
    }
    w.on_window_event(|e| {
        if let tauri::WindowEvent::Destroyed = e {
            // when the main window closes, the overlays close too
            updater::on_quit();
            crate::app().exit(0);
        }
    });
    Ok(w)
}

/// %APPDATA%\tarkov-yardimci: progress stays in the same place even if the product name changes
fn resolve_user_dir(app: &AppHandle) -> PathBuf {
    if let Ok(d) = std::env::var("TQ_USERDATA") {
        return PathBuf::from(d);
    }
    app.path().data_dir().map(|d| d.join("tarkov-yardimci")).unwrap_or_else(|_| std::env::temp_dir().join("tarkov-yardimci"))
}

#[tauri::command]
async fn ipc(window: WebviewWindow, channel: String, arg: Value) -> Result<Value, String> {
    // Interface size (Settings → General): zooms only this window's page, like the browser zoom
    if channel == "ui:zoom" {
        let z = arg.as_f64().unwrap_or(1.0).clamp(0.8, 1.5);
        window.set_zoom(z).map_err(|e| e.to_string())?;
        return Ok(Value::Null);
    }
    handlers::dispatch(window.label(), &channel, arg).await.map_err(|e| {
        // the channel name only: arguments can hold the user's own text or paths
        tc_core::applog::error("ipc", format!("{channel}: {e:#}"));
        e.to_string()
    })
}

pub fn run() {
    power::lower(); // first, so the page processes start at the lower priority too
    let selftest = std::env::var("TQ_SELFTEST").is_ok();
    let mut builder = tauri::Builder::default();
    if !selftest {
        // single instance: if opened a second time, the existing window is brought to the front
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }));
    }
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![ipc])
        .setup(move |app| {
            let handle = app.handle().clone();
            let _ = APP.set(handle.clone());
            tc_core::set_user_dir(resolve_user_dir(&handle));
            tc_core::applog::install_panic_hook();
            tc_core::applog::info("start", format!("Tarkov Companion {} on {}", env!("CARGO_PKG_VERSION"), std::env::consts::OS));
            state::load();
            state::daily_backup();
            handlers::start(&handle);
            create_main_window(&handle)?;
            overlays::register_keys();
            updater::init(&handle);
            if selftest {
                selftest::spawn();
            } else {
                overlays::restore();
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Tarkov Companion failed to start")
        .run(|_app, ev| {
            if let tauri::RunEvent::Exit = ev {
                handlers::shutdown();
            }
        });
}
