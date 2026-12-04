//! Test mode (developer). TQ_USERDATA replaces the data folder, TQ_SHOTS_DIR the screenshots folder.
//! TQ_SELFTEST=<folder>: starts, saves summary.json, progress.json and screen.png, then exits.
//! Extra: TQ_SELFTEST_EVAL=<js file>, TQ_SELFTEST_OVERLAYS=minimap,gps, TQ_SELFTEST_DROP=<name> (writes only to the test folder).
//! The UI sends results back via the `selftest:report` channel (eval doesn't return values in Tauri).
use crate::{app, state::ST, win32};
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use serde_json::Value;
use std::collections::HashMap;
use std::path::PathBuf;
use std::time::Duration;
use tauri::Manager;

static REPORTS: Lazy<Mutex<HashMap<String, Value>>> = Lazy::new(|| Mutex::new(HashMap::new()));

/// Report from the UI (channel: selftest:report, arg: {key, value})
pub fn report(arg: &Value) {
    if let Some(k) = arg.get("key").and_then(Value::as_str) {
        REPORTS.lock().insert(k.to_string(), arg.get("value").cloned().unwrap_or(Value::Null));
    }
}
async fn ask(label: &str, key: &str, expr: &str, timeout_ms: u64) -> Option<Value> {
    REPORTS.lock().remove(key);
    let w = app().get_webview_window(label)?;
    let js = format!(
        "Promise.resolve().then(async () => {{ try {{ return await ({expr}); }} catch (e) {{ return {{ __error: String(e && e.stack || e) }}; }} }}).then(v => window.__TAURI__.core.invoke('ipc', {{ channel: 'selftest:report', arg: {{ key: {k}, value: v === undefined ? null : v }} }}));",
        k = serde_json::to_string(key).unwrap()
    );
    w.eval(&js).ok()?;
    let mut waited = 0;
    while waited < timeout_ms {
        if let Some(v) = REPORTS.lock().remove(key) {
            return Some(v);
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
        waited += 100;
    }
    None
}
async fn wait_true(label: &str, expr: &str, tries: u32) {
    for _ in 0..tries {
        if ask(label, "ready", expr, 1500).await == Some(Value::Bool(true)) {
            return;
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
}

pub fn spawn() {
    tauri::async_runtime::spawn(async {
        let out = PathBuf::from(std::env::var("TQ_SELFTEST").unwrap_or_default());
        if let Err(e) = run(&out).await {
            eprintln!("[selftest] {e:#}");
        }
        app().exit(0);
    });
}

async fn run(out: &PathBuf) -> anyhow::Result<()> {
    std::fs::create_dir_all(out)?;
    let overlays: Vec<String> =
        std::env::var("TQ_SELFTEST_OVERLAYS").unwrap_or_default().split(',').filter(|s| !s.is_empty()).map(String::from).collect();
    for k in &overlays {
        let k = k.clone();
        let _ = app().run_on_main_thread(move || {
            crate::overlays::open(&k, true);
        });
    }
    wait_true("main", "state.ready === true && !!map", 120).await;
    tokio::time::sleep(Duration::from_secs(4)).await;
    if let (Ok(drop), Ok(_)) = (std::env::var("TQ_SELFTEST_DROP"), std::env::var("TQ_SHOTS_DIR")) {
        // writes only to the test folder, never to the real Tarkov folder
        std::fs::write(crate::state::shots_dir().join(drop), b"")?;
        tokio::time::sleep(Duration::from_millis(4500)).await;
    }
    if let Ok(f) = std::env::var("TQ_SELFTEST_EVAL") {
        let code = std::fs::read_to_string(f)?;
        let r = ask("main", "eval", &format!("(async () => {{ return await eval({}); }})()", serde_json::to_string(&code)?), 60_000).await;
        std::fs::write(out.join("eval.json"), serde_json::to_string_pretty(&r)?)?;
        tokio::time::sleep(Duration::from_secs(3)).await;
    }
    let summary = ask(
        "main",
        "summary",
        r#"({
    ready: state.ready, mode: state.mode, logMode: state.logMode, currentMap: state.currentMap, mapSource: state.mapSource,
    tasks: state.tasks.length, questStatus: document.getElementById('questStatus').textContent,
    tabs: [...document.querySelectorAll('#questTabs button')].map(b=>b.textContent),
    firstQuests: [...document.querySelectorAll('#questList .quest .name')].slice(0,8).map(e=>e.textContent),
    lastPos: state.lastPos && { file: state.lastPos.fileName, pos: state.lastPos.position, yaw: state.lastPos.yaw },
    posInfo: document.getElementById('posInfo').innerText,
    playerMarker: !!document.querySelector('.player-marker'),
    svgLoaded: !!document.querySelector('.svg-map .base-layer'),
    progressQuests: Object.keys(state.progress.quests).length,
    level: state.progress.level,
    extra: window.__selftest || null,
    lang: typeof LANG !== 'undefined' ? LANG : null,
    i18nMissing: window.__i18nMissing ? window.__i18nMissing().slice(0, 400) : null,
    errors: window.__tqErrors || [],
  })"#,
        20_000,
    )
    .await;
    std::fs::write(out.join("summary.json"), serde_json::to_string_pretty(&summary)?)?;
    std::fs::write(out.join("progress.json"), serde_json::to_string_pretty(&ST.lock().progress)?)?;
    shot("main", &out.join("screen.png")).await;
    for k in &overlays {
        wait_true(k, "state.ready === true", 60).await;
        tokio::time::sleep(Duration::from_millis(2500)).await;
        if let (true, Ok(q)) = (k == "finder", std::env::var("TQ_SELFTEST_FINDER_Q")) {
            // wait until item data is loaded, then search and open the first result
            wait_true(k, "typeof idb !== 'undefined' && !!idb.data", 60).await;
            let expr = format!(
                "(async () => {{ const i = document.getElementById('fdInput'); i.value = {}; fdSearch(); if (fd.list[0]) fdShow(fd.list[0]); return {{ value: i.value, results: fd.list.length }}; }})()",
                serde_json::to_string(&q)?
            );
            let r = ask(k, "finderq", &expr, 10_000).await;
            std::fs::write(out.join("finderq.json"), serde_json::to_string_pretty(&r)?)?;
            tokio::time::sleep(Duration::from_millis(1500)).await;
        }
        let info = ask(k, "info", "window.__overlayInfo ? window.__overlayInfo() : null", 10_000).await;
        std::fs::write(out.join(format!("{k}.json")), serde_json::to_string_pretty(&info)?)?;
        shot(k, &out.join(format!("{k}.png"))).await;
    }
    Ok(())
}
async fn shot(label: &str, file: &PathBuf) {
    let Some(w) = app().get_webview_window(label) else { return };
    let _ = w.show();
    tokio::time::sleep(Duration::from_millis(1000)).await;
    if let Some(png) = win32::capture_png(&w) {
        let _ = std::fs::write(file, png);
    }
}
