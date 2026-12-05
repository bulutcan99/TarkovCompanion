//! JS ↔ Rust equivalence tests. Files in %APPDATA%\tarkov-yardimci\cache are copied READ-ONLY
//! (to a temp folder, with the modification time set to "now", so no network request happens); tc_core::set_user_dir points to the temp folder.
//! If Node is found, the ORIGINAL JS functions are run with the same inputs (testdata/js_dump.js) and the outputs are compared structurally.
use super::*;
use once_cell::sync::Lazy;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Command;

const FILES: [&str; 15] = [
    "hideout-pve-items.json",
    "hideout-pve-items_en.json",
    "hideout-pve-traders.json",
    "hideout-pve-traders_en.json",
    "hideout-pve-tasks.json",
    "hideout-pve-tasks_en.json",
    "hideout-pve-hideout.json",
    "hideout-pve-hideout_en.json",
    "hideout-pve-crafts.json",
    "hideout-pve-barters.json",
    "hideout-pve-maps.json",
    "hideout-pve-maps_en.json",
    "raw-pve-maps.json",
    "raw-pve-maps_en.json",
    "raw-pve-items_en.json",
];

struct Fixture {
    cache: PathBuf,
    js_out: Option<PathBuf>,
}

fn src_cache() -> Option<PathBuf> {
    let p = PathBuf::from(std::env::var("APPDATA").ok()?).join("tarkov-yardimci").join("cache");
    FILES.iter().all(|f| p.join(f).is_file()).then_some(p)
}
fn copy_fresh(from: &Path, to: &Path) {
    std::fs::copy(from, to).unwrap();
    let f = std::fs::OpenOptions::new().write(true).open(to).unwrap();
    f.set_modified(std::time::SystemTime::now()).unwrap();
}
fn crate_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

static FIX: Lazy<Option<Fixture>> = Lazy::new(|| {
    let src = src_cache()?;
    // delete temp copies left over from earlier runs (each ~40 MB)
    if let Ok(rd) = std::fs::read_dir(std::env::temp_dir()) {
        for e in rd.flatten() {
            let n = e.file_name().to_string_lossy().to_string();
            if n.starts_with("tc-data-test-") || n.starts_with("tc-data-tasks-") {
                let _ = std::fs::remove_dir_all(e.path());
            }
        }
    }
    let root = std::env::temp_dir().join(format!("tc-data-test-{}", std::process::id()));
    let cache = root.join("user").join("cache");
    std::fs::create_dir_all(&cache).unwrap();
    for f in FILES {
        copy_fresh(&src.join(f), &cache.join(f));
    }
    // intel reads the same maps file under its own name
    copy_fresh(&src.join("hideout-pve-maps.json"), &cache.join("intel-pve-maps.json"));
    if src.join("maps.json").is_file() {
        copy_fresh(&src.join("maps.json"), &cache.join("maps.json"));
    }
    tc_core::set_user_dir(root.join("user"));
    assert_eq!(tc_core::cache_dir(), cache);
    let js_out = root.join("js");
    let ok = Command::new("node")
        .arg(crate_dir().join("testdata").join("js_dump.js"))
        .arg(&cache)
        .arg(&js_out)
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    if !ok {
        eprintln!("node not found or js_dump.js failed: skipping the JS comparison");
    }
    Some(Fixture { cache, js_out: ok.then_some(js_out) })
});

