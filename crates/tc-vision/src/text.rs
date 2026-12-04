//! Fuzzy name matching (ocr.js: norm, lev, sim, bestMatch, findNames; kits.js: matchShort).
//! Does not run OCR; only compares text.
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Candidate: `{key, names:[...]}` (item id / quest id and its names)
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Candidate {
    pub key: String,
    #[serde(default)]
    pub names: Vec<String>,
}
impl Candidate {
    pub fn new(key: impl Into<String>, names: &[&str]) -> Self {
        Candidate { key: key.into(), names: names.iter().map(|s| s.to_string()).collect() }
    }
}

/// Lowercased, quotes removed, every run of non-a-z0-9 characters becomes a single space, trimmed.
pub fn norm(s: &str) -> String {
    let low = s.to_lowercase();
    let mut out = String::with_capacity(low.len());
    let mut gap = false;
    for c in low.chars() {
        if matches!(c, '“' | '”' | '"' | '\'' | '`' | '’') {
            continue;
        }
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            if gap && !out.is_empty() {
                out.push(' ');
            }
            gap = false;
            out.push(c);
        } else {
            gap = true;
        }
    }
    out
}

/// Levenshtein distance (byte-based, for ASCII text that went through norm)
pub fn lev(a: &str, b: &str) -> usize {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    if a == b {
        return 0;
    }
    if a.is_empty() {
        return b.len();
    }
    if b.is_empty() {
        return a.len();
    }
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    let mut cur = vec![0usize; b.len() + 1];
    for i in 1..=a.len() {
        cur[0] = i;
        for j in 1..=b.len() {
            cur[j] = (prev[j] + 1).min(cur[j - 1] + 1).min(prev[j - 1] + usize::from(a[i - 1] != b[j - 1]));
        }
        std::mem::swap(&mut prev, &mut cur);
    }
    prev[b.len()]
}

fn sim_normed(x: &str, y: &str) -> f64 {
    if x.is_empty() || y.is_empty() {
        return 0.0;
    }
    1.0 - lev(x, y) as f64 / x.len().max(y.len()) as f64
}

