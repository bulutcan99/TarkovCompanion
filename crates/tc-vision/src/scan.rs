//! Item recognition (scan.js, main-process side): on the hotkey, a screenshot around the cursor is taken,
//! the UI (scanner.js, canvas) does the recognition; if that fails, the item name is read via OCR.
//! Does not touch the game: no access to the game process, memory or network, sends no keys/mouse to the game.
//! The image is never written to disk or sent anywhere; processed in memory only.
//! Comparison images: tarkov.dev's public item grid images (assets.tarkov.dev), cached on disk.
use crate::ocr::{self, PrepareOpts, Psm, RecognizeOpts};
use crate::text::{best_match, BestMatch, Candidate};
use anyhow::{anyhow, Result};
use image::RgbaImage;
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use regex::Regex;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tc_core::{Emit, T};
use tokio::sync::oneshot;

static ID_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^[0-9a-f]{24}$").unwrap());

/// Crop sent to the UI ('scan-image' event): `{w, h, data (BGRA), px, py, S, screenH}`.
/// `data` goes as a base64 string (a number array was ~15 MB of JSON per scan at 1440p and made every scan slow);
/// bridge.js turns it back into bytes.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CropPayload {
    pub w: u32,
    pub h: u32,
    #[serde(serialize_with = "ser_b64")]
    pub data: Vec<u8>,
    pub px: i64,
    pub py: i64,
    #[serde(rename = "S")]
    pub s: f64,
    pub screen_h: u32,
}

fn ser_b64<S: serde::Serializer>(b: &[u8], s: S) -> std::result::Result<S::Ok, S::Error> {
    use base64::Engine;
    s.serialize_str(&base64::engine::general_purpose::STANDARD.encode(b))
}

fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// Crop the area around the cursor from the image (cell ≈ 63 px @1080p; scale follows screen height). Output is BGRA.
pub fn crop_around(img: &RgbaImage, cx: f64, cy: f64) -> CropPayload {
    let (wi, hi) = img.dimensions();
    let s = 63.0 * hi as f64 / 1080.0;
    let r = js_round(s * 6.5);
    let x = js_round(cx - r).clamp(0.0, (wi as f64 - 1.0).max(0.0));
    let y = js_round(cy - r).clamp(0.0, (hi as f64 - 1.0).max(0.0));
    let w = (wi as f64 - x).min(2.0 * r).max(0.0) as u32;
    let h = (hi as f64 - y).min(2.0 * r).max(0.0) as u32;
    let c = image::imageops::crop_imm(img, x as u32, y as u32, w, h).to_image();
    let mut data = c.into_raw();
    for p in data.as_chunks_mut::<4>().0 {
        p.swap(0, 2);
    }
    CropPayload { w, h, data, px: js_round(cx - x) as i64, py: js_round(cy - y) as i64, s, screen_h: hi }
}

/// Name scan result: `{key, score, second, text}`
#[derive(Debug, Clone, Serialize)]
pub struct NameScan {
    pub key: String,
    pub score: f64,
    pub second: f64,
    pub text: String,
}

/// Read the item name via OCR and match it against item names: first from the game's own hover box (the black box
/// with the full name the game shows next to the cursor, which can cover the short name in the item's corner),
/// then from the text line around the cursor (title of the inspect window).
/// Blocking (OCR): in async code call inside `spawn_blocking`.
pub fn name_scan(img: &RgbaImage, cx: f64, cy: f64, cands: &[Candidate]) -> Result<Option<NameScan>> {
    let k = img.height() as f64 / 1080.0;
    let from_box = match hover_box(img, cx, cy) {
        Some((x, y, w, h)) => ocr_match(&image::imageops::crop_imm(img, x, y, w, h).to_image(), k, cands)?,
        None => None,
    };
    if from_box.as_ref().is_some_and(|b| b.score >= 0.8) {
        return Ok(from_box);
    }
    // the line around the cursor: full names only. The grid shows other items' short names (e.g. "Krasavch.") on
    // the same line, and matching those gave the wrong item.
    let full: Vec<Candidate> =
        cands.iter().map(|c| Candidate { key: c.key.clone(), names: c.names.iter().take(1).cloned().collect() }).collect();
    let line = name_line_scan(img, cx, cy, &full)?;
    Ok(match (from_box, line) {
        (Some(a), Some(b)) => Some(if a.score >= b.score { a } else { b }),
        (a, b) => a.or(b),
    })
}

