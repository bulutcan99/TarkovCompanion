//! End-to-end tests with a real screenshot (Windows OCR). The image is not in the repo: its path is given via the
//! `TC_VISION_STASH` environment variable; if unset, the test is skipped. The image is opened read-only.
use crate::kits::layout_image;
use crate::text::Candidate;
use std::collections::HashSet;
use std::path::PathBuf;

fn stash_image() -> Option<PathBuf> {
    let p = PathBuf::from(std::env::var("TC_VISION_STASH").ok()?);
    p.exists().then_some(p)
}

fn cands() -> (Vec<Candidate>, Vec<Candidate>) {
    // (key, short name, can it be placed in a slot)
    let rows: &[(&str, &str, bool)] = &[
        ("gssh", "GSSh-01", true),
        ("unheard", "Unheard", true),
        ("usec", "USEC", true),
        ("bear", "BEAR", true),
        ("m1911", "M1911A1", true),
        ("kukri", "M48 Kukri", true),
        ("gamma1", "Gamma", true),
        ("gamma2", "Gamma", true),
        ("alpha", "Alpha", true),
        ("cms", "CMS", false),
        ("green", "Green", false),
        ("camera", "Camera", false),
        ("salewa", "Salewa", false),
        ("grizzly", "Grizzly", false),
        ("ibu", "Ibuprofen", false),
        ("fmj", "FMJ", false),
        ("water", "Water", false),
        ("zarya", "Zarya", false),
        ("m4", "M4A1", true),
        ("6b13", "6B13 M", true),
        ("map", "Map", true),
    ];
    let mk = |(k, n, _): &(&str, &str, bool)| Candidate { key: k.to_string(), names: vec![n.to_string()] };
    (rows.iter().filter(|r| r.2).map(mk).collect(), rows.iter().map(mk).collect())
}

#[test]
fn stash_layout_finds_gear() {
    let Some(p) = stash_image() else {
        eprintln!("TC_VISION_STASH not set: skipped");
        return;
    };
    let img = image::open(&p).unwrap().to_rgba8();
    let (list, all) = cands();
    let t0 = std::time::Instant::now();
    let lay = layout_image(&img, "stash.png", &list, &all).unwrap();
    eprintln!("layout {:?}", t0.elapsed());
    let v = serde_json::to_value(&lay).unwrap();
    for k in ["file", "W", "H", "S", "stashX", "quickY", "headers", "slotHits", "specialRect", "slotTexts", "lines"] {
        assert!(v.get(k).is_some(), "{k} missing");
    }
    assert_eq!((lay.w, lay.h), (2560, 1440));
    let sx = lay.stash_x.expect("stashX");
    assert!((sx - 1616.5).abs() < 15.0, "stashX {sx}");
    let qy = lay.quick_y.expect("quickY");
    assert!((qy - 1241.4).abs() < 15.0, "quickY {qy}");
    let heads: HashSet<String> = lay.headers.iter().map(|h| crate::text::norm(&h.text)).collect();
    for h in [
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
    ] {
        assert!(heads.iter().any(|x| x == h || x.starts_with(&format!("{h} "))), "header missing: {h} ({heads:?})");
    }
    let sp = lay.special_rect.expect("specialRect");
    assert!((sp.x0 - 1259.6).abs() < 10.0 && (sp.y0 - 443.3).abs() < 10.0);
    let hits: HashSet<&str> = lay.slot_hits.iter().map(|h| h.id.as_str()).collect();
    for k in ["gssh", "unheard", "usec", "m1911", "kukri", "gamma1", "cms", "green", "camera"] {
        assert!(hits.contains(k), "not found: {k}; {:?}", lay.slot_hits.iter().map(|h| (&h.id, &h.text, h.how)).collect::<Vec<_>>());
    }
    // variants with the same short name together
    let g = lay.slot_hits.iter().find(|h| h.id == "gamma1").unwrap();
    assert_eq!(g.ids, vec!["gamma1", "gamma2"]);
    // no items from the stash grid and no wrong items
    for k in ["bear", "alpha", "zarya", "m4", "map"] {
        assert!(!hits.contains(k), "false positive: {k}");
    }
}

#[test]
fn name_scan_reads_label() {
    let Some(p) = stash_image() else { return };
    let img = image::open(&p).unwrap().to_rgba8();
    let c = vec![
        Candidate { key: "ibu".into(), names: vec!["Ibuprofen painkillers".into(), "Ibuprofen".into()] },
        Candidate { key: "ana".into(), names: vec!["Analgin painkillers".into(), "Analgin".into()] },
        Candidate { key: "grz".into(), names: vec!["Grizzly medical kit".into(), "Grizzly".into()] },
    ];
    let n = crate::scan::name_scan(&img, 1097.0, 1086.0, &c).unwrap().expect("name could not be read");
    assert_eq!(n.key, "ibu");
    assert!(n.score >= 0.8 && n.score - n.second >= 0.04, "{n:?}");
}

/// Captures the screen (in memory only, never written anywhere). Run manually with `cargo test -- --ignored capture`.
#[test]
#[ignore]
fn capture_smoke() {
    let c = crate::scan::capture_screen_at_cursor().unwrap();
    assert!(c.img.width() > 0 && c.img.height() > 0);
    assert!(c.cx >= 0.0 && c.cy >= 0.0 && c.cx <= c.img.width() as f64 && c.cy <= c.img.height() as f64);
    let p = crate::scan::crop_around(&c.img, c.cx, c.cy);
    eprintln!(
        "screen {}x{} cursor {},{} crop {}x{} blank={}",
        c.img.width(),
        c.img.height(),
        c.cx,
        c.cy,
        p.w,
        p.h,
        crate::scan::is_blank(&c.img)
    );
}

#[test]
fn ocr_language_is_latin() {
    let l = crate::ocr::ocr_language().unwrap();
    assert!(!l.is_empty());
}
