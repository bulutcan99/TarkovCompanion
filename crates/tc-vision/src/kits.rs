//! Kits (kits.js): the item lists the user wants to bring into each raid, and checking them against an inventory screenshot.
//! Does not touch the game: only reads (read-only) the menu screenshots the game writes to its Screenshots folder.
//! Images are processed on this computer, never sent anywhere. Kits: userData/kits.json.
use crate::ocr::{self, BBox, PrepareOpts, Psm, RecognizeOpts};
use crate::text::{match_short, norm, Candidate};
use anyhow::{anyhow, Result};
use image::RgbaImage;
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use regex::Regex;
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use tc_core::T;

/// Equipment slot headers: the frame right below them is not an item grid but a slot
pub const SLOT_HEADERS: [&str; 15] = [
    "earpiece",
    "headwear",
    "face cover",
    "armband",
    "body armor",
    "eyewear",
    "dogtag",
    "on sling",
    "on back",
    "holster",
    "sheath",
    "tactical rig",
    "backpack",
    "pouch",
    "scabbard",
];

static IMG_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)\.(png|jpe?g|bmp)$").unwrap());
static ID_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^[0-9a-f]{24}$").unwrap());
// parsers.js parseScreenshotName: in-raid screenshots have position and orientation in their name
static SHOT_POS_RE: Lazy<Regex> = Lazy::new(|| {
    let n = r"(-?\d+(?:\.\d+)?)";
    Regex::new(&format!(r"^(\d{{4}})-(\d{{2}})-(\d{{2}})\[(\d{{2}})-(\d{{2}})\]_{n}, {n}, {n}_{n}, {n}, {n}, {n}_")).unwrap()
});

pub fn is_image_name(name: &str) -> bool {
    IMG_RE.is_match(name)
}

/// Screenshot taken in the menu: no position in its name (in-raid ones have x, y, z and orientation)
pub fn is_menu_shot(name: &str) -> bool {
    IMG_RE.is_match(name) && !SHOT_POS_RE.is_match(name)
}

// ---------- JS conversions ----------
fn js_number(v: Option<&Value>) -> f64 {
    match v {
        None | Some(Value::Null) => 0.0,
        Some(Value::Bool(b)) => f64::from(u8::from(*b)),
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) => {
            let t = s.trim();
            if t.is_empty() {
                0.0
            } else {
                t.parse::<f64>().unwrap_or(f64::NAN)
            }
        }
        _ => f64::NAN,
    }
}
/// `Number(x) || d`
fn num_or(v: Option<&Value>, d: f64) -> f64 {
    let n = js_number(v);
    if n.is_nan() || n == 0.0 {
        d
    } else {
        n
    }
}
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}
/// Write whole numbers to JSON as integers (like JS)
fn num(x: f64) -> Value {
    if x.is_finite() && x.fract() == 0.0 && x.abs() < 9.0e15 {
        json!(x as i64)
    } else {
        json!(x)
    }
}
fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|x| x != 0.0 && !x.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        _ => true,
    }
}
fn js_string(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => {
            let f = n.as_f64().unwrap_or(0.0);
            if f.fract() == 0.0 && f.abs() < 1e21 {
                format!("{}", f as i64)
            } else {
                n.to_string()
            }
        }
        Value::Bool(b) => b.to_string(),
        Value::Null => "null".into(),
        Value::Array(a) => a.iter().map(js_string).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}
fn first_chars(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}
fn is_id(v: Option<&Value>) -> bool {
    v.and_then(Value::as_str).is_some_and(|s| ID_RE.is_match(s))
}

