//! Pure parsers (src/parsers.js): they do not touch the file system, they only take text.
//! Formats verified against real files on 2026-12-03 (Tarkov 1.3.5.1).
//! Output is `serde_json::Value` events in the same format as the JS version.
use crate::js::{self, num, DOT, WS};
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Map, Value};

fn re(s: &str) -> Regex {
    Regex::new(s).expect("regex")
}
/// For JS `/…/i` (non-Unicode): converts ASCII letters to an [aA] class.
fn ci(lit: &str) -> String {
    lit.chars()
        .map(|c| if c.is_ascii_alphabetic() { format!("[{}{}]", c.to_ascii_lowercase(), c.to_ascii_uppercase()) } else { c.to_string() })
        .collect()
}

// Example: "2026-09-17[23-24]_209.82, 4.66, 309.25_-0.00047, -0.99960, 0.02335, -0.01596_13.81 (0).png"
//         date[HH-MM]_x, y, z_qx, qy, qz, qw_<unknown> (n).png
const NUM: &str = r"(-?[0-9]+(?:\.[0-9]+)?)";
static SCREENSHOT_RE: Lazy<Regex> = Lazy::new(|| {
    re(&format!(r"^([0-9]{{4}})-([0-9]{{2}})-([0-9]{{2}})\[([0-9]{{2}})-([0-9]{{2}})\]_{NUM}, {NUM}, {NUM}_{NUM}, {NUM}, {NUM}, {NUM}_"))
});

/// V8 Math.hypot (scaling + Kahan summation), for an identical result down to the last digit
fn hypot(a: f64, b: f64) -> f64 {
    let (a, b) = (a.abs(), b.abs());
    if a.is_infinite() || b.is_infinite() {
        return f64::INFINITY;
    }
    if a.is_nan() || b.is_nan() {
        return f64::NAN;
    }
    let max = a.max(b);
    if max == 0.0 {
        return 0.0;
    }
    let (mut sum, mut comp) = (0.0f64, 0.0f64);
    for v in [a, b] {
        let n = v / max;
        let summand = n * n - comp;
        let prelim = sum + summand;
        comp = (prelim - sum) - summand;
        sum = prelim;
    }
    sum.sqrt() * max
}

/// parseScreenshotName(fileName) -> {fileName, takenAt, position, quaternion, forward, yaw} | null
pub fn parse_screenshot_name(file_name: &str) -> Option<Value> {
    let m = SCREENSHOT_RE.captures(file_name)?;
    let n: Vec<f64> = (6..=12).map(|i| js::str_to_number(&m[i])).collect();
    if n.iter().any(|v| !v.is_finite()) {
        return None;
    }
    let (x, y, z, qx, qy, qz, qw) = (n[0], n[1], n[2], n[3], n[4], n[5], n[6]);
    // Unity: Y is up. Forward vector = q * (0,0,1)
    let fx = 2.0 * (qx * qz + qw * qy);
    let fz = 1.0 - 2.0 * (qx * qx + qy * qy);
    let h = hypot(fx, fz);
    let len = if h == 0.0 || h.is_nan() { 1.0 } else { h };
    Some(json!({
        "fileName": file_name,
        "takenAt": format!("{}-{}-{} {}:{}", &m[1], &m[2], &m[3], &m[4], &m[5]),
        "position": { "x": num(x), "y": num(y), "z": num(z) },
        "quaternion": { "x": num(qx), "y": num(qy), "z": num(qz), "w": num(qw) },
        "forward": { "x": num(fx / len), "z": num(fz / len) },
        // Degrees from +Z toward +X in the game world (0..360)
        "yaw": num(((fx.atan2(fz) * 180.0) / std::f64::consts::PI + 360.0) % 360.0),
    }))
}

// Log line: "2026-12-03 18:35:52.140|1.3.5.1.48982|Info|application|message"
static LINE_RE: Lazy<Regex> = Lazy::new(|| {
    re(&format!(
        r"^\x{{FEFF}}?([0-9]{{4}}-[0-9]{{2}}-[0-9]{{2}} [0-9]{{2}}:[0-9]{{2}}:[0-9]{{2}}\.[0-9]{{3}})\|[^|]*\|[^|]*\|[^|]*\|({DOT}*)$"
    ))
});
fn line(l: &str) -> Option<(&str, &str)> {
    let c = LINE_RE.captures(l)?;
    Some((c.get(1)?.as_str(), c.get(2)?.as_str()))
}