/// 0..1 similarity (both texts are passed through norm)
pub fn sim(a: &str, b: &str) -> f64 {
    sim_normed(&norm(a), &norm(b))
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct BestMatch {
    pub key: String,
    pub score: f64,
    pub second: f64,
}

/// Search a single-line OCR text among the candidates → best `{key, score, second}`
pub fn best_match(text: &str, candidates: &[Candidate]) -> Option<BestMatch> {
    let t = norm(text);
    if t.len() < 3 {
        return None;
    }
    let mut best: Option<(String, f64)> = None;
    let mut second = 0.0f64;
    for c in candidates {
        let mut s = 0.0f64;
        for n in &c.names {
            let nn = norm(n);
            if nn.is_empty() {
                continue;
            }
            // skip if the lengths differ a lot (speed)
            if (nn.len() as f64 - t.len() as f64).abs() > 6f64.max(t.len() as f64 * 0.5) {
                continue;
            }
            s = s.max(sim_normed(&t, &nn));
        }
        match &best {
            Some((_, bs)) if s <= *bs => {
                if s > second {
                    second = s;
                }
            }
            _ => {
                if let Some((_, bs)) = &best {
                    second = *bs;
                }
                best = Some((c.key.clone(), s));
            }
        }
    }
    best.map(|(key, score)| BestMatch { key, score, second })
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct NameHit {
    pub key: String,
    pub score: f64,
    pub text: String,
}

/// Find names occurring inside the lines (a line may hold other columns too: trader, location, status…).
/// Best `{key, score, text}` per candidate, descending by score. `min` defaults to 0.86 as in JS.
pub fn find_names<S: AsRef<str>>(lines: &[S], candidates: &[Candidate], min: f64) -> Vec<NameHit> {
    struct Prep<'a> {
        key: &'a str,
        nn: String,
        words: usize,
    }
    let mut prepared = Vec::new();
    for c in candidates {
        for n in &c.names {
            let nn = norm(n);
            if nn.len() < 4 {
                continue;
            }
            let words = nn.split(' ').count();
            prepared.push(Prep { key: &c.key, nn, words });
        }
    }
    let mut best: Vec<NameHit> = Vec::new();
    let mut pos: HashMap<String, usize> = HashMap::new();
    struct Hit<'a> {
        key: &'a str,
        score: f64,
        i: usize,
        k: usize,
        len: usize,
    }
    for raw in lines {
        let raw = raw.as_ref();
        let normed = norm(raw);
        let words: Vec<&str> = normed.split(' ').filter(|w| !w.is_empty()).collect();
        if words.is_empty() {
            continue;
        }
        let mut hits: Vec<Hit> = Vec::new();
        for p in &prepared {
            // short single-word names (e.g. "Debut") are prone to false matches: require an exact match
            let need = if p.words == 1 && p.nn.len() < 8 { 1.0 } else { min };
            let mut h: Option<Hit> = None;
            for k in p.words.saturating_sub(1).max(1)..=p.words + 1 {
                if k > words.len() {
                    break;
                }
                for i in 0..=words.len() - k {
                    let w = words[i..i + k].join(" ");
                    if (w.len() as f64 - p.nn.len() as f64).abs() > 3f64.max(p.nn.len() as f64 * 0.25) {
                        continue;
                    }
                    let s = 1.0 - lev(&w, &p.nn) as f64 / w.len().max(p.nn.len()) as f64;
                    if s >= need && h.as_ref().is_none_or(|h| s > h.score) {
                        h = Some(Hit { key: p.key, score: s, i, k, len: p.nn.len() });
                    }
                }
            }
            if let Some(h) = h {
                hits.push(h);
            }
        }
        // If two names fit the same words (e.g. "Part 1" / "Part 10"), keep the best score, or the longer name on a tie
        hits.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal).then(b.len.cmp(&a.len)));
        let mut used = vec![false; words.len()];
        for h in hits {
            if used[h.i..h.i + h.k].iter().any(|u| *u) {
                continue;
            }
            for u in &mut used[h.i..h.i + h.k] {
                *u = true;
            }
            match pos.get(h.key) {
                Some(&ix) => {
                    if h.score > best[ix].score {
                        best[ix] = NameHit { key: h.key.to_string(), score: h.score, text: raw.to_string() };
                    }
                }
                None => {
                    if h.score > 0.0 {
                        pos.insert(h.key.to_string(), best.len());
                        best.push(NameHit { key: h.key.to_string(), score: h.score, text: raw.to_string() });
                    }
                }
            }
        }
    }
    best.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));
    best
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ShortMatch {
    pub ids: Vec<String>,
    pub score: f64,
}