/// kits.js `cleanKits`: invalid ids are dropped, counts are 1..99, the active kit must be valid.
pub fn clean_kits(d: &Value) -> Value {
    let empty = vec![];
    let kits_in = d.get("kits").and_then(Value::as_array).unwrap_or(&empty);
    let now = tc_core::now_ms();
    let kits: Vec<Value> = kits_in
        .iter()
        .take(30)
        .enumerate()
        .map(|(i, k)| {
            let id = if truthy(k.get("id")) { js_string(&k["id"]) } else { format!("k{now}{i}") };
            let name = if truthy(k.get("name")) { first_chars(&js_string(&k["name"]), 60) } else { String::new() };
            let name = if name.is_empty() { format!("Kit {}", i + 1) } else { name };
            let items: Vec<Value> = k
                .get("items")
                .and_then(Value::as_array)
                .unwrap_or(&empty)
                .iter()
                .filter(|x| is_id(x.get("id")))
                .take(80)
                .map(|x| json!({ "id": x["id"], "count": num(js_round(num_or(x.get("count"), 1.0)).clamp(1.0, 99.0)) }))
                .collect();
            json!({ "id": first_chars(&id, 40), "name": name, "items": items })
        })
        .collect();
    let active = match d.get("active") {
        Some(a) if kits.iter().any(|k| &k["id"] == a) => a.clone(),
        _ => kits.first().map(|k| k["id"].clone()).unwrap_or(Value::Null),
    };
    let last_check = match d.get("lastCheck") {
        Some(lc) if lc.is_object() => {
            let files: Vec<Value> =
                lc.get("files").and_then(Value::as_array).unwrap_or(&empty).iter().take(12).map(|f| json!(js_string(f))).collect();
            let mut found = Map::new();
            if let Some(o) = lc.get("found").and_then(Value::as_object) {
                for (k, v) in o {
                    if ID_RE.is_match(k) {
                        found.insert(k.clone(), num(js_round(num_or(Some(v), 0.0)).max(0.0)));
                    }
                }
            }
            let missing: Vec<Value> = lc
                .get("missing")
                .and_then(Value::as_array)
                .unwrap_or(&empty)
                .iter()
                .filter(|m| is_id(m.get("id")))
                .map(|m| json!({ "id": m["id"], "need": num(num_or(m.get("need"), 1.0)), "have": num(num_or(m.get("have"), 0.0)) }))
                .collect();
            // quest kit: keys and items the active quests on the selected map need
            let quest: Vec<Value> = lc
                .get("quest")
                .and_then(Value::as_array)
                .unwrap_or(&empty)
                .iter()
                .filter(|q| is_id(q.get("id")))
                .take(40)
                .map(|q| {
                    let kind = if q.get("kind").and_then(Value::as_str) == Some("key") { "key" } else { "item" };
                    let task = q.get("task").and_then(Value::as_str).filter(|t| ID_RE.is_match(t)).unwrap_or("");
                    json!({ "id": q["id"], "need": num(num_or(q.get("need"), 1.0)), "kind": kind, "task": task })
                })
                .collect();
            let quest_map: String = lc
                .get("questMap")
                .and_then(Value::as_str)
                .unwrap_or("")
                .chars()
                .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
                .take(40)
                .collect();
            // shopping list: missing items the user ticked as bought since this check
            let bought: Vec<Value> =
                lc.get("bought").and_then(Value::as_array).unwrap_or(&empty).iter().filter(|b| is_id(Some(b))).take(80).cloned().collect();
            json!({
                "at": num(num_or(lc.get("at"), 0.0)),
                "kitId": if truthy(lc.get("kitId")) { js_string(&lc["kitId"]) } else { String::new() },
                "files": files,
                "found": found,
                "missing": missing,
                "quest": quest,
                "questMap": quest_map,
                "bought": bought,
            })
        }
        _ => Value::Null,
    };
    json!({ "version": 1, "active": active, "kits": kits, "lastCheck": last_check, "remind": d.get("remind") != Some(&Value::Bool(false)) })
}

/// `kits:shots` result: `{file, name, at}`
#[derive(Debug, Clone, Serialize)]
pub struct Shot {
    pub file: String,
    pub name: String,
    pub at: f64,
}

fn mtime_f(p: &Path) -> Option<f64> {
    let m = std::fs::metadata(p).ok()?.modified().ok()?;
    Some(m.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs_f64() * 1000.0)
}

/// kits.js `layout` result (used by kitscan.js in the UI)
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Layout {
    pub file: String,
    #[serde(rename = "W")]
    pub w: u32,
    #[serde(rename = "H")]
    pub h: u32,
    #[serde(rename = "S")]
    pub s: f64,
    pub stash_x: Option<f64>,
    pub quick_y: Option<f64>,
    pub headers: Vec<TextBox>,
    pub slot_hits: Vec<SlotHit>,
    pub special_rect: Option<BBox>,
    pub slot_texts: Vec<SlotTexts>,
    /// number of full-page OCR lines
    pub lines: usize,
}

