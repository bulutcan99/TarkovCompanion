//! Reading quest names from screenshots of the Tasks screen (main.js 'ocr:questShots').
//! Images are opened read-only and processed in memory only.
use crate::kits::is_image_name;
use crate::ocr::{self, PrepareOpts, Psm, RecognizeOpts};
use crate::text::{find_names, Candidate};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// The latest images in the screenshots folder (newer than `since` ms, newest 8) or the picked ones (at most 12).
pub fn quest_shot_files(shots_dir: Option<&Path>, since: f64, picked: Option<Vec<PathBuf>>) -> Vec<PathBuf> {
    if let Some(p) = picked {
        return p.into_iter().take(12).collect();
    }
    let Some(dir) = shots_dir else { return vec![] };
    let Ok(rd) = std::fs::read_dir(dir) else { return vec![] };
    let mut out: Vec<(PathBuf, f64)> = Vec::new();
    for e in rd.flatten() {
        let n = e.file_name().to_string_lossy().to_string();
        if !is_image_name(&n) {
            continue;
        }
        let f = dir.join(&n);
        let t = std::fs::metadata(&f)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs_f64() * 1000.0);
        if let Some(t) = t {
            if t >= since {
                out.push((f, t));
            }
        }
    }
    out.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    out.into_iter().take(8).map(|x| x.0).collect()
}

#[derive(Debug, Clone, Serialize)]
pub struct QuestFound {
    pub key: String,
    pub score: f64,
    pub text: String,
    pub file: String,
}

/// 'ocr:questShots' result: `{files, found:[{key, score, text, file}]}`
#[derive(Debug, Clone, Serialize)]
pub struct QuestShots {
    pub files: usize,
    pub found: Vec<QuestFound>,
}

/// Lines in the image (psm 11 + psm 6 equivalent: two sets of lines from a single OCR pass)
pub fn quest_lines(img: &image::RgbaImage) -> anyhow::Result<Vec<String>> {
    let h = img.height() as f64;
    let g = ocr::prepare(img, PrepareOpts { scale: (2160.0 / h).clamp(1.0, 2.5), threshold: None });
    // psm 6 (block): Windows lines without splitting (quest name + trader + location on the same line)
    let r = ocr::recognize_gray_multi(
        &g,
        &[RecognizeOpts { psm: Psm::Sparse, words: false }, RecognizeOpts { psm: Psm::Block, words: false }],
    )?;
    Ok(r.into_iter().flat_map(|x| x.lines).map(|l| l.text).collect())
}

/// Blocking (OCR): the app calls it inside `spawn_blocking`. `progress(done, total)` is called before each file
/// and at the end (the app emits it as 'ocr-progress'). Files that cannot be opened are skipped.
pub fn quest_shots(files: &[PathBuf], cands: &[Candidate], progress: impl Fn(usize, usize)) -> QuestShots {
    if files.is_empty() {
        return QuestShots { files: 0, found: vec![] };
    }
    let mut found: Vec<QuestFound> = Vec::new();
    let mut pos: HashMap<String, usize> = HashMap::new();
    for (i, f) in files.iter().enumerate() {
        progress(i, files.len());
        let Ok(img) = image::open(f) else { continue };
        let img = img.to_rgba8();
        let Ok(lines) = quest_lines(&img) else { continue };
        drop(img);
        let file = f.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        for m in find_names(&lines, cands, 0.86) {
            match pos.get(&m.key) {
                Some(&ix) => {
                    if m.score > found[ix].score {
                        found[ix] = QuestFound { key: m.key, score: m.score, text: m.text, file: file.clone() };
                    }
                }
                None => {
                    if m.score > 0.0 {
                        pos.insert(m.key.clone(), found.len());
                        found.push(QuestFound { key: m.key, score: m.score, text: m.text, file: file.clone() });
                    }
                }
            }
        }
    }
    progress(files.len(), files.len());
    QuestShots { files: files.len(), found }
}