/// The game's hover box near the cursor: a pure black rectangle holding the full item name.
/// Returns `(x, y, w, h)` in image pixels. Rows through the text are broken by letters, so the box is found from
/// its fully black rows (above and below the text) that start and end at the same x.
pub fn hover_box(img: &RgbaImage, cx: f64, cy: f64) -> Option<(u32, u32, u32, u32)> {
    let (wi, hi) = img.dimensions();
    let k = hi as f64 / 1080.0;
    let x0 = (cx - 80.0 * k).max(0.0) as u32;
    let x1 = ((cx + 640.0 * k).max(0.0) as u32).min(wi);
    let y0 = (cy - 140.0 * k).max(0.0) as u32;
    let y1 = ((cy + 100.0 * k).max(0.0) as u32).min(hi);
    if x0 >= x1 || y0 >= y1 {
        return None;
    }
    let min_run = (90.0 * k) as u32;
    let black = |x: u32, y: u32| {
        let p = img.get_pixel(x, y).0;
        p[0].max(p[1]).max(p[2]) <= 8
    };
    // longest black run of each row: (y, start, end)
    let mut rows: Vec<(u32, u32, u32)> = Vec::new();
    for y in y0..y1 {
        let mut best = (0u32, 0u32);
        let mut start: Option<u32> = None;
        for x in x0..=x1 {
            let b = x < x1 && black(x, y);
            match (b, start) {
                (true, None) => start = Some(x),
                (false, Some(s0)) => {
                    if x - s0 > best.1 - best.0 {
                        best = (s0, x);
                    }
                    start = None;
                }
                _ => {}
            }
        }
        if best.1 - best.0 >= min_run {
            rows.push((y, best.0, best.1));
        }
    }
    // rows with the same left and right edge belong to one box; the text rows between them may be missing
    let gap = (40.0 * k) as u32 + 1;
    let tol = (3.0 * k).ceil() as u32 + 1;
    let mut best: Option<(f64, (u32, u32, u32, u32))> = None;
    let mut i = 0;
    while i < rows.len() {
        let (ya, l, r) = rows[i];
        let mut yb = ya;
        let mut j = i + 1;
        while j < rows.len() && rows[j].0 - yb <= gap && rows[j].1.abs_diff(l) <= tol && rows[j].2.abs_diff(r) <= tol {
            yb = rows[j].0;
            j += 1;
        }
        let h = yb + 1 - ya;
        if h as f64 >= 16.0 * k && h as f64 <= 90.0 * k && j - i >= 4 {
            // the box nearest to the cursor
            let d = ((l + r) as f64 / 2.0 - cx).abs() * 0.3 + ((ya + yb) as f64 / 2.0 - cy).abs();
            if best.as_ref().is_none_or(|b| d < b.0) {
                best = Some((d, (l, ya, r - l, h)));
            }
        }
        i = j.max(i + 1);
    }
    best.map(|b| b.1)
}

/// The text line around the cursor (title of the inspect window).
fn name_line_scan(img: &RgbaImage, cx: f64, cy: f64, cands: &[Candidate]) -> Result<Option<NameScan>> {
    let (wi, hi) = img.dimensions();
    let k = hi as f64 / 1080.0;
    let x = js_round(cx - 260.0 * k).max(0.0);
    let y = js_round(cy - 16.0 * k).max(0.0);
    let w = (wi as f64 - x).min(js_round(800.0 * k));
    let h = (hi as f64 - y).min(js_round(32.0 * k));
    if w < 20.0 || h < 8.0 {
        return Ok(None);
    }
    let c = image::imageops::crop_imm(img, x as u32, y as u32, w as u32, h as u32).to_image();
    ocr_match(&c, k, cands)
}

/// OCR one image strip as a single line and match the text (and its parts) against the candidates.
fn ocr_match(c: &RgbaImage, k: f64, cands: &[Candidate]) -> Result<Option<NameScan>> {
    let g = ocr::prepare(c, PrepareOpts { scale: (2.0 / k).max(1.0), threshold: None });
    let res = ocr::recognize_gray(&g, RecognizeOpts { psm: Psm::SingleLine, words: false })?;
    static SPLIT: Lazy<Regex> = Lazy::new(|| Regex::new(r"\s{2,}|[|]").unwrap());
    let mut texts: Vec<String> = Vec::new();
    let mut seen = HashSet::new();
    let mut add = |t: String| {
        if seen.insert(t.clone()) {
            texts.push(t);
        }
    };
    for l in &res.lines {
        add(l.text.clone());
        for part in SPLIT.split(&l.text) {
            if part.trim().chars().count() > 3 {
                add(part.trim().to_string());
            }
        }
    }
    let mut best: Option<NameScan> = None;
    for t in texts {
        if let Some(BestMatch { key, score, second }) = best_match(&t, cands) {
            if best.as_ref().is_none_or(|b| score > b.score) {
                best = Some(NameScan { key, score, second, text: t });
            }
        }
    }
    Ok(best)
}