// application log: "scene preset path:maps/customs_preset.bundle rcid:bigmap.scenespreset.asset"
static SCENE_RE: Lazy<Regex> = Lazy::new(|| re(&format!(r"scene preset path:(maps/([^{WS}]+?)\.bundle) rcid:([^{WS}.]+)")));
// Raid start/end: "GameStarted:…", "[Transit] Flag:None, RaidId:…, Count:0" / "[Transit] `<id>` Count:0", "GC mode switched to Enabled"
static GAME_STARTED_RE: Lazy<Regex> = Lazy::new(|| re(r"^GameStarted:"));
static TRANSIT_RE: Lazy<Regex> = Lazy::new(|| {
    re(&format!(
        r"^{}(?:{DOT}*{}([0-9a-fA-F]{{24}})|`([0-9a-fA-F]{{24}})`){DOT}*?{}([0-9]+)",
        ci(r"\[Transit\] "),
        ci("RaidId:"),
        ci("Count:")
    ))
});
static RAID_END_RE: Lazy<Regex> = Lazy::new(|| re(r"^GC mode switched to Enabled"));
// "MatchingCompleted:7.26 real:10.33 diff:3.06"
static MATCHING_RE: Lazy<Regex> = Lazy::new(|| re(r"^MatchingCompleted:([0-9.]+) real:([0-9.]+)"));
// "LocationLoaded:10.48 real:16.31 diff:5.83"
static LOADED_RE: Lazy<Regex> = Lazy::new(|| re(r"^LocationLoaded:([0-9.]+) real:([0-9.]+)"));
// "TRACE-NetworkGameCreate profileStatus: 'Profileid: …, Ip: …, Port: …, Location: bigmap, Sid: es-mdr02lgs021_…, shortId: MLYWS7'"
static NETGAME_RE: Lazy<Regex> = Lazy::new(|| re(&format!(r"^TRACE-NetworkGameCreate profileStatus: '({DOT}*)'")));
static KV_SPLIT: Lazy<Regex> = Lazy::new(|| re(&format!(r",[{WS}]*")));
static DC_RE: Lazy<Regex> = Lazy::new(|| re(r"^([a-zA-Z]{2})-([a-zA-Z]{3})"));
static IP_RE: Lazy<Regex> = Lazy::new(|| re(r"^[0-9]{1,3}(\.[0-9]{1,3}){3}$"));

/// "a: 1, b: 2" -> {a: "1", b: "2"} (the later identical key wins)
fn kv(s: &str) -> Vec<(String, String)> {
    let mut o: Vec<(String, String)> = Vec::new();
    for part in KV_SPLIT.split(s) {
        if let Some(i) = part.find(':') {
            if i > 0 {
                let k = js::trim(&part[..i]).to_string();
                let v = js::trim(&part[i + 1..]).to_string();
                match o.iter_mut().find(|(ok, _)| *ok == k) {
                    Some(e) => e.1 = v,
                    None => o.push((k, v)),
                }
            }
        }
    }
    o
}

fn or_null_num(x: f64) -> Value {
    if x == 0.0 || x.is_nan() {
        Value::Null
    } else {
        num(x)
    }
}
fn or_zero(x: f64) -> Value {
    if x.is_nan() {
        json!(0)
    } else {
        num(x)
    }
}

