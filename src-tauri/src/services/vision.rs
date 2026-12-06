//! OCR, kit check, item recognition (tc-vision) → IPC. OCR/capture is blocking: runs inside spawn_blocking.
//! Screen captures are processed in memory only; the game's screenshots are opened read-only.
use super::data;
use crate::state::{self, ST};
use crate::{app, emit_to};
use anyhow::{anyhow, Result};
use base64::Engine;
use once_cell::sync::Lazy;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri_plugin_dialog::DialogExt;
use tc_core::{cache_dir, user_dir, J, T};
use tc_vision::{Candidate, Kits, Scanner};

static KITS: Lazy<Kits> = Lazy::new(|| Kits::new(user_dir().join("kits.json")));
static SCANNER: Lazy<Scanner> = Lazy::new(|| Scanner::new(crate::core_emit()));
static BUSY: AtomicBool = AtomicBool::new(false);

fn cands(v: &Value) -> Vec<Candidate> {
    serde_json::from_value(v.clone()).unwrap_or_default()
}
fn shots_dir() -> Option<PathBuf> {
    Some(state::shots_dir()).filter(|p| p.is_dir())
}
fn b64(b: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(b)
}

/// File picker (multiple, images); at most `max` files
async fn pick_images(title: String, max: usize) -> Option<Vec<PathBuf>> {
    let mut d = app().dialog().file().set_title(title).add_filter(T!("Resim"), &["png", "jpg", "jpeg", "bmp"]);
    if let Some(s) = shots_dir() {
        d = d.set_directory(s);
    }
    let r = tokio::task::spawn_blocking(move || d.blocking_pick_files()).await.ok()??;
    Some(r.into_iter().filter_map(|p| p.into_path().ok()).take(max).collect())
}

/// F3: capture the area around the cursor (in memory), recognize from the icon; if unsure, try by name
pub async fn scan_now() {
    if BUSY.swap(true, Ordering::SeqCst) {
        return;
    }
    let r = SCANNER
        .scan_now(|| async {
            match data::item_name_candidates().await {
                Ok(v) => cands(&v),
                Err(_) => vec![],
            }
        })
        .await;
    BUSY.store(false, Ordering::SeqCst);
    if let Some(r) = r {
        super::on_scan_result(r);
    }
}

pub async fn dispatch(sender: &str, ch: &str, a: &Value) -> Option<Result<Value>> {
    let r: Result<Value> = async {
        Ok(match ch {
            // ---------- item recognition ----------
            "scan:icons" => serde_json::to_value(tc_vision::icons(&cache_dir(), a).await)?,
            "scan:indexLoad" => tc_vision::index_load(&cache_dir()),
            "scan:indexSave" => json!(tc_vision::index_save(&cache_dir(), a)?),
            "scan:result" => {
                SCANNER.handle_result(a);
                Value::Null
            }

            // ---------- kit check ----------
            "kits:get" => KITS.get(),
            "kits:save" => KITS.save(a),
            "kits:shots" => {
                let picked = if a.b("pick") {
                    Some(pick_images(T!("Envanter ekran görüntülerini seç"), 12).await.unwrap_or_default())
                } else {
                    None
                };
                let since = a.n("since").unwrap_or(0.0);
                let dir = shots_dir();
                serde_json::to_value(KITS.shots(dir.as_deref(), since, picked))?
            }
            "kits:shotBytes" => {
                let f = a.as_str().unwrap_or("").to_string();
                let dir = shots_dir();
                let b = tokio::task::spawn_blocking(move || KITS.shot_bytes(&f, dir.as_deref())).await??;
                json!(b64(&b))
            }
            "kits:layout" => {
                let f = a.as_str().unwrap_or("").to_string();
                let slot = cands(&data::slot_candidates(false).await?);
                let all = cands(&data::slot_candidates(true).await?);
                let dir = shots_dir();
                let lay = tokio::task::spawn_blocking(move || KITS.layout(&f, dir.as_deref(), &slot, &all)).await??;
                serde_json::to_value(lay)?
            }

            // ---------- quest list from screenshot (setup) ----------
            "ocr:questShots" => {
                let picked = if a.b("pick") {
                    Some(pick_images(T!("Görevler ekranının ekran görüntülerini seç"), 80).await.unwrap_or_default())
                } else {
                    None
                };
                let since = a.n("since").unwrap_or(0.0);
                // setup listens for new screenshots: files read before are skipped, and so are position shots
                // (taken in raid, their name holds coordinates; a Tasks screen shot is taken in the menu)
                let skip: Vec<String> = a
                    .get("skip")
                    .and_then(Value::as_array)
                    .map(|v| v.iter().filter_map(|x| x.as_str().map(String::from)).collect())
                    .unwrap_or_default();
                let auto = picked.is_none();
                let files: Vec<_> = tc_vision::quest_shot_files(shots_dir().as_deref(), since, picked)
                    .into_iter()
                    .filter(|f| {
                        let n = f.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
                        !skip.contains(&n) && !(auto && tc_logs::parse_screenshot_name(&n).is_some())
                    })
                    .collect();
                let names: Vec<String> = files.iter().filter_map(|f| f.file_name().map(|n| n.to_string_lossy().to_string())).collect();
                if files.is_empty() {
                    return Ok(json!({ "files": 0, "found": [], "names": [] }));
                }
                let c = cands(&data::task_name_candidates().await?);
                let label = sender.to_string();
                let mode = ST.lock().active_mode();
                let res = tokio::task::spawn_blocking(move || {
                    tc_vision::quest_shots(&files, &c, Some(&mode), |done, total| {
                        emit_to(&label, "ocr-progress", json!({ "done": done, "total": total }))
                    })
                })
                .await?;
                let mut v = serde_json::to_value(res)?;
                v["names"] = json!(names);
                v
            }
            _ => return Err(anyhow!("__none__")),
        })
    }
    .await;
    match r {
        Err(e) if e.to_string() == "__none__" => None,
        other => Some(other),
    }
}

#[allow(dead_code)]
fn _lang() -> String {
    ST.lock().active_mode()
}
