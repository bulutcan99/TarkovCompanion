//! Reading quest names from screenshots of the Tasks screen (main.js 'ocr:questShots').
//! Images are opened read-only and processed in memory only.
use crate::kits::is_image_name;
use crate::ocr::{self, BBox, PrepareOpts, Psm, RecognizeOpts};
use crate::text::{find_names, Candidate};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// The latest images in the screenshots folder (newer than `since` ms, newest 8) or the picked ones (at most 80: one pass over every trader).
pub fn quest_shot_files(shots_dir: Option<&Path>, since: f64, picked: Option<Vec<PathBuf>>) -> Vec<PathBuf> {
    if let Some(p) = picked {
        return p.into_iter().take(80).collect();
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
    /// Read from the row on the Traders → Tasks screen: "completed" (blue-grey row), "started" (brown row), "available"
    /// (green tick, not taken yet), "locked" (red row) or null when the row doesn't say (another screen, the selected
    /// row, a chain header).
    pub status: Option<&'static str>,
}

/// 'ocr:questShots' result: `{files, found:[{key, score, text, file, status}]}`
#[derive(Debug, Clone, Serialize)]
pub struct QuestShots {
    pub files: usize,
    pub found: Vec<QuestFound>,
    /// screenshots taken in another game mode (their quests are left out)
    pub other_mode: usize,
}

/// The game mode a screenshot was taken in, from the version label in its bottom-left corner
/// ("1.3.5.1.48982 | PvP S" in the season, "… | PvE" in PvE, the bare version in regular PvP).
/// `None` when the label isn't there (cropped, another screen).
pub fn shot_mode(lines: &[(String, BBox)], height: f64) -> Option<&'static str> {
    static BUILD: once_cell::sync::Lazy<regex::Regex> = once_cell::sync::Lazy::new(|| regex::Regex::new(r"\d{5}").unwrap());
    let label = lines.iter().find(|(t, b)| b.y0 > height * 0.9 && BUILD.is_match(t))?;
    let t = label.0.to_lowercase().replace(' ', "");
    Some(if t.contains("pvps") || t.contains("pvp5") || t.contains("season") {
        "pvp-season"
    } else if t.contains("pve") {
        "pve"
    } else {
        "regular"
    })
}

/// Lines in the image with their box in the image's own pixels (psm 11 + psm 6 equivalent: two sets of lines from a
/// single OCR pass)
pub fn quest_lines(img: &image::RgbaImage) -> anyhow::Result<Vec<(String, BBox)>> {
    let h = img.height() as f64;
    let scale = (2160.0 / h).clamp(1.0, 2.5);
    let g = ocr::prepare(img, PrepareOpts { scale, threshold: None });
    // psm 6 (block): Windows lines without splitting (quest name + trader + location on the same line)
    let r = ocr::recognize_gray_multi(
        &g,
        &[RecognizeOpts { psm: Psm::Sparse, words: false }, RecognizeOpts { psm: Psm::Block, words: false }],
    )?;
    let k = 1.0 / g.height() as f64 * h;
    Ok(r.into_iter().flat_map(|x| x.lines).map(|l| (l.text, l.bbox.scaled(k))).collect())
}

/// The quest's state from how its row on the Traders → Tasks screen looks. Measured on the game's own screen (1.3.5):
/// a done quest's row is blue-grey (~13,24,30), a taken one is brown (~32,23,10), a locked one is red (~38,13,12), one
/// that can be taken is dark grey with a bright green tick at its right end; the selected row is light grey.
/// Median background colour of the row: just right of the text, as wide as a few letters, and whether the row has
/// a bright green tick at its right end.
pub fn row_color(img: &image::RgbaImage, b: &BBox) -> Option<(i32, i32, i32, bool)> {
    let (w, h) = (img.width() as f64, img.height() as f64);
    let (y0, y1) = ((b.y0 + b.h() * 0.25).max(0.0), (b.y1 - b.h() * 0.25).min(h - 1.0));
    if y1 <= y0 {
        return None;
    }
    // background: just right of the text, as wide as a few letters
    let (bx0, bx1) = ((b.x1 + b.h()).min(w - 1.0), (b.x1 + b.h() * 6.0).min(w - 1.0));
    let mut px: Vec<[u8; 3]> = vec![];
    let mut y = y0;
    while y <= y1 {
        let mut x = bx0;
        while x < bx1 {
            let p = img.get_pixel(x as u32, y as u32);
            px.push([p[0], p[1], p[2]]);
            x += 2.0;
        }
        y += 2.0;
    }
    if px.len() < 6 {
        return None;
    }
    let med = |i: usize| {
        let mut v: Vec<u8> = px.iter().map(|p| p[i]).collect();
        v.sort_unstable();
        v[v.len() / 2] as i32
    };
    let (r, g, bl) = (med(0), med(1), med(2));
    // the green tick: to the right on the same row, within about a third of the screen
    let mut green = 0;
    let (gx1, gy0, gy1) = ((b.x0 + w * 0.32).min(w - 1.0), (b.y0 - b.h() * 0.3).max(0.0), (b.y1 + b.h() * 0.3).min(h - 1.0));
    let mut y = gy0;
    while y <= gy1 {
        let mut x = b.x1;
        while x < gx1 {
            let p = img.get_pixel(x as u32, y as u32);
            let (pr, pg, pb) = (p[0] as i32, p[1] as i32, p[2] as i32);
            if pg > 170 && pg - pb > 90 && pr > 110 && pr < pg {
                green += 1;
            }
            x += 1.0;
        }
        y += 1.0;
    }
    Some((r, g, bl, green >= 6))
}