/// parseApplicationLog(text): raid-map, raid-start, raid-end, matched, loaded, server, raid-transit events
pub fn parse_application_log(text: &str) -> Vec<Value> {
    let mut events = Vec::new();
    for l in js::split_lines(text) {
        let Some((time, msg)) = line(l) else { continue };
        if let Some(sm) = SCENE_RE.captures(msg) {
            let name_id = &sm[3];
            events.push(json!({
                "kind": "raid-map",
                "time": time,
                "scene": &sm[1],
                "nameId": name_id,
                "guess": nameid_fallback(&name_id.to_lowercase()),
            }));
            continue;
        }
        if GAME_STARTED_RE.is_match(msg) {
            events.push(json!({ "kind": "raid-start", "time": time }));
        } else if RAID_END_RE.is_match(msg) {
            events.push(json!({ "kind": "raid-end", "time": time }));
        } else if let Some(m) = MATCHING_RE.captures(msg) {
            events.push(json!({ "kind": "matched", "time": time, "queueSec": or_zero(js::str_to_number(&m[2])) }));
        } else if let Some(m) = LOADED_RE.captures(msg) {
            events.push(json!({ "kind": "loaded", "time": time, "loadSec": or_zero(js::str_to_number(&m[2])) }));
        } else if let Some(m) = NETGAME_RE.captures(msg) {
            let o = kv(&m[1]);
            let get = |k: &str| o.iter().find(|(ok, _)| ok == k).map(|(_, v)| v.as_str());
            let nonempty = |k: &str| get(k).filter(|v| !v.is_empty());
            let sid = get("Sid").unwrap_or("");
            let dc = DC_RE.captures(sid);
            let ip = get("Ip").unwrap_or("");
            let dc_name = sid.split('_').next().unwrap_or("");
            events.push(json!({
                "kind": "server",
                "time": time,
                "ip": if IP_RE.is_match(ip) { Value::from(ip) } else { Value::Null },
                "port": match get("Port") { Some(p) => or_null_num(js::str_to_number(p)), None => Value::Null },
                "location": nonempty("Location"),
                "raidMode": nonempty("RaidMode"),
                "country": dc.as_ref().map(|d| d[1].to_uppercase()),
                "city": dc.as_ref().map(|d| d[2].to_lowercase()),
                "dc": if dc_name.is_empty() { Value::Null } else { Value::from(dc_name) },
                "shortId": nonempty("shortId"),
            }));
        } else if let Some(tm) = TRANSIT_RE.captures(msg) {
            let id = tm.get(1).or(tm.get(2)).map(|m| m.as_str().to_lowercase()).unwrap_or_default();
            events.push(json!({ "kind": "raid-transit", "time": time, "raidId": id, "count": num(js::str_to_number(&tm[3])) }));
        }
    }
    events
}

// network-connection log: "Connect (address: 212.102.48.246:17006)" and
// "Statistics (address: 212.102.48.246:17006, rtt: 81.125, lose: 0, sent: 257347, received: 130887)"
static NET_CONNECT_RE: Lazy<Regex> = Lazy::new(|| re(r"^Connect \(address: ([0-9.]+):([0-9]+)\)"));
static NET_STATS_RE: Lazy<Regex> =
    Lazy::new(|| re(r"^Statistics \(address: ([0-9.]+):([0-9]+), rtt: ([0-9.]+), lose: ([0-9]+), sent: ([0-9]+), received: ([0-9]+)\)"));

/// parseNetworkLog(text): net-connect, net-stats events
pub fn parse_network_log(text: &str) -> Vec<Value> {
    let mut events = Vec::new();
    for l in js::split_lines(text) {
        let Some((time, msg)) = line(l) else { continue };
        if let Some(c) = NET_CONNECT_RE.captures(msg) {
            events.push(json!({ "kind": "net-connect", "time": time, "ip": &c[1], "port": num(js::str_to_number(&c[2])) }));
            continue;
        }
        if let Some(s) = NET_STATS_RE.captures(msg) {
            let n = |i: usize| num(js::str_to_number(&s[i]));
            events.push(json!({
                "kind": "net-stats", "time": time, "ip": &s[1],
                "rtt": n(3), "lost": n(4), "sent": n(5), "received": n(6),
            }));
        }
    }
    events
}