/// `{text, conf, x0, y0, x1, y1}` (in image pixels)
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct TextBox {
    pub text: String,
    pub conf: Option<f64>,
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
}
impl TextBox {
    fn bbox(&self) -> BBox {
        BBox { x0: self.x0, y0: self.y0, x1: self.x1, y1: self.y1 }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct SlotHit {
    pub id: String,
    pub ids: Vec<String>,
    pub score: f64,
    pub text: String,
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
    /// "slot" | "special" | "page"
    pub how: &'static str,
}

#[derive(Debug, Clone, Serialize)]
pub struct SlotTexts {
    pub header: String,
    pub texts: Vec<String>,
}

fn crop(img: &RgbaImage, x: u32, y: u32, w: u32, h: u32) -> RgbaImage {
    image::imageops::crop_imm(img, x, y, w, h).to_image()
}

/// Read a single-line strip (psm 7): texts and their boxes (in image pixels)
fn read_strip(img: &RgbaImage, b: BBox, scale: f64, threshold: Option<u8>, psm: Psm) -> Vec<TextBox> {
    let (x, y) = (b.x0.max(0.0) as u32, b.y0.max(0.0) as u32);
    let w = ((b.x1 - b.x0) as u32).min(img.width().saturating_sub(x));
    let h = ((b.y1 - b.y0) as u32).min(img.height().saturating_sub(y));
    if w < 4 || h < 4 {
        return vec![];
    }
    let g = ocr::prepare(&crop(img, x, y, w, h), PrepareOpts { scale, threshold });
    match ocr::recognize_gray(&g, RecognizeOpts { psm, words: false }) {
        Ok(r) => r
            .lines
            .into_iter()
            .map(|l| {
                let bb = l.bbox.scaled(1.0 / scale);
                TextBox {
                    text: l.text,
                    conf: l.conf,
                    x0: bb.x0 + x as f64,
                    y0: bb.y0 + y as f64,
                    x1: bb.x1 + x as f64,
                    y1: bb.y1 + y as f64,
                }
            })
            .collect(),
        Err(_) => vec![],
    }
}

/// Texts: layout markers (stash, quick use), slot headers and the short names of items in slots.
/// `cands`: items that can go into a slot (weapon, wearable, container, untyped); `all`: all items.
pub fn layout_image(img: &RgbaImage, file_name: &str, cands: &[Candidate], all: &[Candidate]) -> Result<Layout> {
    let (wi, hi) = img.dimensions();
    if wi == 0 || hi == 0 {
        return Err(anyhow!(T!("Resim açılamadı")));
    }
    let (wf, hf) = (wi as f64, hi as f64);
    let s = 63.0 * hf / 1080.0;
    // The stash grid on the right is not part of the kit: first look for the "SEARCH / SORT TABLE" text in the top strip
    let scale = (2160.0 / hf).clamp(1.5, 2.5);
    let g = ocr::prepare(img, PrepareOpts { scale, threshold: None });
    let res = ocr::recognize_gray(&g, RecognizeOpts { psm: Psm::Sparse, words: true })?;
    drop(g);
    let k = 1.0 / scale;
    let tb = |t: &ocr::OcrText| {
        let b = t.bbox.scaled(k);
        TextBox { text: t.text.clone(), conf: t.conf, x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 }
    };
    let words: Vec<TextBox> = res.words.iter().map(tb).collect();
    let lines: Vec<TextBox> = res.lines.iter().map(tb).collect();

    let mut stash_x: Option<f64> = None;
    for w in &words {
        let t = w.text.to_ascii_lowercase();
        if w.y1 < hf * 0.12 && w.x0 > wf * 0.45 && matches!(t.as_str(), "search" | "sort" | "sorting") {
            stash_x = Some(stash_x.unwrap_or(1e9).min(w.x0));
        }
    }
    let stash_x = stash_x.map(|x| x - 1.2 * s);
    let mut quick_y: Option<f64> = None;
    for w in &words {
        if w.y0 > hf * 0.7 && w.text.eq_ignore_ascii_case("quick") {
            quick_y = Some(quick_y.unwrap_or(1e9).min(w.y0));
        }
    }
    let quick_y = quick_y.map(|y| y - 0.15 * s);
    let in_gear = |b: &TextBox| stash_x.is_none_or(|x| b.x1 < x) && quick_y.is_none_or(|y| b.y0 < y);

    // Slot headers (uppercase lines). In JS `{text: t, ...l}`: text stays as the line's raw text.
    static TRAIL_NUM: Lazy<Regex> = Lazy::new(|| Regex::new(r"\s+\d+$").unwrap());
    let mut headers: Vec<TextBox> = Vec::new();
    for l in &lines {
        let n = norm(&l.text);
        let t = TRAIL_NUM.replace(&n, "");
        if SLOT_HEADERS.iter().any(|h| t == *h || t.starts_with(&format!("{h} "))) {
            headers.push(l.clone());
        }
    }

    let mut slot_hits: Vec<SlotHit> = Vec::new();
    let mut slot_texts: Vec<SlotTexts> = Vec::new();
    // All items sharing the same short name (e.g. 5 different "Gamma") go into ids; whichever the kit wants counts
    let add_hit = |slot_hits: &mut Vec<SlotHit>, text: &str, b: BBox, how: &'static str, list: &[Candidate]| {
        // 2-letter texts also come out of noise in an empty slot: accept them only in special slots
        if how != "special" && norm(text).replace(' ', "").len() < 3 {
            return;
        }
        let Some(m) = match_short(text, list) else { return };
        if slot_hits
            .iter()
            .any(|h| h.ids.iter().any(|id| m.ids.contains(id)) && (h.y0 - b.y0).abs() < s * 0.5 && (h.x0 - b.x0).abs() < s * 3.0)
        {
            return;
        }
        slot_hits.push(SlotHit {
            id: m.ids[0].clone(),
            score: (m.score * 1000.0).round() / 1000.0,
            ids: m.ids,
            text: text.to_string(),
            x0: b.x0,
            y0: b.y0,
            x1: b.x1,
            y1: b.y1,
            how,
        });
    };

    // a) also read the thin strip under each slot header separately (the short name is written at the slot's top right)
    let strip_scale = (3.0 * (1080.0 / hf)).max(2.0);
    for h in &headers {
        let right = headers
            .iter()
            .filter(|o| !std::ptr::eq(*o, h) && (o.y0 - h.y0).abs() < s * 0.3 && o.x0 > h.x0)
            .min_by(|a, b| a.x0.partial_cmp(&b.x0).unwrap_or(std::cmp::Ordering::Equal));
        let x = (h.x0 - s * 0.1).round().max(0.0);
        let w = (wf - x).min(match right {
            Some(r) => (r.x0 - x - s * 0.15).round(),
            None => (s * 2.15).round(),
        });
        let y = (h.y1 + s * 0.02).round();
        let hh = (hf - y).min((s * 0.36).round());
        if w < 20.0 || hh < 8.0 {
            continue;
        }
        let bb = BBox { x0: x, y0: y, x1: x + w, y1: y + hh };
        let mut texts = Vec::new();
        // text is white; the background may contain an item image: try both plain and thresholded
        for threshold in [None, Some(110u8)] {
            for l in read_strip(img, bb, strip_scale, threshold, Psm::SingleLine) {
                texts.push(l.text.clone());
                // the slot strip is narrow and definitive: compare against all items; first two-word, then single-word fragments
                let parts: Vec<&str> = l.text.split_whitespace().filter(|x| x.trim().chars().count() >= 2).collect();
                add_hit(&mut slot_hits, &l.text, bb, "slot", all);
                for p in parts.windows(2) {
                    add_hit(&mut slot_hits, &format!("{} {}", p[0], p[1]), bb, "slot", all);
                }
                for p in &parts {
                    if p.chars().count() >= 3 {
                        add_hit(&mut slot_hits, p, bb, "slot", all);
                    }
                }
            }
        }
        slot_texts.push(SlotTexts { header: h.text.clone(), texts });
    }

    // c) special slots (CMS, compass, marker…): the icon is shown shrunk, recognized only from text
    static SPECIAL_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^special slots?").unwrap());
    let special = lines.iter().find(|l| SPECIAL_RE.is_match(&norm(&l.text)));
    let mut special_rect = None;
    if let Some(sp) = special {
        let r = BBox { x0: sp.x0 - s * 0.1, y0: sp.y1, x1: sp.x0 + s * 3.6, y1: sp.y1 + s * 2.7 };
        special_rect = Some(r);
        let inside = |l: &TextBox| !(l.x0 < r.x0 || l.x1 > r.x1 || l.y0 < r.y0 || l.y1 > r.y1);
        let mut special_lines: Vec<TextBox> = lines.iter().filter(|l| inside(l)).cloned().collect();
        // Windows OCR can miss the text above the icon on the full page ("Green" → "Gceen"):
        // read the region separately, plain and thresholded
        for threshold in [None, Some(110u8)] {
            special_lines.extend(read_strip(img, r, 2.0, threshold, Psm::Sparse).into_iter().filter(|l| inside(l)));
        }
        for l in &special_lines {
            for part in l.text.split_whitespace() {
                if norm(part).len() >= 2 {
                    add_hit(&mut slot_hits, part, l.bbox(), "special", all);
                }
            }
        }
    }

    // b) other short names on the whole screen. Except the top tab bar (OVERALL, GEAR, … MAP):
    // Windows OCR reads the "MAP" tab as a separate line, and there is an item named "Map".
    for l in &lines {
        if !in_gear(l) || l.y1 < s * 0.75 || headers.iter().any(|h| h.y0 == l.y0 && h.x0 == l.x0) {
            continue;
        }
        add_hit(&mut slot_hits, &l.text, l.bbox(), "page", cands);
    }
    Ok(Layout {
        file: file_name.to_string(),
        w: wi,
        h: hi,
        s,
        stash_x,
        quick_y,
        headers,
        slot_hits,
        special_rect,
        slot_texts,
        lines: lines.len(),
    })
}

/// Kit data and allowed files (kits.js `createKits`). IPC channels are wired in the app crate:
/// `kits:get` → [`Kits::get`], `kits:save` → [`Kits::save`], `kits:shots` → [`Kits::shots`],
/// `kits:shotBytes` → [`Kits::shot_bytes`], `kits:layout` → [`Kits::layout`].
pub struct Kits {
    file: PathBuf,
    data: Mutex<Value>,
    /// files chosen via "Select file…" (may be outside the folder)
    allowed: Mutex<HashSet<PathBuf>>,
}

fn resolve(p: &Path) -> PathBuf {
    let abs = if p.is_absolute() { p.to_path_buf() } else { std::env::current_dir().unwrap_or_default().join(p) };
    // like path.resolve: resolve . and .. components (without touching the file system)
    let mut out = PathBuf::new();
    for c in abs.components() {
        match c {
            std::path::Component::ParentDir => {
                out.pop();
            }
            std::path::Component::CurDir => {}
            c => out.push(c.as_os_str()),
        }
    }
    out
}
fn same_path(a: &Path, b: &Path) -> bool {
    a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
}

impl Kits {
    /// Reads kits.json (empty if missing) and cleans it
    pub fn new(file: PathBuf) -> Self {
        let raw = tc_core::read_json(&file).unwrap_or_else(|| json!({}));
        Kits { file, data: Mutex::new(clean_kits(&raw)), allowed: Mutex::new(HashSet::new()) }
    }
    /// `kits:get`
    pub fn get(&self) -> Value {
        self.data.lock().clone()
    }
    /// `kits:save`: `{...data, ...d}` is cleaned and saved
    pub fn save(&self, d: &Value) -> Value {
        let mut data = self.data.lock();
        let mut merged = data.as_object().cloned().unwrap_or_default();
        if let Some(o) = d.as_object() {
            for (k, v) in o {
                merged.insert(k.clone(), v.clone());
            }
        }
        *data = clean_kits(&Value::Object(merged));
        let _ = tc_core::write_json(&self.file, &*data);
        data.clone()
    }

