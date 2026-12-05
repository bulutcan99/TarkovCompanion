//! Rust equivalent of test/parsers.test.js and test/events.test.js (with the same real log lines).
use super::*;
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::sync::Arc;

fn find<'a>(evs: &'a [Value], kind: &str) -> &'a Value {
    evs.iter().find(|e| e["kind"] == kind).unwrap_or_else(|| panic!("{kind} missing"))
}

// ---------- parsers.test.js ----------
#[test]
fn screenshot_name() {
    let s = parse_screenshot_name("2026-09-17[23-24]_209.82, 4.66, 309.25_-0.00047, -0.99960, 0.02335, -0.01596_13.81 (0).png")
        .expect("name with a position should parse");
    assert_eq!(s["position"], json!({ "x": 209.82, "y": 4.66, "z": 309.25 }));
    assert_eq!(s["takenAt"], "2026-09-17 23:24");
    assert!(s["forward"]["z"].as_f64().unwrap() < -0.99, "the player faces -Z in this screenshot");
    let keys: Vec<&str> = s.as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(keys, ["fileName", "takenAt", "position", "quaternion", "forward", "yaw"]);
    let yaw = s["yaw"].as_f64().unwrap();
    assert!((0.0..360.0).contains(&yaw));
    // Old name without a position -> null
    assert_eq!(parse_screenshot_name("2026-09-15[21-19]_11.25 (0).png"), None);
}

#[test]
fn application_scene() {
    let app = parse_application_log(
        "2026-12-03 18:35:52.140|1.3.5.1.48982|Info|application|scene preset path:maps/customs_preset.bundle rcid:bigmap.scenespreset.asset\n",
    );
    assert_eq!(
        app,
        vec![
            json!({ "kind": "raid-map", "time": "2026-12-03 18:35:52.140", "scene": "maps/customs_preset.bundle", "nameId": "bigmap", "guess": "customs" })
        ]
    );
    // No "_preset" suffix on the Interchange scene
    let i = parse_application_log(
        "2026-12-03 18:35:52.140|1.3.5.1.48982|Info|application|scene preset path:maps/shopping_mall.bundle rcid:Interchange.scenespreset.asset",
    );
    assert_eq!(i[0]["scene"], "maps/shopping_mall.bundle");
    assert_eq!(i[0]["guess"], "interchange");
    assert_eq!(i[0]["nameId"], "Interchange");
    // First line with a BOM
    assert_eq!(parse_application_log("\u{feff}2026-12-03 18:35:52.140|a|b|c|GameStarted:1").len(), 1);
}

#[test]
fn push_quest() {
    let push = parse_push_log(
        r#"2026-12-03 13:47:58.721|1.3.5.1.48982|Info|push-notifications|Got notification | ChatMessageReceived
{
  "type": "new_message",
  "message": {
    "type": 10,
    "text": "quest started",
    "templateId": "5c0be13186f7746f016734aa description"
  }
}
2026-12-03 13:47:58.721|1.3.5.1.48982|Info|push-notifications|NotificationMessageProcessor.ProcessMessage | Received notification: Type: ChatMessageReceived
"#,
    );
    assert_eq!(push.len(), 1);
    assert_eq!(push[0]["questId"], "5c0be13186f7746f016734aa");
    assert_eq!(push[0]["status"], "started");
    assert_eq!(
        push[0],
        json!({ "kind": "quest", "time": "2026-12-03 13:47:58.721", "questId": "5c0be13186f7746f016734aa", "status": "started", "msgType": 10, "text": "quest started" })
    );
}

#[test]
fn backend_modes() {
    let modes = parse_backend_log(
        "2026-12-03 18:25:58.758|1.3.5.1.48982|Info|backend|---> Request HTTPS, id [1]: URL: https://gw-pvp.escapefromtarkov.com/client/game/mode.
2026-12-03 18:25:59.140|1.3.5.1.48982|Info|backend|---> Request HTTPS, id [2]: URL: https://gw-pvp-season.escapefromtarkov.com/client/game/start.
2026-12-03 18:34:19.783|1.3.5.1.48982|Info|backend|---> Request HTTPS, id [80]: URL: https://gw-pve.escapefromtarkov.com/client/game/start.
",
    );
    let m: Vec<&str> = modes.iter().map(|m| m["mode"].as_str().unwrap()).collect();
    assert_eq!(m, ["pvp-season", "pve"]);
    assert_eq!(modes[0]["host"], "gw-pvp-season");
}