// push-notifications: header line + multi-line JSON body.
// type 10 = quest started, 11 = failed, 12 = completed.
const FLEA_SOLD: &str = "5bdabfb886f7743e152e867e";
const FLEA_EXPIRED: &str = "5bdabfe486f7743e1665df6e";
fn currency(tpl: &str) -> Option<&'static str> {
    match tpl {
        "5449016a4bdc2d6f028b456f" => Some("RUB"),
        "5696686a4bdc2da3298b456a" => Some("USD"),
        "569668774bdc2da2298b4568" => Some("EUR"),
        _ => None,
    }
}
static GOT_RE: Lazy<Regex> = Lazy::new(|| re(r"Got notification \| ([A-Za-z0-9_]+)"));

fn is_num(v: Option<&Value>, n: f64) -> bool {
    v.and_then(Value::as_f64) == Some(n)
}

/// A notification body. Err = exception in JS (the block is skipped).
fn push_block(time: &str, json: &Value, events: &mut Vec<Value>) -> Result<(), ()> {
    let empty = Value::Object(Map::new());
    let msg = json.get("message").filter(|m| js::truthy(Some(m))).unwrap_or(&empty);
    let template_id = msg.get("templateId").and_then(Value::as_str);
    let tpl = template_id.map(|s| s.split(' ').next().unwrap_or("")).unwrap_or("");
    let data = msg.get("items").and_then(|i| i.get("data")).filter(|d| js::truthy(Some(d)));
    let mtype = msg.get("type");
    if is_num(mtype, 4.0) && (tpl == FLEA_SOLD || tpl == FLEA_EXPIRED) {
        let sd = msg.get("systemData").filter(|s| js::truthy(Some(s))).unwrap_or(&empty);
        let mut pay: Vec<(&'static str, f64)> = Vec::new();
        let items: &[Value] = match data {
            None => &[],
            Some(Value::Array(a)) => a,
            Some(Value::String(_)) => &[], // iterates over characters; none of them is money
            Some(_) => return Err(()),     // TypeError: not iterable
        };
        for it in items {
            if let Some(cur) = it.get("_tpl").and_then(Value::as_str).and_then(currency) {
                let mut n = js::to_number(it.get("upd").and_then(|u| u.get("StackObjectsCount")));
                if n.is_nan() {
                    n = 0.0;
                }
                match pay.iter_mut().find(|(c, _)| *c == cur) {
                    Some(e) => e.1 += n,
                    None => pay.push((cur, n)),
                }
            }
        }
        let sold = sd.get("soldItem").filter(|v| js::truthy(Some(v)));
        let item_id = match sold {
            Some(v) if tc_core::is_hex24(&js::to_string(v)) => v.clone(),
            _ => Value::Null,
        };
        events.push(json!({
            "kind": if tpl == FLEA_SOLD { "flea-sold" } else { "flea-expired" },
            "time": time,
            "itemId": item_id,
            "count": or_null_num(js::to_number(sd.get("itemCount"))),
            "buyer": sd.get("buyerNickname").and_then(Value::as_str).map(|s| js::slice_utf16(s, 40)),
            "pay": pay.into_iter().map(|(k, v)| (k.to_string(), num(v))).collect::<Map<_, _>>(),
        }));
    } else if is_num(mtype, 8.0) {
        // Insurance return (items attached)
        let mut ev = Map::new();
        ev.insert("kind".into(), "insurance".into());
        ev.insert("time".into(), time.into());
        match data {
            None => {
                ev.insert("items".into(), json!(0));
            }
            Some(Value::Array(a)) => {
                ev.insert("items".into(), json!(a.len()));
            }
            Some(Value::String(s)) => {
                ev.insert("items".into(), json!(js::len_utf16(s)));
            }
            Some(Value::Object(o)) => js::put(&mut ev, "items", o.get("length")),
            Some(_) => {}
        }
        let exp = msg.get("maxStorageTime").filter(|v| js::truthy(Some(v))).cloned().unwrap_or(Value::Null);
        ev.insert("expires".into(), exp);
        events.push(Value::Object(ev));
    }
    let status = match mtype.map(js::to_string).as_deref() {
        Some("10") => Some("started"),
        Some("11") => Some("failed"),
        Some("12") => Some("completed"),
        _ => None,
    };
    if let (Some(status), Some(t)) = (status, template_id) {
        let quest_id = t.split(' ').next().unwrap_or("");
        if tc_core::is_hex24(quest_id) {
            let mut ev = Map::new();
            ev.insert("kind".into(), "quest".into());
            ev.insert("time".into(), time.into());
            ev.insert("questId".into(), quest_id.into());
            ev.insert("status".into(), status.into());
            js::put(&mut ev, "msgType", mtype);
            js::put(&mut ev, "text", msg.get("text"));
            events.push(Value::Object(ev));
        }
    }
    Ok(())
}

/// parsePushLog(text): quest, flea-sold, flea-expired, insurance events
pub fn parse_push_log(text: &str) -> Vec<Value> {
    struct Cur<'a> {
        time: &'a str,
        kind: &'a str,
        body: Vec<&'a str>,
    }
    fn flush(current: &mut Option<Cur<'_>>, events: &mut Vec<Value>) {
        let Some(c) = current.take() else { return };
        let body = c.body.join("\n");
        let body = js::trim(&body);
        if c.kind == "ChatMessageReceived" && body.starts_with('{') {
            if let Ok(json) = serde_json::from_str::<Value>(body) {
                let _ = push_block(c.time, &json, events);
            }
        }
    }
    let mut events = Vec::new();
    let mut current: Option<Cur> = None;
    for l in js::split_lines(text) {
        if let Some((time, msg)) = line(l) {
            flush(&mut current, &mut events);
            if let Some(g) = GOT_RE.captures(msg) {
                current = Some(Cur { time, kind: g.get(1).map_or("", |m| m.as_str()), body: Vec::new() });
            }
        } else if let Some(c) = current.as_mut() {
            c.body.push(l);
        }
    }
    flush(&mut current, &mut events);
    events
}

