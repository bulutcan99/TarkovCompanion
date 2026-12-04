//! Game session (src/gamesession.js): derives queue time, server/region, connection quality,
//! flea sales, insurance returns and the raid timer from events coming from the logs. Fed only by the logs the game writes to disk.
//! Persistent summary: userData/session.json (on this computer; same format as JS).
use crate::js::{self, num};
use crate::parsers::nameid_fallback;
use parking_lot::Mutex;
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tc_core::Emit;

const MAX_QUEUE: usize = 300;
const MAX_FLEA: usize = 200;
const MAX_INSURANCE: usize = 50;
const SAVE_DELAY: Duration = Duration::from_millis(800);

/// `raidMinutes(map)`: the map's raid duration (minutes)
pub type RaidMinutes = Box<dyn Fn(&str) -> Option<f64> + Send + Sync>;

fn to_ms(v: Option<&Value>) -> f64 {
    if !js::truthy(v) {
        return f64::NAN;
    }
    js::date_parse(&js::to_string(v.unwrap()).replacen(' ', "T", 1))
}
fn now_ms() -> f64 {
    tc_core::now_ms() as f64
}
/// Number inside a Value (NaN if missing / not a number)
fn f(v: Option<&Value>) -> f64 {
    v.and_then(Value::as_f64).unwrap_or(f64::NAN)
}
fn map_of(name_id: Option<&Value>) -> Value {
    if !js::truthy(name_id) {
        return Value::Null;
    }
    let s = js::to_string(name_id.unwrap()).to_lowercase();
    match nameid_fallback(&s) {
        Some(m) => m.into(),
        None => s.into(),
    }
}
fn obj(pairs: &[(&str, Option<&Value>)]) -> Map<String, Value> {
    let mut m = Map::new();
    for (k, v) in pairs {
        js::put(&mut m, k, *v);
    }
    m
}

struct Inner {
    file: PathBuf,
    send: Emit,
    raid_minutes: RaidMinutes,
    st: Map<String, Value>,
    /// is the last element of st.queue a match whose map is not yet known (JS `pendingQueue`)
    pending: bool,
    seen: HashSet<String>,
    save_at: Option<Instant>,
    saver: bool,
}

/// createSession({ file, send, raidMinutes }). Clone is cheap (same session).
#[derive(Clone)]
pub struct Session {
    inner: Arc<Mutex<Inner>>,
}

impl Inner {
    fn arr(&mut self, k: &str) -> &mut Vec<Value> {
        let v = self.st.entry(k.to_string()).or_insert_with(|| json!([]));
        if !v.is_array() {
            *v = json!([]);
        }
        v.as_array_mut().unwrap()
    }
    fn pending_mut(&mut self) -> Option<&mut Map<String, Value>> {
        if !self.pending {
            return None;
        }
        self.arr("queue").last_mut().and_then(Value::as_object_mut)
    }
    fn snapshot(&self) -> String {
        let mut s = self.st.clone();
        s.insert("raid".into(), Value::Null);
        serde_json::to_string(&Value::Object(s)).unwrap_or_default()
    }
    fn write(&self) {
        let text = self.snapshot();
        let _ = (|| -> std::io::Result<()> {
            if let Some(d) = self.file.parent() {
                std::fs::create_dir_all(d)?;
            }
            let tmp = self.file.with_extension("tmp");
            std::fs::write(&tmp, text)?;
            std::fs::rename(&tmp, &self.file)
        })();
    }