fn l(t: &str, m: &str) -> String {
    format!("2026-12-03 {t}|1.3.5.1.48982|Info|application|{m}")
}

#[test]
fn raid_history() {
    let raid_log = [
        l("18:35:52.140", "scene preset path:maps/customs_preset.bundle rcid:bigmap.scenespreset.asset"),
        l("18:36:11.560", "LocationLoaded:15.84 real:19.75 diff:3.91"),
        l("18:36:13.827", "[Transit] Flag:None, RaidId:6b118c6b0fbd34814c095725, Count:0, Locations:bigmap -> "),
        l("18:36:28.542", "GC mode switched to Disabled"),
        l("18:36:42.944", "GameStarted:41.43(0) real:51.14(0) diff:9.7"),
        l("18:48:26.107", "GC mode switched to Enabled"),
        l("19:52:14.532", "scene preset path:maps/customs_preset.bundle rcid:bigmap.scenespreset.asset"),
        l("19:52:28.739", "BEClient exit"),
        l("19:52:38.716", "scene preset path:maps/customs_preset.bundle rcid:bigmap.scenespreset.asset"),
        l("19:54:03.845", "GameStarted:76.42(11.33) real:86.85(11.98) diff:10.43"),
        l("19:54:03.947", "[Transit] `68d68d07bb46b78afc11ff75` Count:0, EventPlayer:False"),
        l("20:13:54.304", "GC mode switched to Enabled"),
        l("20:20:00.000", "scene preset path:maps/woods_preset.bundle rcid:Woods.scenespreset.asset"),
        l("20:21:00.000", "GameStarted:1(0) real:1(0) diff:0"),
    ]
    .join("\n");
    let mut tracker = RaidTracker::new(Some(Box::new(|_| Some("pve".into()))));
    let mut raids = Vec::new();
    for ev in parse_application_log(&raid_log) {
        if let Some(r) = tracker.feed(&ev) {
            raids.push(r);
        }
    }
    assert_eq!(raids.len(), 2, "a cancelled load must not count as a raid");
    assert_eq!(raids[0]["map"], "customs");
    assert_eq!(raids[0]["raidId"], "6b118c6b0fbd34814c095725");
    assert_eq!(raids[0]["endReason"], "menu");
    assert_eq!(raids[0]["mode"], "pve");
    assert_eq!(raids[0]["key"], "2026-12-03 18:36:42.944|bigmap");
    let keys: Vec<&str> = raids[0].as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(keys, ["nameId", "map", "scene", "queued", "raidId", "transits", "start", "mode", "key", "end", "endReason"]);
    assert_eq!(js::round(raid_duration(&raids[0]).unwrap() / 1000.0), (11 * 60 + 43) as f64);
    assert_eq!(raids[1]["raidId"], "68d68d07bb46b78afc11ff75", "a Transit line after GameStarted must also be processed");
    assert_eq!(raids[1]["queued"], "2026-12-03 19:52:38.716");
    assert_eq!(tracker.current().unwrap()["map"], "woods", "ongoing raid");
    let closed = tracker.close().unwrap();
    assert_eq!(closed["endReason"], "closed");
    assert_eq!(closed["end"], Value::Null);
    assert!(closed.as_object().unwrap().contains_key("end"));
    assert_eq!(raid_duration(&closed), None);
    assert!(tracker.current().is_none());
    let merged = merge_raids(&[raids[0].clone()], &[raids[0].clone(), raids[1].clone()], MAX_RAIDS);
    assert_eq!(merged.len(), 2);
    assert_eq!(merged[0]["start"], "2026-12-03 19:54:03.845", "newest to oldest");
    assert_eq!(merge_raids(&merged, &[], 1).len(), 1);
}

