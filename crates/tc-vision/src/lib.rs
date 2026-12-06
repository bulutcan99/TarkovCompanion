//! OCR, kit layout reading, short-name matching, name scanning, screen capture
//! (counterparts of ocr.js, ocr-worker.js, kits.js, scan.js and main.js 'ocr:questShots').
//!
//! RULE: never touch the game process, its memory, its network traffic or BattlEye; never send input to the game.
//! The game's screenshots are opened read-only. Screen captures are processed in memory only,
//! never written to disk or sent anywhere. OCR engine: Windows' built-in `Windows.Media.Ocr`
//! (free, local; language: en-US, else another en-*, tr, a Latin-script language, last the user profile).
//! OCR/capture functions are blocking: in async code call them inside `tokio::task::spawn_blocking`.
//!
//! # Genel API
//! ```text
//! // text — fuzzy matching (does not run OCR)
//! struct Candidate { key: String, names: Vec<String> }            // {key, names}
//! fn norm(s: &str) -> String
//! fn lev(a: &str, b: &str) -> usize
//! fn sim(a: &str, b: &str) -> f64
//! fn best_match(text: &str, cands: &[Candidate]) -> Option<BestMatch>            // {key, score, second}
//! fn find_names<S: AsRef<str>>(lines: &[S], cands: &[Candidate], min: f64) -> Vec<NameHit>  // min = 0.86; {key, score, text}
//! fn match_short(text: &str, list: &[Candidate]) -> Option<ShortMatch>           // {ids, score}
//!
//! // ocr — Windows OCR
//! enum Psm { SingleLine /*7*/, Block /*6*/, Sparse /*11*/ };  Psm::from_code("7") -> Psm
//! struct RecognizeOpts { psm: Psm, words: bool }
//! struct PrepareOpts { scale: f64, threshold: Option<u8> }                      // default scale 2
//! struct OcrResult { text: String, lines: Vec<OcrText>, words: Vec<OcrText> }  // OcrText {text, conf: None, bbox{x0,y0,x1,y1}}
//! fn prepare(img: &RgbaImage, o: PrepareOpts) -> GrayImage                     // gray, inverted, enlarged, optional threshold
//! fn prepare_png(img: &RgbaImage, o: PrepareOpts) -> Result<Vec<u8>>
//! fn recognize(bytes: &[u8], o: RecognizeOpts) -> Result<OcrResult>            // PNG/JPEG/BMP
//! fn recognize_gray(img: &GrayImage, o: RecognizeOpts) -> Result<OcrResult>
//! fn recognize_gray_multi(img: &GrayImage, opts: &[RecognizeOpts]) -> Result<Vec<OcrResult>>
//! fn ocr_language() -> Result<String>;  fn available_languages() -> Vec<String>
//!
//! // kits — kits.js
//! const SLOT_HEADERS: [&str; 15]
//! fn clean_kits(d: &Value) -> Value
//! fn is_menu_shot(name: &str) -> bool;  fn is_image_name(name: &str) -> bool
//! fn layout_image(img: &RgbaImage, file_name: &str, cands: &[Candidate], all: &[Candidate]) -> Result<Layout>
//! struct Layout { file, W, H, S, stashX, quickY, headers, slotHits, specialRect, slotTexts, lines }  (JSON = same as JS)
//! struct Kits;  Kits::new(file: PathBuf) -> Kits
//!   .get() -> Value                                                    // kits:get
//!   .save(d: &Value) -> Value                                          // kits:save
//!   .shots(shots_dir: Option<&Path>, since: f64, picked: Option<Vec<PathBuf>>) -> Vec<Shot>   // kits:shots ({file,name,at})
//!   .ok_path(f: &str, shots_dir: Option<&Path>) -> Option<PathBuf>
//!   .shot_bytes(f: &str, shots_dir: Option<&Path>) -> Result<Vec<u8>>  // kits:shotBytes (the app sends base64)
//!   .layout(f: &str, shots_dir: Option<&Path>, cands: &[Candidate], all: &[Candidate]) -> Result<Layout>  // kits:layout
//!
//! // scan — scan.js
//! fn capture_screen_at_cursor() -> Result<Captured>                    // {img: RgbaImage, cx, cy}; in memory only
//! fn is_blank(img: &RgbaImage) -> bool
//! fn crop_around(img: &RgbaImage, cx: f64, cy: f64) -> CropPayload     // {w,h,data(BGRA),px,py,S,screenH}
//! fn name_scan(img: &RgbaImage, cx: f64, cy: f64, cands: &[Candidate]) -> Result<Option<NameScan>>  // {key,score,second,text}
//! fn name_scan_file(file: &Path, points: &[(f64, f64)], cands: &[Candidate]) -> Result<Vec<Value>>
//! async fn icon_bytes(cache_dir: &Path, id: &str) -> Result<Vec<u8>>
//! async fn icons(cache_dir: &Path, ids: &Value) -> Vec<IconBuf>        // scan:icons → [{id, buf: base64|null}]
//! fn index_load(cache_dir: &Path) -> Value                             // scan:indexLoad (null if missing)
//! fn index_save(cache_dir: &Path, data: &Value) -> Result<bool>        // scan:indexSave
//! struct Scanner;  Scanner::new(emit: Emit)
//!   .handle_result(r: &Value)                                          // scan:result
//!   async .recognize(p: &CropPayload, extra: Value, timeout: Duration) -> Value   // 'scan-image' event + response
//!   async .scan_now(name_cands: impl FnOnce() -> impl Future<Output = Vec<Candidate>>) -> Option<Value>
//!   async .scan_file(file: &Path, points: &[(f64, f64)]) -> Result<Vec<Value>>
//!
//! // quest — main.js 'ocr:questShots'
//! fn quest_shot_files(shots_dir: Option<&Path>, since: f64, picked: Option<Vec<PathBuf>>) -> Vec<PathBuf>
//! fn quest_lines(img: &RgbaImage) -> Result<Vec<(String, BBox)>>  // text and box in image pixels
//! fn row_status(img: &RgbaImage, b: &BBox) -> Option<&str>          // "completed" | "started" | "available" | "locked"
//! fn quest_shots(files: &[PathBuf], cands: &[Candidate], progress: impl Fn(usize, usize)) -> QuestShots  // {files, found:[{key,score,text,file}]}
//! ```
pub mod kits;
pub mod ocr;
pub mod quest;
pub mod scan;
pub mod text;

pub use kits::{clean_kits, is_image_name, is_menu_shot, layout_image, Kits, Layout, Shot, SLOT_HEADERS};
pub use ocr::{prepare, recognize, recognize_gray, OcrResult, OcrText, PrepareOpts, Psm, RecognizeOpts};
pub use quest::{quest_shot_files, quest_shots, QuestShots};
pub use scan::{capture_screen_at_cursor, crop_around, icon_bytes, icons, index_load, index_save, name_scan, CropPayload, Scanner};
pub use text::{best_match, find_names, match_short, norm, sim, Candidate};

#[cfg(all(test, windows))]
mod image_tests;