// ---------- screen capture ----------
/// The captured screen (the monitor the cursor is on) and the cursor position in that image. In memory only.
pub struct Captured {
    pub img: RgbaImage,
    pub cx: f64,
    pub cy: f64,
}

/// Captures the whole monitor the cursor is on via GDI (physical pixels). Never written to disk.
#[cfg(windows)]
pub fn capture_screen_at_cursor() -> Result<Captured> {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::Graphics::Gdi::*;
    use windows::Win32::UI::HiDpi::{SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
    use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;
    unsafe {
        // On scaled (e.g. 125%) screens, get the real pixels
        let old = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let res = (|| -> Result<Captured> {
            let mut pt = POINT::default();
            GetCursorPos(&mut pt)?;
            let mon = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
            let mut mi = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
            if !GetMonitorInfoW(mon, &mut mi).as_bool() {
                return Err(anyhow!(T!("Ekran yakalanamadı")));
            }
            let rc = mi.rcMonitor;
            let (w, h) = (rc.right - rc.left, rc.bottom - rc.top);
            if w <= 0 || h <= 0 {
                return Err(anyhow!(T!("Ekran yakalanamadı")));
            }
            let screen = GetDC(None);
            let mem = CreateCompatibleDC(screen);
            let bmp = CreateCompatibleBitmap(screen, w, h);
            let old_obj = SelectObject(mem, bmp);
            let ok = BitBlt(mem, 0, 0, w, h, screen, rc.left, rc.top, SRCCOPY | CAPTUREBLT);
            let mut bi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: w,
                    biHeight: -h, // top to bottom
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut buf = vec![0u8; (w * h * 4) as usize];
            let lines = GetDIBits(mem, bmp, 0, h as u32, Some(buf.as_mut_ptr().cast()), &mut bi, DIB_RGB_COLORS);
            SelectObject(mem, old_obj);
            let _ = DeleteObject(bmp);
            let _ = DeleteDC(mem);
            ReleaseDC(None, screen);
            ok?;
            if lines != h {
                return Err(anyhow!(T!("Ekran yakalanamadı")));
            }
            for p in buf.as_chunks_mut::<4>().0 {
                p.swap(0, 2); // BGRA → RGBA
                p[3] = 255;
            }
            let img = RgbaImage::from_raw(w as u32, h as u32, buf).ok_or_else(|| anyhow!(T!("Ekran yakalanamadı")))?;
            Ok(Captured { img, cx: (pt.x - rc.left) as f64, cy: (pt.y - rc.top) as f64 })
        })();
        SetThreadDpiAwarenessContext(old);
        res
    }
}
#[cfg(not(windows))]
pub fn capture_screen_at_cursor() -> Result<Captured> {
    Err(anyhow!(T!("Ekran yakalanamadı")))
}

/// Completely black image (in exclusive "Fullscreen" mode GDI returns black)
pub fn is_blank(img: &RgbaImage) -> bool {
    img.width() == 0 || img.as_raw().as_chunks::<4>().0.iter().step_by(97).all(|p| p[0] < 3 && p[1] < 3 && p[2] < 3)
}

// ---------- icon cache ----------
pub fn icon_dir(cache_dir: &Path) -> PathBuf {
    cache_dir.join("icons")
}
pub fn index_file(cache_dir: &Path) -> PathBuf {
    cache_dir.join("scan-index-v1.json")
}

/// The item's grid image (webp): first the on-disk cache, otherwise downloaded from assets.tarkov.dev and written to the cache.
pub async fn icon_bytes(cache_dir: &Path, id: &str) -> Result<Vec<u8>> {
    if !ID_RE.is_match(id) {
        return Err(anyhow!("bad id"));
    }
    let file = icon_dir(cache_dir).join(format!("{id}.webp"));
    if let Ok(b) = tokio::fs::read(&file).await {
        return Ok(b);
    }
    let buf = tc_core::get_bytes(&format!("https://assets.tarkov.dev/{id}-grid-image.webp")).await?;
    tokio::fs::create_dir_all(icon_dir(cache_dir)).await?;
    tokio::fs::write(&file, &buf).await?;
    Ok(buf)
}

/// `scan:icons` item: `{id, buf}`. `buf` is base64 (a byte array is inefficient over Tauri IPC); `null` if missing.
#[derive(Debug, Clone, Serialize)]
pub struct IconBuf {
    pub id: String,
    pub buf: Option<String>,
}

/// `scan:icons`: at most 64 ids, 8 at a time. Order is completion order (like JS).
pub async fn icons(cache_dir: &Path, ids: &Value) -> Vec<IconBuf> {
    use base64::Engine;
    let list: Vec<String> = ids
        .as_array()
        .map(|a| a.iter().filter_map(Value::as_str).filter(|s| ID_RE.is_match(s)).take(64).map(String::from).collect())
        .unwrap_or_default();
    let list = Arc::new(list);
    let next = Arc::new(AtomicUsize::new(0));
    let out = Arc::new(Mutex::new(Vec::new()));
    let mut set = tokio::task::JoinSet::new();
    for _ in 0..8 {
        let (list, next, out, dir) = (list.clone(), next.clone(), out.clone(), cache_dir.to_path_buf());
        set.spawn(async move {
            loop {
                let i = next.fetch_add(1, Ordering::SeqCst);
                let Some(id) = list.get(i) else { break };
                let buf = icon_bytes(&dir, id).await.ok().map(|b| base64::engine::general_purpose::STANDARD.encode(b));
                out.lock().push(IconBuf { id: id.clone(), buf });
            }
        });
    }
    while set.join_next().await.is_some() {}
    let v = std::mem::take(&mut *out.lock());
    v
}

/// `scan:indexLoad`
pub fn index_load(cache_dir: &Path) -> Value {
    tc_core::read_json(&index_file(cache_dir)).unwrap_or(Value::Null)
}
/// `scan:indexSave`: `false` if not an object
pub fn index_save(cache_dir: &Path, data: &Value) -> Result<bool> {
    if !data.is_object() {
        return Ok(false);
    }
    std::fs::create_dir_all(cache_dir)?;
    std::fs::write(index_file(cache_dir), serde_json::to_string(data)?)?;
    Ok(true)
}

/// Recognition request/response matcher (scan.js `createScanner`). The app crate:
/// `scan:result` → [`Scanner::handle_result`], hotkey / Shift+Click → [`Scanner::scan_now`].
pub struct Scanner {
    emit: Emit,
    pending: Mutex<HashMap<u64, oneshot::Sender<Value>>>,
    seq: AtomicU64,
    busy: AtomicBool,
}

impl Scanner {
    pub fn new(emit: Emit) -> Self {
        Scanner { emit, pending: Mutex::new(HashMap::new()), seq: AtomicU64::new(0), busy: AtomicBool::new(false) }
    }

    /// `scan:result` (the UI's reply `{reqId, ok, id, ...}`)
    pub fn handle_result(&self, r: &Value) {
        let Some(id) = r.get("reqId").and_then(Value::as_u64) else { return };
        if let Some(tx) = self.pending.lock().remove(&id) {
            let _ = tx.send(r.clone());
        }
    }

    /// Sends the crop to the UI as a 'scan-image' event and waits for the reply (on timeout `{ok:false, error}`).
    pub async fn recognize(&self, payload: &CropPayload, extra: Value, timeout: Duration) -> Value {
        let req_id = self.seq.fetch_add(1, Ordering::SeqCst) + 1;
        let (tx, rx) = oneshot::channel();
        self.pending.lock().insert(req_id, tx);
        let mut v = serde_json::to_value(payload).unwrap_or_else(|_| json!({}));
        v["reqId"] = json!(req_id);
        if let (Some(o), Some(e)) = (v.as_object_mut(), extra.as_object()) {
            for (k, x) in e {
                o.insert(k.clone(), x.clone());
            }
        }
        (self.emit)("scan-image", v);
        match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(r)) => r,
            _ => {
                self.pending.lock().remove(&req_id);
                json!({ "ok": false, "error": T!("Tanıma zaman aşımına uğradı") })
            }
        }
    }

    /// Hotkey: capture the screen, recognize from the icon; if unsure, try the name. Returns the result (with `ms` added);
    /// `None` if another scan is in progress. `name_cands`: item-name candidates (main.js itemNameCandidates).
    pub async fn scan_now<F, Fut>(&self, name_cands: F) -> Option<Value>
    where
        F: FnOnce() -> Fut,
        Fut: Future<Output = Vec<Candidate>>,
    {
        if self.busy.swap(true, Ordering::SeqCst) {
            return None;
        }
        let t0 = Instant::now();
        let r = self.scan_inner(name_cands).await;
        self.busy.store(false, Ordering::SeqCst);
        let ms = t0.elapsed().as_millis() as u64;
        Some(match r {
            Ok(mut v) => {
                v["ms"] = json!(ms);
                v
            }
            Err(e) => json!({ "ok": false, "error": e.to_string(), "ms": ms }),
        })
    }

    async fn scan_inner<F, Fut>(&self, name_cands: F) -> Result<Value>
    where
        F: FnOnce() -> Fut,
        Fut: Future<Output = Vec<Candidate>>,
    {
        // item names are ready long before (cached); taken once
        let cands: Arc<Vec<Candidate>> = Arc::new(name_cands().await);
        // how long each step took ("cap 12 · both 80 · …"), for the timing log
        let mut steps: Vec<String> = Vec::new();
        let mut t = Instant::now();
        let mut lap = |label: &str, t: &mut Instant| {
            steps.push(format!("{label} {}", t.elapsed().as_millis()));
            *t = Instant::now();
        };
        let strong = |n: &Option<NameScan>| n.as_ref().is_some_and(|n| n.score >= 0.8 && n.score - n.second >= 0.04);
        let by_name = |n: NameScan, r: &Value| {
            let rid = r.get("id").and_then(Value::as_str).filter(|s| !s.is_empty()).map(String::from);
            let old_alts = r.get("alts").and_then(Value::as_array).cloned().unwrap_or_default();
            let alts: Vec<Value> = match rid {
                Some(id) if id != n.key => std::iter::once(json!({ "id": id })).chain(old_alts).collect(),
                _ => old_alts,
            };
            json!({ "ok": true, "id": n.key, "score": n.score, "alts": alts, "via": "name" })
        };

        // 1) one capture: the icon (in the page) and the name (OCR) are read at the same time
        let cap = Arc::new(tokio::task::spawn_blocking(capture_screen_at_cursor).await??);
        lap("cap", &mut t);
        if is_blank(&cap.img) {
            return Err(anyhow!(T!("Ekran görüntüsü boş (oyun tam ekran \"Fullscreen\" modundaysa \"Borderless\" seç)")));
        }
        let (c2, c3, cl) = (cap.clone(), cap.clone(), cands.clone());
        let icon = async {
            let payload = tokio::task::spawn_blocking(move || crop_around(&c2.img, c2.cx, c2.cy)).await;
            match payload {
                Ok(p) => self.recognize(&p, json!({}), Duration::from_secs(15)).await,
                Err(e) => json!({ "ok": false, "error": e.to_string() }),
            }
        };
        let name = async { tokio::task::spawn_blocking(move || name_scan(&c3.img, c3.cx, c3.cy, &cl).ok().flatten()).await.ok().flatten() };
        let (mut r, n) = tokio::join!(icon, name);
        lap("both", &mut t);
        if r.get("ok").and_then(Value::as_bool) != Some(true) {
            if strong(&n) {
                r = by_name(n.unwrap(), &r);
            } else {
                // 2) right after a click the game may not have drawn its hover box (with the full name) yet:
                // look again often, name only (cheap, ~35 ms a look), for at most ~0.9 s
                for _ in 0..10 {
                    tokio::time::sleep(Duration::from_millis(55)).await;
                    let Ok(Ok(cap)) = tokio::task::spawn_blocking(capture_screen_at_cursor).await else { break };
                    let cl = cands.clone();
                    let n =
                        tokio::task::spawn_blocking(move || name_scan(&cap.img, cap.cx, cap.cy, &cl).ok().flatten()).await.ok().flatten();
                    lap("again", &mut t);
                    if strong(&n) {
                        r = by_name(n.unwrap(), &r);
                        break;
                    }
                }
            }
        }
        r["steps"] = json!(steps.join(" · "));
        Ok(r)
    }

    /// Test mode: have the UI recognize the given points on a screenshot on disk (scan.js scanFile)
    pub async fn scan_file(&self, file: &Path, points: &[(f64, f64)]) -> Result<Vec<Value>> {
        let img = image::open(file)?.to_rgba8();
        let mut out = Vec::new();
        for &(x, y) in points {
            let p = crop_around(&img, x, y);
            let mut r = self.recognize(&p, json!({ "debug": true }), Duration::from_secs(120)).await;
            r["x"] = json!(x);
            r["y"] = json!(y);
            out.push(r);
        }
        Ok(out)
    }
}