/// The quest's state from how its row on the Traders → Tasks screen looks (see [`row_color`]).
pub fn row_status(img: &image::RgbaImage, b: &BBox) -> Option<&'static str> {
    let (r, g, bl, tick) = row_color(img, b)?;
    if r > 110 && g > 110 {
        return Some(if tick { "available" } else { "started" }); // the selected row
    }
    if r > 26 && r - g >= 15 && (g - bl).abs() <= 8 {
        return Some("locked");
    }
    if r - bl >= 14 && g - bl >= 7 && r > g {
        return Some("started");
    }
    // done: a dark blue-grey row (~13,24,30), no tick
    if !tick && bl - r >= 10 && g > r && bl < 70 {
        return Some("completed");
    }
    if tick && r < 60 {
        return Some("available");
    }
    None
}

/// Blocking (OCR): the app calls it inside `spawn_blocking`. `progress(done, total)` is called before each file
/// and at the end (the app emits it as 'ocr-progress'). Files that cannot be opened are skipped.
/// `mode`: the game mode being set up; screenshots plainly taken in another mode are skipped.
pub fn quest_shots(files: &[PathBuf], cands: &[Candidate], mode: Option<&str>, progress: impl Fn(usize, usize)) -> QuestShots {
    if files.is_empty() {
        return QuestShots { files: 0, found: vec![], other_mode: 0 };
    }
    let mut other_mode = 0;
    let mut found: Vec<QuestFound> = Vec::new();
    let mut pos: HashMap<String, usize> = HashMap::new();
    for (i, f) in files.iter().enumerate() {
        progress(i, files.len());
        let Ok(img) = image::open(f) else { continue };
        let img = img.to_rgba8();
        let Ok(lines) = quest_lines(&img) else { continue };
        let file = f.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        if let (Some(want), Some(got)) = (mode, shot_mode(&lines, img.height() as f64)) {
            if want != got {
                other_mode += 1;
                continue;
            }
        }
        // Traders → Tasks: only the list on the left counts (the description on the right names other quests too)
        let trader_screen = lines.iter().any(|(t, _)| {
            let t = t.to_lowercase();
            t.contains("show completed") || t.contains("show locked")
        });
        let panel = img.height() as f64 * 0.45;
        for (text, bbox) in &lines {
            if trader_screen && bbox.x0 > panel {
                continue;
            }
            for m in find_names(std::slice::from_ref(text), cands, 0.86) {
                if m.score <= 0.0 {
                    continue;
                }
                // the row colour only means something on the Traders → Tasks screen
                let status = if trader_screen { row_status(&img, bbox) } else { None };
                match pos.get(&m.key) {
                    Some(&ix) => {
                        let cur = &mut found[ix];
                        if cur.status.is_none() && status.is_some() {
                            cur.status = status;
                        }
                        if m.score > cur.score {
                            *cur =
                                QuestFound { key: m.key, score: m.score, text: m.text, file: file.clone(), status: status.or(cur.status) };
                        }
                    }
                    None => {
                        pos.insert(m.key.clone(), found.len());
                        found.push(QuestFound { key: m.key, score: m.score, text: m.text, file: file.clone(), status });
                    }
                }
            }
        }
    }
    progress(files.len(), files.len());
    QuestShots { files: files.len(), found, other_mode }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A row of the given colour with light "text" on its left, like the game's Traders → Tasks list.
    fn row(rgb: [u8; 3], tick: bool) -> (image::RgbaImage, BBox) {
        let mut img = image::RgbaImage::from_pixel(1000, 120, image::Rgba([rgb[0], rgb[1], rgb[2], 255]));
        for x in 40..200 {
            for y in 50..70 {
                img.put_pixel(x, y, image::Rgba([200, 200, 200, 255]));
            }
        }
        if tick {
            for x in 300..312 {
                for y in 54..66 {
                    img.put_pixel(x, y, image::Rgba([150, 220, 40, 255]));
                }
            }
        }
        (img, BBox { x0: 40.0, y0: 50.0, x1: 200.0, y1: 70.0 })
    }

    #[test]
    fn row_states() {
        let st = |rgb, tick| {
            let (img, b) = row(rgb, tick);
            row_status(&img, &b)
        };
        assert_eq!(st([13, 24, 30], false), Some("completed"));
        assert_eq!(st([32, 23, 10], false), Some("started"));
        assert_eq!(st([38, 13, 12], false), Some("locked"));
        assert_eq!(st([22, 22, 22], true), Some("available"));
        assert_eq!(st([22, 22, 22], false), None); // a chain header: doesn't say
        assert_eq!(st([190, 190, 160], true), Some("available")); // selected row
    }
}

#[cfg(test)]
mod mode_tests {
    use super::*;

    #[test]
    fn mode_from_label() {
        let b = |y: f64| BBox { x0: 10.0, y0: y, x1: 300.0, y1: y + 20.0 };
        let l = |t: &str| vec![("Debut".to_string(), b(500.0)), (t.to_string(), b(1366.0))];
        assert_eq!(shot_mode(&l("13 5148982 1 PvP S"), 1440.0), Some("pvp-season"));
        assert_eq!(shot_mode(&l("1.3.5.1.48982 | PvE"), 1440.0), Some("pve"));
        assert_eq!(shot_mode(&l("1.3.5.1.48982"), 1440.0), Some("regular"));
        assert_eq!(shot_mode(&l("MAIN MENU"), 1440.0), None);
    }
}