fn read(p: &Path) -> Value {
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// Structural comparison: numbers as f64, object keys IN ORDER. Returns the differences (at most 15).
fn diff(a: &Value, b: &Value, path: &str, out: &mut Vec<String>) {
    if out.len() >= 15 {
        return;
    }
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => {
            if x.as_f64() != y.as_f64() {
                out.push(format!("{path}: {x} != {y}"));
            }
        }
        (Value::Array(x), Value::Array(y)) => {
            if x.len() != y.len() {
                out.push(format!("{path}: array length {} != {}", x.len(), y.len()));
            }
            for (i, (p, q)) in x.iter().zip(y).enumerate() {
                diff(p, q, &format!("{path}[{i}]"), out);
            }
        }
        (Value::Object(x), Value::Object(y)) => {
            let kx: Vec<&String> = x.keys().collect();
            let ky: Vec<&String> = y.keys().collect();
            if kx != ky {
                out.push(format!("{path}: anahtarlar {kx:?} != {ky:?}"));
            }
            for (k, v) in x {
                if let Some(w) = y.get(k) {
                    diff(v, w, &format!("{path}.{k}"), out);
                }
            }
        }
        _ => {
            if a != b {
                out.push(format!("{path}: {} != {}", short(a), short(b)));
            }
        }
    }
}
fn short(v: &Value) -> String {
    let s = v.to_string();
    if s.len() > 200 {
        format!("{}…", &s[..s.char_indices().nth(200).map_or(s.len(), |(i, _)| i)])
    } else {
        s
    }
}
fn strip(v: &Value, keys: &[&str]) -> Value {
    let mut v = v.clone();
    if let Some(o) = v.as_object_mut() {
        for k in keys {
            o.shift_remove(*k);
        }
    }
    v
}
fn assert_same(name: &str, rust: &Value, js: &Value) {
    let mut d = Vec::new();
    diff(rust, js, name, &mut d);
    assert!(d.is_empty(), "{name}: Rust and JS outputs differ (Rust != JS):\n{}", d.join("\n"));
    eprintln!("{name}: same as JS ({} bytes)", js.to_string().len());
}

fn rt() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap()
}

/// Real pipeline (cached service:: functions) + comparison with JS. Skipped if there is no cache.
#[test]
fn pipeline_matches_js() {
    let Some(fx) = FIX.as_ref() else {
        eprintln!("no cache files (%APPDATA%\\tarkov-yardimci\\cache): skipping");
        return;
    };
    let before: Vec<_> = FILES.iter().map(|f| std::fs::metadata(fx.cache.join(f)).unwrap().modified().unwrap()).collect();
    let rt = rt();
    let db = rt.block_on(service::item_db("pve", "en", false)).unwrap();
    let hideout = rt.block_on(service::hideout("pve", "en", false)).unwrap();
    let intel = rt.block_on(service::intel("pve", "en", false)).unwrap();
    let raw = rt.block_on(service::layer_raw("pve", "en")).unwrap();
    let customs = rt.block_on(service::map_layers("pve", "en", "customs")).unwrap();

    // format checks (also without JS)
    assert_eq!(db["mode"], "pve");
    assert!(db["fetchedAt"].is_i64());
    assert!(db["items"].as_object().unwrap().len() > 1000);
    assert_eq!(
        db.as_object().unwrap().keys().collect::<Vec<_>>(),
        ["mode", "items", "uses", "barters", "offers", "crafts", "flea", "cats", "fetchedAt"]
    );
    assert_eq!(hideout.as_object().unwrap().keys().collect::<Vec<_>>(), ["mode", "stations", "crafts", "items", "flea", "fetchedAt"]);
    assert_eq!(hideout["items"][hideout::RUB]["unit"], 1);
    assert!(!intel["bosses"]["maps"].as_array().unwrap().is_empty());
    assert!(!intel["ammo"]["calibers"].as_array().unwrap().is_empty());
    assert_eq!(customs["map"], "customs");
    assert!(!customs["extracts"].as_array().unwrap().is_empty());
    assert!(build_layers(&raw, "no-such-map").is_null());
    assert!(service::raid_minutes("customs").is_some());
    let names = rt.block_on(service::item_name_candidates("pve", "en")).unwrap();
    assert!(names.as_array().unwrap().len() > 1000);
    let slots = rt.block_on(service::slot_candidates("pve", "en", false)).unwrap();
    let all = rt.block_on(service::slot_candidates("pve", "en", true)).unwrap();
    assert!(slots.as_array().unwrap().len() < all.as_array().unwrap().len());

    // cache files were not downloaded again (fresh copies were used)
    let after: Vec<_> = FILES.iter().map(|f| std::fs::metadata(fx.cache.join(f)).unwrap().modified().unwrap()).collect();
    assert_eq!(before, after);

    let Some(js) = fx.js_out.as_ref() else { return };
    assert_same("buildItemDb", &strip(&db, &["mode", "fetchedAt"]), &read(&js.join("itemdb.json")));
    assert_same("buildHideout", &strip(&hideout, &["mode", "fetchedAt"]), &read(&js.join("hideout.json")));
    assert_same("bossesFromRaw", &intel["bosses"], &read(&js.join("bosses.json")));
    assert_same("ammoFromRaw", &intel["ammo"], &read(&js.join("ammo.json")));
    let layers = read(&js.join("layers.json"));
    let mut n = 0;
    for (name, want) in layers.as_object().unwrap() {
        let name = if name == "__missing__" { "no-such-map" } else { name };
        assert_same(&format!("buildLayers({name})"), &build_layers(&raw, name), want);
        n += 1;
    }
    assert!(n >= 5);
    let ip = js.join("interactive.json");
    if ip.is_file() {
        let mj = read(&fx.cache.join("maps.json"));
        for (name, want) in read(&ip).as_object().unwrap() {
            assert_same(&format!("findInteractiveMap({name})"), &find_interactive_map(&mj, name), want);
        }
    }
}