    /// `kits:shots`. `picked`: paths from the app's file-picker dialog (cancel → `Some(vec![])`);
    /// if `None`, the latest menu images in the screenshots folder (newer than `since` ms, newest 6).
    pub fn shots(&self, shots_dir: Option<&Path>, since: f64, picked: Option<Vec<PathBuf>>) -> Vec<Shot> {
        if let Some(list) = picked {
            let mut out = Vec::new();
            let mut allowed = self.allowed.lock();
            for f in list.into_iter().take(6) {
                allowed.insert(resolve(&f));
                let at = mtime_f(&f).unwrap_or(0.0);
                let name = f.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
                out.push(Shot { file: f.to_string_lossy().to_string(), name, at });
            }
            return out;
        }
        let Some(dir) = shots_dir else { return vec![] };
        let Ok(rd) = std::fs::read_dir(dir) else { return vec![] };
        let mut out = Vec::new();
        for e in rd.flatten() {
            let n = e.file_name().to_string_lossy().to_string();
            if !is_menu_shot(&n) {
                continue;
            }
            let f = dir.join(&n);
            if let Some(at) = mtime_f(&f) {
                if at >= since {
                    out.push(Shot { file: f.to_string_lossy().to_string(), name: n, at });
                }
            }
        }
        out.sort_by(|a, b| b.at.partial_cmp(&a.at).unwrap_or(std::cmp::Ordering::Equal));
        out.truncate(6);
        out
    }