// ---------- events.test.js ----------
fn app_events() -> Vec<Value> {
    parse_application_log(&[
        "2026-12-03 19:52:47.323|1.3.5.1.48982|Info|application|MatchingCompleted:7.26 real:10.33 diff:3.06",
        "2026-12-03 19:52:48.516|1.3.5.1.48982|Debug|application|TRACE-NetworkGameCreate profileStatus: 'Profileid: 68d68d07bb46b78afc11ff75, Status: Busy, RaidMode: Online, Ip: 212.102.48.246, Port: 17006, Location: bigmap, Sid: es-mdr02lgs021_6b1191c24716d653963bb452_03.12.26_18-58-58, GameMode: deathmatch, shortId: MLYWS7'",
        "2026-12-03 19:52:48.517|1.3.5.1.48982|Debug|application|TRACE-NetworkGameCreate 4",
        "2026-12-03 19:52:53.305|1.3.5.1.48982|Info|application|LocationLoaded:10.48 real:16.31 diff:5.83",
        "2026-12-03 18:35:51.800|1.3.5.1.48982|Info|application|MatchingCompleted:0 real:0 diff:0",
    ]
    .join("\n"))
}
fn net_events() -> Vec<Value> {
    parse_network_log(&[
        "2026-12-03 19:52:48.527|1.3.5.1.48982|Info|network-connection|Connect (address: 212.102.48.246:17006)",
        "2026-12-03 20:13:54.308|1.3.5.1.48982|Info|network-connection|Statistics (address: 212.102.48.246:17006, rtt: 81.125, lose: 0, sent: 257347, received: 130887)",
    ]
    .join("\n"))
}
fn push_events() -> Vec<Value> {
    let flea = json!({
        "type": "new_message",
        "eventId": "x",
        "dialogId": "5ac3b934156ae10c4430e83c",
        "message": {
            "_id": "m1",
            "uid": "5ac3b934156ae10c4430e83c",
            "type": 4,
            "dt": 1764787200,
            "templateId": "5bdabfb886f7743e152e867e 0",
            "systemData": { "buyerNickname": "Kartal", "soldItem": "5734758f24597738025ee253", "itemCount": 1 },
            "items": { "stash": "s", "data": [{ "_id": "p", "_tpl": "5449016a4bdc2d6f028b456f", "upd": { "StackObjectsCount": 48500 } }] },
        },
    });
    parse_push_log(&[
        "2026-12-03 20:30:01.000|1.3.5.1.48982|Info|push-notifications|Got notification | ChatMessageReceived".to_string(),
        serde_json::to_string_pretty(&flea).unwrap(),
        "2026-12-03 20:30:01.001|1.3.5.1.48982|Info|push-notifications|NotificationMessageProcessor.ProcessMessage | Received notification: Type: ChatMessageReceived".into(),
        "2026-12-03 20:40:01.000|1.3.5.1.48982|Info|push-notifications|Got notification | ChatMessageReceived".into(),
        json!({ "type": "new_message", "message": { "type": 4, "templateId": "5bdabfe486f7743e1665df6e 0", "systemData": { "soldItem": "5734758f24597738025ee253", "itemCount": 2 } } }).to_string(),
        "2026-12-03 20:50:01.000|1.3.5.1.48982|Info|push-notifications|Got notification | ChatMessageReceived".into(),
        json!({ "type": "new_message", "message": { "type": 8, "templateId": "x", "items": { "data": [{}, {}, {}] }, "maxStorageTime": 172800 } }).to_string(),
    ]
    .join("\n"))
}

#[test]
fn application_events() {
    let ev = app_events();
    let matched: Vec<&Value> = ev.iter().filter(|e| e["kind"] == "matched").collect();
    assert_eq!(matched.len(), 2);
    assert_eq!(matched[0]["queueSec"], json!(10.33));
    assert_eq!(matched[1]["queueSec"], json!(0), "PvE local raid: no queue");
    let srv = find(&ev, "server");
    assert_eq!(
        *srv,
        json!({
            "kind": "server", "time": "2026-12-03 19:52:48.516", "ip": "212.102.48.246", "port": 17006, "location": "bigmap",
            "raidMode": "Online", "country": "ES", "city": "mdr", "dc": "es-mdr02lgs021", "shortId": "MLYWS7",
        })
    );
    assert_eq!(find(&ev, "loaded")["loadSec"], json!(16.31));
    assert_eq!(ev.iter().filter(|e| e["kind"] == "server").count(), 1, "\"TRACE-NetworkGameCreate 4\" is not an event");
}