    fn summary(&self) -> Value {
        let empty: Vec<Value> = Vec::new();
        let list = |k: &str| self.st.get(k).and_then(Value::as_array).unwrap_or(&empty);
        let queue = list("queue");
        let mut by_map: Map<String, Value> = Map::new();
        // n, total, last, lastAt
        let mut acc: Vec<(String, f64, f64, Value, f64)> = Vec::new();
        for q in queue {
            let m = q.get("map").filter(|m| js::truthy(Some(m))).map_or("?".to_string(), js::to_string);
            let i = match acc.iter().position(|b| b.0 == m) {
                Some(i) => i,
                None => {
                    acc.push((m, 0.0, 0.0, Value::Null, 0.0));
                    acc.len() - 1
                }
            };
            let b = &mut acc[i];
            b.1 += 1.0;
            b.2 += js::to_number(q.get("sec"));
            let at = js::to_number(q.get("at"));
            if at > b.4 {
                b.3 = q.get("sec").cloned().unwrap_or(Value::Null);
                b.4 = at;
            }
        }
        for (m, n, total, last, last_at) in acc {
            by_map.insert(
                m,
                json!({ "n": num(n), "total": num(total), "last": last, "lastAt": num(last_at), "avg": num(js::round(total / n)) }),
            );
        }
        let day_ago = now_ms() - 24.0 * 3600e3;
        let flea = list("flea");
        let flea_day: Vec<&Value> = flea
            .iter()
            .filter(|x| x.get("kind").and_then(Value::as_str) == Some("flea-sold") && js::to_number(x.get("at")) >= day_ago)
            .collect();
        let rub: f64 = flea_day
            .iter()
            .map(|x| x.get("pay").and_then(|p| p.get("RUB")).and_then(Value::as_f64).filter(|v| *v != 0.0 && !v.is_nan()).unwrap_or(0.0))
            .sum();
        let recent: Vec<Value> = flea.iter().rev().take(30).cloned().collect();
        let insurance: Vec<Value> = list("insurance").iter().rev().take(10).cloned().collect();
        let g = |k: &str| self.st.get(k).cloned().unwrap_or(Value::Null);
        json!({
            "lastQueue": queue.last().cloned().unwrap_or(Value::Null),
            "queueByMap": by_map,
            "server": g("server"),
            "net": g("net"),
            "raid": g("raid"),
            "flea": { "day": { "count": flea_day.len(), "rub": num(rub) }, "recent": recent },
            "insurance": insurance,
        })
    }
}