// backend log: "…|backend|---> Request HTTPS, id [2]: URL: https://gw-pvp-season.escapefromtarkov.com/client/game/start."
// The server of the game/start request gives the game mode (the mode can change within a session).
static GAME_START_RE: Lazy<Regex> =
    Lazy::new(|| re(&format!(r"Request HTTPS{DOT}*URL: https://(gw-[a-z0-9-]+)\.escapefromtarkov\.com/client/game/start")));

/// parseBackendLog(text): {kind:'mode', time, mode, host} events
pub fn parse_backend_log(text: &str) -> Vec<Value> {
    let mut events = Vec::new();
    for l in js::split_lines(text) {
        let Some((time, msg)) = line(l) else { continue };
        let Some(gm) = GAME_START_RE.captures(msg) else { continue };
        let host = &gm[1];
        let mode = match host {
            "gw-pvp-season" => "pvp-season",
            "gw-pve" => "pve",
            "gw-pvp" => "regular",
            h if h.contains("pve") => "pve",
            h if h.contains("season") => "pvp-season",
            _ => "regular",
        };
        events.push(json!({ "kind": "mode", "time": time, "mode": mode, "host": host }));
    }
    events
}

/// Log nameId -> tarkov.dev normalizedName (fallback table when the API does not provide nameId)
pub const NAMEID_FALLBACK: [(&str, &str); 19] = [
    ("bigmap", "customs"),
    ("factory4_day", "factory"),
    ("factory4_night", "night-factory"),
    ("woods", "woods"),
    ("shoreline", "shoreline"),
    ("interchange", "interchange"),
    ("rezervbase", "reserve"),
    ("laboratory", "the-lab"),
    ("lighthouse", "lighthouse"),
    ("tarkovstreets", "streets-of-tarkov"),
    ("sandbox", "ground-zero"),
    ("sandbox_high", "ground-zero-21"),
    ("sandbox_start", "ground-zero-tutorial"),
    ("labyrinth", "the-labyrinth"),
    ("terminal", "terminal"),
    ("icebreaker", "icebreaker"),
    ("laboratory_dark", "the-lab-dark"),
    ("laboratory_event", "infected-lab"),
    ("factory_event", "infected-factory"),
];
/// `NAMEID_FALLBACK[key]` (the key must already be lowercase)
pub fn nameid_fallback(key: &str) -> Option<&'static str> {
    NAMEID_FALLBACK.iter().find(|(k, _)| *k == key).map(|(_, v)| *v)
}