#[test]
fn network_events() {
    let net = net_events();
    let kinds: Vec<&str> = net.iter().map(|e| e["kind"].as_str().unwrap()).collect();
    assert_eq!(kinds, ["net-connect", "net-stats"]);
    assert_eq!(net[1]["rtt"], json!(81.125));
    assert_eq!(net[1]["lost"], json!(0));
    assert_eq!(net[0], json!({ "kind": "net-connect", "time": "2026-12-03 19:52:48.527", "ip": "212.102.48.246", "port": 17006 }));
}

#[test]
fn push_flea_insurance() {
    let pe = push_events();
    let sold = find(&pe, "flea-sold");
    assert_eq!(sold["itemId"], "5734758f24597738025ee253");
    assert_eq!(sold["count"], json!(1));
    assert_eq!(sold["buyer"], "Kartal");
    assert_eq!(sold["pay"], json!({ "RUB": 48500 }));
    let exp = find(&pe, "flea-expired");
    assert_eq!(exp["count"], json!(2));
    assert_eq!(exp["buyer"], Value::Null);
    assert_eq!(exp["pay"], json!({}));
    let ins = find(&pe, "insurance");
    assert_eq!(*ins, json!({ "kind": "insurance", "time": "2026-12-03 20:50:01.000", "items": 3, "expires": 172800 }));
    assert!(!pe.iter().any(|e| e["kind"] == "quest"), "flea/insurance must not count as a quest");
}

#[test]
fn session_summary() {
    let file = std::env::temp_dir().join(format!("tq-session-test-{}.json", std::process::id()));
    let _ = std::fs::remove_file(&file);
    let sent: Arc<Mutex<Vec<(String, Value)>>> = Arc::default();
    let s2 = sent.clone();
    let ses = Session::new(
        &file,
        Arc::new(move |ch: &str, p: Value| s2.lock().push((ch.to_string(), p))),
        Box::new(|m| if m == "customs" { Some(35.0) } else { None }),
    );
    for e in app_events().iter().chain(net_events().iter()).chain(push_events().iter()) {
        ses.ingest(e, false, Some("pve"));
    }
    ses.ingest(&json!({ "kind": "raid-map", "time": "2026-12-03 19:52:50.000", "nameId": "bigmap", "guess": "customs" }), false, None);
    ses.ingest(&json!({ "kind": "raid-start", "time": "2026-12-03 19:54:03.845" }), false, None);
    let sum = ses.summary();
    assert_eq!(sum["queueByMap"]["customs"]["n"], json!(1), "queue time must be tied to the map (Location in the server line)");
    assert_eq!(sum["queueByMap"]["customs"]["avg"], json!(10));
    assert_eq!(sum["server"]["dc"], "es-mdr02lgs021");
    assert_eq!(sum["net"]["rtt"], json!(81));
    assert_eq!(sum["raid"]["minutes"], json!(35));
    assert_eq!(sum["raid"]["endAt"].as_f64().unwrap() - sum["raid"]["startAt"].as_f64().unwrap(), 35.0 * 60e3);
    assert_eq!(sum["flea"]["recent"].as_array().unwrap().len(), 2);
    assert_eq!(sum["lastQueue"]["mode"], "pve");
    assert_eq!(sum["lastQueue"]["dc"], "es-mdr02lgs021");
    let keys: Vec<&str> = sum.as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(keys, ["lastQueue", "queueByMap", "server", "net", "raid", "flea", "insurance"]);
    ses.ingest(&json!({ "kind": "raid-start", "time": "2026-12-03 19:54:03.845" }), false, None);
    assert_eq!(sent.lock().len(), 0, "old events produce no notification");

    // Persistence: a new session from the same file (the raid is not saved)
    ses.flush();
    let saved: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
    let keys: Vec<&str> = saved.as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(keys, ["version", "queue", "server", "net", "flea", "insurance", "raid"]);
    assert_eq!(saved["raid"], Value::Null);
    let again = Session::new(&file, tc_core::noop_emit(), Box::new(|_| None));
    let s = again.summary();
    assert_eq!(s["queueByMap"]["customs"]["n"], json!(1));
    assert_eq!(s["raid"], Value::Null);
    let _ = std::fs::remove_file(&file);
}