impl Session {
    /// `file` is read (if version is 1); changes are written to the same file with an 800 ms delay.
    pub fn new(file: impl Into<PathBuf>, send: Emit, raid_minutes: RaidMinutes) -> Self {
        let file = file.into();
        let mut st = match json!({
            "version": 1, "queue": [], "server": null, "net": null, "flea": [], "insurance": [], "raid": null,
        }) {
            Value::Object(m) => m,
            _ => unreachable!(),
        };
        // JS: JSON.parse(fs.readFileSync(file, 'utf8')) — a file with a BOM also errors in JSON.parse
        let loaded = std::fs::read_to_string(&file).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok());
        if let Some(Value::Object(j)) = loaded {
            if is_one(j.get("version")) {
                for (k, v) in j {
                    st.insert(k, v);
                }
                st.insert("raid".into(), Value::Null);
            }
        }
        Self {
            inner: Arc::new(Mutex::new(Inner {
                file,
                send,
                raid_minutes,
                st,
                pending: false,
                seen: HashSet::new(),
                save_at: None,
                saver: false,
            })),
        }
    }

    fn save(&self, inner: &mut Inner) {
        inner.save_at = Some(Instant::now() + SAVE_DELAY);
        if inner.saver {
            return;
        }
        inner.saver = true;
        let arc = self.inner.clone();
        std::thread::spawn(move || loop {
            let at = arc.lock().save_at;
            let now = Instant::now();
            match at {
                Some(t) if t > now => std::thread::sleep(t - now),
                _ => {
                    let mut g = arc.lock();
                    if g.save_at.is_some_and(|t| t > Instant::now()) {
                        continue;
                    }
                    if g.save_at.take().is_some() {
                        g.write();
                    }
                    g.saver = false;
                    break;
                }
            }
        });
    }

    /// Writes the pending record immediately (on app shutdown).
    pub fn flush(&self) {
        let mut g = self.inner.lock();
        if g.save_at.take().is_some() {
            g.write();
        }
    }

    /// ev: parsers events. If live=true, an immediate notification goes to the UI ('game-event', 'session').
    pub fn ingest(&self, ev: &Value, live: bool, mode: Option<&str>) {
        let mut sends: Vec<(&'static str, Value)> = Vec::new();
        let send = {
            let mut g = self.inner.lock();
            let inner = &mut *g;
            if !js::truthy(ev.get("kind")) {
                return;
            }
            // do not count the same event twice (if the log is re-read)
            let k = format!(
                "{}|{}|{}|{}|{}",
                js::template(ev.get("kind")),
                js::template(ev.get("time")),
                ev.get("ip").filter(|v| js::truthy(Some(v))).map(js::to_string).unwrap_or_default(),
                ev.get("itemId").filter(|v| js::truthy(Some(v))).map(js::to_string).unwrap_or_default(),
                ev.get("queueSec").filter(|v| !v.is_null()).map(js::to_string).unwrap_or_default(),
            );
            if !inner.seen.insert(k) {
                return;
            }
            let at = to_ms(ev.get("time"));
            let at_v = num(at);
            let mut notify: Option<Map<String, Value>> = None;
            let mut save = false;
            let kind = ev.get("kind").and_then(Value::as_str).unwrap_or("");
            match kind {
                "matched" => 'm: {
                    let qs = js::to_number(ev.get("queueSec"));
                    if qs.is_nan() || qs <= 0.0 {
                        break 'm; // PvE local raid: no queue
                    }
                    if inner.arr("queue").iter().any(|q| q.get("at").and_then(Value::as_f64) == Some(at)) {
                        break 'm;
                    }
                    let sec = num(js::round(qs));
                    let mode = mode.filter(|m| !m.is_empty()).map_or(Value::Null, Value::from);
                    let q = json!({ "at": at_v, "sec": sec, "map": null, "mode": mode, "dc": null });
                    let queue = inner.arr("queue");
                    queue.push(q);
                    if queue.len() > MAX_QUEUE {
                        let n = queue.len() - MAX_QUEUE;
                        queue.drain(..n);
                    }
                    inner.pending = true;
                    notify = Some(obj(&[("kind", Some(&"matched".into())), ("sec", Some(&sec))]));
                    save = true;
                }
                "server" => {
                    let map = map_of(ev.get("location"));
                    let server = obj(&[
                        ("at", Some(&at_v)),
                        ("ip", ev.get("ip")),
                        ("dc", ev.get("dc")),
                        ("country", ev.get("country")),
                        ("city", ev.get("city")),
                        ("map", Some(&map)),
                        ("shortId", ev.get("shortId")),
                    ]);
                    if let Some(p) = inner.pending_mut() {
                        if at - f(p.get("at")) < 5.0 * 60e3 {
                            p.insert("map".into(), map.clone());
                            js::put(p, "dc", ev.get("dc"));
                        }
                    }
                    let mut n = obj(&[("kind", Some(&"server".into()))]);
                    n.extend(server.clone());
                    inner.st.insert("server".into(), Value::Object(server));
                    notify = Some(n);
                    save = true;
                }
                "raid-map" => {
                    let map = match ev.get("guess") {
                        g if js::truthy(g) => g.cloned().unwrap_or(Value::Null),
                        _ => map_of(ev.get("nameId")),
                    };
                    if let Some(p) = inner.pending_mut() {
                        if !js::truthy(p.get("map")) && at - f(p.get("at")) < 10.0 * 60e3 {
                            p.insert("map".into(), map.clone());
                        }
                    }
                    inner.st.insert("raid".into(), json!({ "map": map, "startAt": null, "endAt": null, "minutes": null }));
                    // map is loading: for the kit reminder
                    notify = Some(obj(&[("kind", Some(&"raid-loading".into())), ("map", Some(&map))]));
                }
                "raid-start" => {
                    let field = |k: &str, f: &str| inner.st.get(k).and_then(|r| r.get(f)).filter(|v| js::truthy(Some(v))).cloned();
                    let map = field("raid", "map").or_else(|| field("server", "map")).unwrap_or(Value::Null);
                    let minutes = if js::truthy(Some(&map)) {
                        (inner.raid_minutes)(&js::to_string(&map)).filter(|m| *m != 0.0 && !m.is_nan())
                    } else {
                        None
                    };
                    let end_at = minutes.map_or(Value::Null, |m| num(at + m * 60e3));
                    let raid = json!({ "map": map, "startAt": at_v, "minutes": minutes.map_or(Value::Null, num), "endAt": end_at });
                    inner.pending = false;
                    let mut n = obj(&[("kind", Some(&"raid-start".into()))]);
                    n.extend(raid.as_object().cloned().unwrap_or_default());
                    inner.st.insert("raid".into(), raid);
                    notify = Some(n);
                }
                "raid-end" => {
                    if let Some(r) = inner.st.get("raid").filter(|r| js::truthy(Some(r))) {
                        notify = Some(obj(&[("kind", Some(&"raid-end".into())), ("map", r.get("map")), ("startAt", r.get("startAt"))]));
                    }
                    inner.st.insert("raid".into(), Value::Null);
                }
                "net-stats" => {
                    let rtt = num(js::round(js::to_number(ev.get("rtt"))));
                    let net = obj(&[("at", Some(&at_v)), ("rtt", Some(&rtt)), ("lost", ev.get("lost")), ("ip", ev.get("ip"))]);
                    let mut n = obj(&[("kind", Some(&"net".into()))]);
                    n.extend(net.clone());
                    inner.st.insert("net".into(), Value::Object(net));
                    notify = Some(n);
                    save = true;
                }
                "flea-sold" | "flea-expired" => {
                    let pay = ev.get("pay").filter(|p| js::truthy(Some(p))).cloned().unwrap_or_else(|| json!({}));
                    let kind_v = Value::from(kind);
                    let entry = obj(&[
                        ("at", Some(&at_v)),
                        ("kind", Some(&kind_v)),
                        ("itemId", ev.get("itemId")),
                        ("count", ev.get("count")),
                        ("pay", Some(&pay)),
                    ]);
                    let flea = inner.arr("flea");
                    flea.push(Value::Object(entry));
                    if flea.len() > MAX_FLEA {
                        let n = flea.len() - MAX_FLEA;
                        flea.drain(..n);
                    }
                    notify = Some(obj(&[
                        ("kind", Some(&kind_v)),
                        ("itemId", ev.get("itemId")),
                        ("count", ev.get("count")),
                        ("pay", Some(&pay)),
                    ]));
                    save = true;
                }
                "insurance" => {
                    let entry = obj(&[("at", Some(&at_v)), ("items", ev.get("items")), ("expires", ev.get("expires"))]);
                    let ins = inner.arr("insurance");
                    ins.push(Value::Object(entry));
                    if ins.len() > MAX_INSURANCE {
                        let n = ins.len() - MAX_INSURANCE;
                        ins.drain(..n);
                    }
                    notify = Some(obj(&[("kind", Some(&"insurance".into())), ("items", ev.get("items"))]));
                    save = true;
                }
                _ => return,
            }
            if save {
                self.save(inner);
            }
            // Old log lines (backward read at startup) produce no notification; neither do events older than 2 min.
            if live {
                if let Some(mut n) = notify {
                    if now_ms() - at < 2.0 * 60e3 {
                        n.insert("at".into(), at_v);
                        sends.push(("game-event", Value::Object(n)));
                    }
                }
                sends.push(("session", inner.summary()));
            }
            inner.send.clone()
        };
        for (ch, p) in sends {
            send(ch, p);
        }
    }

    /// Summary for the UI ('session:get')
    pub fn summary(&self) -> Value {
        self.inner.lock().summary()
    }
}

fn is_one(v: Option<&Value>) -> bool {
    v.and_then(Value::as_f64) == Some(1.0)
}