/// Test mode: name scan (scan.js nameScanFile). Blocking.
pub fn name_scan_file(file: &Path, points: &[(f64, f64)], cands: &[Candidate]) -> Result<Vec<Value>> {
    let img = image::open(file)?.to_rgba8();
    let mut out = Vec::new();
    for &(x, y) in points {
        let mut v = json!({ "x": x, "y": y });
        if let Some(n) = name_scan(&img, x, y, cands)? {
            if let (Some(o), Value::Object(m)) = (v.as_object_mut(), serde_json::to_value(n)?) {
                o.extend(m);
            }
        }
        out.push(v);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn crop_around_bounds() {
        let mut img = RgbaImage::new(1920, 1080);
        img.put_pixel(100, 100, image::Rgba([1, 2, 3, 255]));
        let p = crop_around(&img, 100.0, 100.0);
        assert_eq!(p.s, 63.0);
        // R = round(63*6.5) = 410 → x = 0, width is still 2R (like JS)
        assert_eq!((p.w, p.h, p.px, p.py), (820, 820, 100, 100));
        let i = ((100 * p.w + 100) * 4) as usize;
        assert_eq!(&p.data[i..i + 4], &[3, 2, 1, 255]); // BGRA
        let p = crop_around(&img, 1900.0, 1000.0);
        assert_eq!((p.w, p.h), (1920 - 1490, 1080 - 590));
        let v = serde_json::to_value(&p).unwrap();
        assert!(v.get("S").is_some() && v.get("screenH").is_some());
    }

    #[tokio::test]
    async fn result_roundtrip_and_timeout() {
        let got: Arc<Mutex<Vec<Value>>> = Arc::new(Mutex::new(vec![]));
        let g2 = got.clone();
        let sc = Arc::new(Scanner::new(Arc::new(move |ch: &str, v: Value| {
            assert_eq!(ch, "scan-image");
            g2.lock().push(v);
        })));
        let p = crop_around(&RgbaImage::new(64, 64), 10.0, 10.0);
        let sc2 = sc.clone();
        let h = tokio::spawn(async move { sc2.recognize(&p, json!({}), Duration::from_secs(5)).await });
        while got.lock().is_empty() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        let req = got.lock()[0]["reqId"].clone();
        sc.handle_result(&json!({ "reqId": req, "ok": true, "id": "x" }));
        assert_eq!(h.await.unwrap()["id"], "x");
        let p = crop_around(&RgbaImage::new(64, 64), 10.0, 10.0);
        let r = sc.recognize(&p, json!({}), Duration::from_millis(20)).await;
        assert_eq!(r["ok"], false);
    }

    #[test]
    fn index_roundtrip() {
        let dir = std::env::temp_dir().join("tc-vision-index-test");
        assert!(!index_save(&dir, &json!([1])).unwrap());
        assert!(index_save(&dir, &json!({ "v": 1 })).unwrap());
        assert_eq!(index_load(&dir), json!({ "v": 1 }));
    }
    #[test]
    fn hover_box_found_next_to_cursor() {
        // grey screen, a black 300×40 box with a light "text" stripe, cursor left of it
        let mut img = RgbaImage::from_pixel(1920, 1080, image::Rgba([60, 64, 66, 255]));
        for y in 400..440 {
            for x in 700..1000 {
                img.put_pixel(x, y, image::Rgba([0, 0, 0, 255]));
            }
        }
        for y in 414..426 {
            for x in (720..980).step_by(7) {
                img.put_pixel(x, y, image::Rgba([220, 220, 220, 255]));
            }
        }
        assert_eq!(hover_box(&img, 680.0, 450.0), Some((700, 400, 300, 40)));
        // no box: nothing found
        let plain = RgbaImage::from_pixel(1920, 1080, image::Rgba([60, 64, 66, 255]));
        assert_eq!(hover_box(&plain, 680.0, 450.0), None);
    }
}