/// Match OCR text against short names. Short (≤7 letters) text needs an exact match; longer text needs ≥0.86 similarity.
/// All items with an equal score are returned (variants sharing the same short name), at most 12.
pub fn match_short(text: &str, list: &[Candidate]) -> Option<ShortMatch> {
    let t = norm(text);
    if t.len() < 2 {
        return None;
    }
    let exact_only = t.bytes().filter(|b| *b != b' ').count() <= 7;
    let mut best = 0.0f64;
    let mut ids: Vec<String> = Vec::new();
    for c in list {
        let mut s = 0.0f64;
        for n in &c.names {
            let nn = norm(n);
            if nn.is_empty() {
                continue;
            }
            if nn == t {
                s = 1.0;
            } else if !exact_only && (nn.len() as f64 - t.len() as f64).abs() <= 2f64.max(t.len() as f64 * 0.2) {
                s = s.max(sim_normed(&t, &nn));
            }
        }
        if s < if exact_only { 1.0 } else { 0.86 } {
            continue;
        }
        if s > best + 1e-9 {
            best = s;
            ids = vec![c.key.clone()];
        } else if (s - best).abs() < 1e-9 {
            ids.push(c.key.clone());
        }
    }
    if ids.is_empty() {
        return None;
    }
    ids.truncate(12);
    Some(ShortMatch { ids, score: best })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tasks() -> Vec<Candidate> {
        vec![
            Candidate::new("gs1", &["Gunsmith - Part 1"]),
            Candidate::new("gs10", &["Gunsmith - Part 10"]),
            Candidate::new("debut", &["Debut"]),
            Candidate::new("shortage", &["Shortage"]),
            Candidate::new("fishy", &["Nothing Fishy About This"]),
            Candidate::new("key", &["The Key to Success"]),
        ]
    }
    fn keys(r: Vec<NameHit>) -> Vec<String> {
        let mut k: Vec<String> = r.into_iter().map(|x| x.key).collect();
        k.sort();
        k
    }
    fn f(lines: &[&str]) -> Vec<String> {
        keys(find_names(lines, &tasks(), 0.86))
    }

    // test/ocr.test.js
    #[test]
    fn find_names_table_rows() {
        assert_eq!(
            f(&["Gunsmith - Part 10      Mechanic     Any location     Active"]),
            ["gs10"],
            "the Part 10 row must not be confused with Part 1"
        );
        assert_eq!(f(&["Gunsmith - Part 1   Mechanic   Active"]), ["gs1"]);
        // OCR errors (1 instead of l, a missing letter) are tolerated
        assert_eq!(f(&["Nothing Fishy Ab0ut This  Ragman  Shoreline"]), ["fishy"]);
        assert_eq!(f(&["‘The Key to Succes"]), ["key"]);
        // short single-word names match only exactly
        assert!(f(&["Debit card"]).is_empty());
        assert_eq!(f(&["Debut  Prapor  Customs"]), ["debut"]);
        // unrelated text does not match
        assert!(f(&["TASKS", "NAME TRADER LOCATION STATUS", "Any location"]).is_empty());
    }

    #[test]
    fn best_match_single_line() {
        let m = best_match(
            "Dorm room 314 marked key",
            &[Candidate::new("a", &["Dorm room 114 key"]), Candidate::new("b", &["Dorm room 314 marked key"])],
        )
        .unwrap();
        assert_eq!(m.key, "b");
        assert!(m.score == 1.0 && m.second < 0.9);
    }

    #[test]
    fn norm_and_sim() {
        assert_eq!(norm("  GSSh-01 "), "gssh 01");
        assert_eq!(norm("“Quoted” it's"), "quoted its");
        assert_eq!(lev("kitten", "sitting"), 3);
        assert!((sim("abc", "abd") - 2.0 / 3.0).abs() < 1e-9);
    }

    // test/kits.test.js (matchShort)
    #[test]
    fn match_short_rules() {
        let a = "a".repeat(24);
        let b = "b".repeat(24);
        let c = "c".repeat(24);
        let d = "d".repeat(24);
        let fz = "f".repeat(24);
        let list = vec![
            Candidate::new(&a, &["Gamma"]),
            Candidate::new(&b, &["Gamma"]), // variant with the same short name
            Candidate::new(&c, &["M48 Kukri"]),
            Candidate::new(&d, &["CMS"]),
            Candidate::new("e".repeat(24), &["Salewa"]),
            Candidate::new(&fz, &["6B13 M assault armor"]),
        ];
        assert_eq!(match_short("Gamma", &list).unwrap().ids, vec![a.clone(), b.clone()]);
        // typos are not accepted in short text
        assert_eq!(match_short("Gama", &list), None);
        assert_eq!(match_short("Salewe", &list), None);
        // case and punctuation don't matter
        assert_eq!(match_short("cms", &list).unwrap().ids, vec![d]);
        assert_eq!(match_short("M48 Kukri", &list).unwrap().ids, vec![c]);
        // small OCR errors are accepted in long names
        assert_eq!(match_short("6B13 M assau1t armor", &list).unwrap().ids, vec![fz]);
        assert_eq!(match_short("x", &list), None);
    }
}