    /// Path allowed to be read: selected files or images in the screenshots folder
    pub fn ok_path(&self, f: &str, shots_dir: Option<&Path>) -> Option<PathBuf> {
        let p = resolve(Path::new(f));
        if self.allowed.lock().iter().any(|a| same_path(a, &p)) {
            return Some(p);
        }
        let dir = resolve(shots_dir?);
        let parent = p.parent()?;
        if same_path(parent, &dir) && IMG_RE.is_match(&p.to_string_lossy()) {
            Some(p)
        } else {
            None
        }
    }

    /// `kits:shotBytes`: the file's raw bytes (read-only). Sent to the UI as base64 (bridge.js decodes it).
    pub fn shot_bytes(&self, f: &str, shots_dir: Option<&Path>) -> Result<Vec<u8>> {
        let p = self.ok_path(f, shots_dir).ok_or_else(|| anyhow!(T!("Bu dosya okunamaz")))?;
        Ok(std::fs::read(p)?)
    }

    /// `kits:layout`. Slow (OCR): the app must call it inside `spawn_blocking`.
    pub fn layout(&self, f: &str, shots_dir: Option<&Path>, cands: &[Candidate], all: &[Candidate]) -> Result<Layout> {
        let p = self.ok_path(f, shots_dir).ok_or_else(|| anyhow!(T!("Bu dosya okunamaz")))?;
        let img = image::open(&p).map_err(|_| anyhow!(T!("Resim açılamadı")))?.to_rgba8();
        let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        layout_image(&img, &name, cands, all)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // test/kits.test.js (cleanKits)
    #[test]
    fn clean_kits_rules() {
        let a = "a".repeat(24);
        let c = "c".repeat(24);
        let d = clean_kits(&json!({
            "active": "nope",
            "kits": [{ "id": "k1", "name": "", "items": [{ "id": a, "count": 0 }, { "id": "bad", "count": 3 }, { "id": c, "count": 500 }] }],
            "lastCheck": { "at": 5, "kitId": "k1", "files": ["x.png"], "found": { a.clone(): 2, "bad": 1 }, "missing": [{ "id": c, "need": 2, "have": 0 }], "bought": [c.clone(), "bad"] },
        }));
        assert_eq!(d["active"], "k1");
        assert_eq!(d["kits"][0]["name"], "Kit 1");
        assert_eq!(d["kits"][0]["items"], json!([{ "id": a, "count": 1 }, { "id": c, "count": 99 }]));
        assert_eq!(d["lastCheck"]["found"].as_object().unwrap().keys().cloned().collect::<Vec<_>>(), vec![a.clone()]);
        assert_eq!(d["remind"], true);
        assert_eq!(d["lastCheck"]["at"], 5);
        assert_eq!(d["lastCheck"]["missing"], json!([{ "id": c, "need": 2, "have": 0 }]));
        assert_eq!(d["lastCheck"]["bought"], json!([c]));
        // empty input
        let e = clean_kits(&json!({}));
        assert_eq!(e, json!({ "version": 1, "active": null, "kits": [], "lastCheck": null, "remind": true }));
        assert_eq!(clean_kits(&json!({ "remind": false }))["remind"], false);
    }

    #[test]
    fn menu_shots() {
        assert!(is_menu_shot("2026-08-09[14-44] (0).png"));
        assert!(is_menu_shot("2026-12-04[10-00]_1.00 (0).png"));
        assert!(!is_menu_shot("2026-09-17[23-24]_209.82, 4.66, 309.25_-0.00047, -0.99960, 0.02335, -0.01596_13.81 (0).png"));
        assert!(!is_menu_shot("notes.txt"));
    }

    #[test]
    fn ok_path_restriction() {
        let dir = std::env::temp_dir().join("tc-vision-okpath");
        let k = Kits::new(dir.join("kits.json"));
        let shots = dir.join("shots");
        assert!(k.ok_path(&shots.join("a.png").to_string_lossy(), Some(&shots)).is_some());
        assert!(k.ok_path(&shots.join("a.txt").to_string_lossy(), Some(&shots)).is_none());
        assert!(k.ok_path(&dir.join("a.png").to_string_lossy(), Some(&shots)).is_none());
        assert!(k.ok_path(&shots.join("..").join("a.png").to_string_lossy(), Some(&shots)).is_none());
        // a selected file may be outside the folder too
        let other = dir.join("other.png");
        k.shots(Some(&shots), 0.0, Some(vec![other.clone()]));
        assert!(k.ok_path(&other.to_string_lossy(), Some(&shots)).is_some());
    }
}