/// loadTasks without network: the GraphQL response + json.tarkov.dev files are mocked (fetch is replaced in JS); the comparison includes merging and
/// the GraphQL error paths.
#[test]
fn load_tasks_offline_matches_js() {
    let Some(fx) = FIX.as_ref() else { return };
    if fx.js_out.is_none() {
        return;
    }
    let out = fx.cache.parent().unwrap().parent().unwrap().join("js-tasks");
    let ok = Command::new("node")
        .arg(crate_dir().join("testdata").join("js_dump.js"))
        .arg(&fx.cache)
        .arg(&out)
        .arg("tasks-mock")
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    assert!(ok, "js_dump.js tasks-mock failed");
    let h = |n: &str| read(&fx.cache.join(format!("hideout-pve-{n}.json")));
    let j = tarkovdata::from_json_parts("pve", &h("tasks"), &h("tasks_en"), &h("maps"), &h("maps_en"), &h("traders"), &h("traders_en"));
    let text = std::fs::read_to_string(out.join("graphql.json")).unwrap();
    let mut g = tarkovdata::graphql_response(200, &text).unwrap();
    tarkovdata::merge_json_extras(&mut g, &j);
    assert_eq!(g["source"], "api.tarkov.dev (GraphQL)");
    assert!(g["tasks"].as_array().unwrap().iter().any(|t| t.get("delayMin").is_some()));
    assert!(g["tasks"].as_array().unwrap().iter().any(|t| t["objectives"].as_array().unwrap().iter().any(|o| o.get("places").is_some())));
    assert_same("loadTasks(GraphQL+json)", &g, &read(&out.join("tasks-mock.json")));
    for (status, body, file) in [
        (200u16, r#"{"errors":[{"message":"GraphQL server unavailable. Try again later."}]}"#, "tasks-mock-err.json"),
        (503, "<html>oops</html>", "tasks-mock-bad.json"),
    ] {
        let e = tarkovdata::graphql_response(status, body).unwrap_err();
        let mut d = j.clone();
        d["note"] = json!(tc_core::T!("GraphQL API erişilemedi ({err}); json.tarkov.dev kullanıldı.", err = e));
        assert_same(&format!("loadTasks(fallback {status})"), &d, &read(&out.join(file)));
    }
}

/// loadTasks: over the network (tarkov.dev, free). Skipped if there is no network or node.
#[test]
fn load_tasks_matches_js() {
    let out = std::env::temp_dir().join(format!("tc-data-tasks-{}", std::process::id()));
    let ok = Command::new("node")
        .arg(crate_dir().join("testdata").join("js_dump.js"))
        .arg(&out) // cache folder is not used
        .arg(&out)
        .arg("tasks")
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    let rt = rt();
    for mode in ["pve", "pvp-season"] {
        let r = rt.block_on(load_tasks(mode, "en"));
        let jp = out.join(format!("tasks-{mode}.json"));
        match r {
            Err(e) => eprintln!("loadTasks({mode}) network error, skipping: {e}"),
            Ok(v) => {
                assert!(v["tasks"].as_array().unwrap().len() > 100);
                assert!(v["maps"].as_array().unwrap().len() > 5);
                if ok && jp.is_file() {
                    let js = read(&jp);
                    if js["source"] != v["source"] {
                        eprintln!("loadTasks({mode}): sources differ ({} / {}), skipping the comparison", js["source"], v["source"]);
                        continue;
                    }
                    assert_same(&format!("loadTasks({mode})"), &v, &js);
                }
            }
        }
    }
}

#[test]
fn diff_detects_changes() {
    let a = json!({ "a": 1, "b": [1.0, { "c": null }] });
    let mut d = Vec::new();
    diff(&a, &json!({ "a": 1.0, "b": [1, { "c": null }] }), "x", &mut d);
    assert!(d.is_empty(), "{d:?}");
    for b in [
        json!({ "b": [1, { "c": null }], "a": 1 }),
        json!({ "a": 1, "b": [1, { "c": 0 }] }),
        json!({ "a": 1, "b": [1, {}] }),
        json!({ "a": 2, "b": [1, { "c": null }] }),
    ] {
        let mut d = Vec::new();
        diff(&a, &b, "x", &mut d);
        assert!(!d.is_empty(), "{b}");
    }
}

#[test]
fn small_cases() {
    // findInteractiveMap
    let mj = json!([{ "normalizedName": "ground-zero", "maps": [
        { "key": "gz-2d", "projection": "2d" },
        { "key": "ground-zero", "projection": "interactive", "altMaps": ["ground-zero-21"] } ] }]);
    assert_eq!(find_interactive_map(&mj, "ground-zero-21")["key"], "ground-zero");
    assert!(find_interactive_map(&mj, "x").is_null());
    // fleaFee
    assert_eq!(flea_fee(0.0, 100.0, 1.0, 0.05, 0.05), 0.0);
    assert!(flea_fee(10000.0, 20000.0, 1.0, 0.05, 0.05) > 0.0);
    assert_eq!(pen_tier(45.0, 4.0), 2);
    // buildLayers: extract requirements
    let raw = json!({
        "maps": { "data": { "maps": [{ "id": "m1", "normalizedName": "customs", "name": "Customs",
            "extracts": [{ "name": "Car Extract", "position": { "x": 1, "y": "2", "z": 3.5 },
                           "transferItem": { "item": "5449016a4bdc2d6f028b456f", "count": 25000 } },
                         { "name": "Scav Co-op", "transferItem": { "item": "abc", "count": 2 } }],
            "lootContainers": [{ "lootContainer": "c1", "position": null }] }],
            "lootContainers": { "c1": { "normalizedName": "jacket", "name": "Jacket" } } } },
        "mapsL": { "data": {} },
        "itemsL": { "data": { "abc Name": "Toolset" } }
    });
    let l = build_layers(&raw, "customs");
    assert_eq!(l["extracts"][0]["faction"], "shared");
    assert_eq!(l["extracts"][0]["position"], json!({ "x": 1, "y": 2, "z": 3.5 }));
    assert_eq!(l["extracts"][0]["req"][0]["kind"], "pay");
    assert!(l["extracts"][0]["req"][0]["text"].as_str().unwrap().contains("25,000 ₽"));
    assert_eq!(l["extracts"][1]["req"][0]["kind"], "item");
    assert!(l["extracts"][1]["req"][0]["text"].as_str().unwrap().contains("Toolset ×2"));
    assert_eq!(l["extracts"][1]["req"][1]["kind"], "coop");
    assert!(l["extracts"][1].get("top").is_none());
    assert_eq!(l["containers"][0], json!({ "type": "jacket", "name": "Jacket", "position": null }));
}