#[test]
fn session_live_events() {
    let file = std::env::temp_dir().join(format!("tq-session-live-{}.json", std::process::id()));
    let _ = std::fs::remove_file(&file);
    let sent: Arc<Mutex<Vec<(String, Value)>>> = Arc::default();
    let s2 = sent.clone();
    let ses = Session::new(&file, Arc::new(move |ch: &str, p: Value| s2.lock().push((ch.to_string(), p))), Box::new(|_| Some(40.0)));
    let now = chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f").to_string();
    ses.ingest(&json!({ "kind": "raid-map", "time": now, "nameId": "Woods", "guess": null }), true, None);
    ses.ingest(&json!({ "kind": "raid-start", "time": now }), true, None);
    let s = sent.lock();
    assert_eq!(s.len(), 4);
    assert_eq!(s[0].0, "game-event");
    assert_eq!(s[0].1["kind"], "raid-loading");
    assert_eq!(s[0].1["map"], "woods");
    assert_eq!(s[1].0, "session");
    let keys: Vec<&str> = s[2].1.as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(keys, ["kind", "map", "startAt", "minutes", "endAt", "at"]);
    assert_eq!(s[2].1["minutes"], json!(40));
    drop(s);
    let _ = std::fs::remove_file(&file);
}

// Real application log lines and real screenshot names from the same raid (Customs, 2026-12-03)
#[test]
fn position_shots_cleanup_window() {
    let log = "2026-12-03 19:52:14.532|1.3.5.1.48982|Info|application|scene preset path:maps/customs_preset.bundle rcid:bigmap.scenespreset.asset\n\
2026-12-03 19:53:51.378|1.3.5.1.48982|Debug|application|GC mode switched to Disabled\n\
2026-12-03 19:54:03.845|1.3.5.1.48982|Info|application|GameStarted:76.42(11.33) real:86.85(11.98) diff:10.43\n\
2026-12-03 20:13:54.304|1.3.5.1.48982|Debug|application|GC mode switched to Enabled\n";
    let mut t = RaidTracker::new(None);
    let mut done = vec![];
    for ev in parse_application_log(log) {
        done.extend(t.feed(&ev));
    }
    assert_eq!(done.len(), 1);
    let r = &done[0];
    assert_eq!(r["endReason"], "menu", "GC mode Enabled after GameStarted = back in the menu");
    let (from, to) = (raid_time_ms(r.get("start")), raid_time_ms(r.get("end")));
    assert!(from.is_finite() && to > from);
    let at = |s: &str| raid_time_ms(Some(&json!(s)));
    let files = vec![
        // menu screenshot before the raid (kit check): no position, must stay
        ("2026-12-03[19-52]_2.00 (0).png".to_string(), at("2026-12-03 19:52:42")),
        (
            "2026-12-03[19-57]_-48.07, -11.39, 45.70_0.04855, 0.60232, -0.03754, 0.79589_13.65 (0).png".to_string(),
            at("2026-12-03 19:57:02"),
        ),
        ("2026-12-03[20-00]_114.79, 3.62, 79.19_0.08653, 0.90540, -0.35040, 0.22359_14.05 (0).png".to_string(), at("2026-12-03 20:00:30")),
        (
            "2026-12-03[20-09]_323.22, 5.68, -120.23_0.06079, 0.63727, -0.05375, 0.76636_15.14 (0).png".to_string(),
            at("2026-12-03 20:09:49"),
        ),
        // a position screenshot from an older raid: must stay
        (
            "2026-09-17[23-24]_209.82, 4.66, 309.25_-0.00047, -0.99960, 0.02335, -0.01596_13.81 (0).png".to_string(),
            at("2026-09-17 23:24:08"),
        ),
        // position name inside the window but the file was modified later (copied back): must stay
        ("2026-12-03[20-05]_1.00, 2.00, 3.00_0.00000, 0.00000, 0.00000, 1.00000_14.50 (0).png".to_string(), at("2026-12-04 10:00:00")),
        // a file named by the user
        ("my stash.png".to_string(), at("2026-12-03 20:01:00")),
    ];
    let picked = position_shots_in_raid(&files, from, to);
    assert_eq!(picked.len(), 3, "{picked:?}");
    assert!(picked
        .iter()
        .all(|n| n.starts_with("2026-12-03[19-57]") || n.starts_with("2026-12-03[20-00]") || n.starts_with("2026-12-03[20-09]")));
    // bad window: nothing
    assert!(position_shots_in_raid(&files, to, from).is_empty());
    assert!(position_shots_in_raid(&files, f64::NAN, to).is_empty());
}
