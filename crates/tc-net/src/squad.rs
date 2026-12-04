//! Squad: NO external server. One squad member "hosts" (this app opens a small HTTP server),
//! the others join with its code. Works on a home network or over free VPNs (Radmin/ZeroTier/Tailscale).
//! Shared: nickname, color, map, position, heading, (optionally) needed items and quest objectives.
//! Does not touch the game. The wire protocol is identical to src/squad.js (interoperates with the old Electron version):
//!   GET  /squad/<token32>/events  → text/event-stream, `data: {"members":[...]}\n\n`, a `: ping` every 20 s
//!   POST /squad/<token32>/update  → member JSON, 204 (accepted) / 400 (invalid) / 404 (wrong key)
//!   Code: `TYS1-<host>-<port>-<token32>`
use crate::net::{self, Body};
use bytes::Bytes;
use http_body_util::BodyExt;
use hyper::{Method, Request, Response, StatusCode};
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use regex::Regex;
use serde_json::{json, Map, Value};
use std::sync::Arc;
use std::time::Duration;
use tc_core::{now_ms, T};
use tokio::sync::{mpsc, watch};
use tokio::task::JoinHandle;

pub const MAX_MEMBERS: usize = 10;
const STALE_MS: i64 = 3 * 60 * 1000;
pub const COLORS: [&str; 10] =
    ["#4fc3f7", "#f06292", "#aed581", "#ffb74d", "#ba68c8", "#4db6ac", "#e57373", "#fff176", "#90a4ae", "#7986cb"];
const BEAT: Duration = Duration::from_secs(20);

pub type GetSelf = Arc<dyn Fn() -> Value + Send + Sync>;
pub type OnChange = Arc<dyn Fn(Value) + Send + Sync>;

/// Addresses given in the squad code (squad.js `lanAddresses`): VPN and home network addresses first.
pub fn lan_addresses() -> Vec<Value> {
    static VPN: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)radmin|zerotier|tailscale|hamachi|wireguard").unwrap());
    static VIRT: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)vethernet|virtualbox|vmware|hyper-v|wsl").unwrap());
    let mut out: Vec<(i32, Value)> = net::ipv4_addrs()
        .into_iter()
        .map(|a| {
            let vpn = VPN.is_match(&a.name);
            let score =
                if vpn { 3 } else { 0 } + if net::is_private(&a.address) { 2 } else { 0 } + if VIRT.is_match(&a.name) { -4 } else { 0 };
            (score, json!({ "address": a.address, "name": a.name, "vpn": vpn, "score": score }))
        })
        .collect();
    out.sort_by_key(|x| std::cmp::Reverse(x.0)); // stable sort, like JS
    out.into_iter().map(|(_, v)| v).collect()
}

// ---------- JS type conversions (the behaviour of cleanMember is preserved exactly) ----------
/// JS `+v`; None = undefined
fn to_number(v: Option<&Value>) -> f64 {
    match v {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(b)) => *b as i32 as f64,
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) => {
            let t = s.trim();
            if t.is_empty() {
                0.0
            } else if t.chars().all(|c| c.is_ascii_digit() || "+-.eE".contains(c)) {
                t.parse().unwrap_or(f64::NAN)
            } else {
                f64::NAN
            }
        }
        Some(Value::Array(a)) if a.is_empty() => 0.0,
        Some(Value::Array(a)) if a.len() == 1 => match &a[0] {
            Value::Array(_) | Value::Object(_) => f64::NAN,
            Value::Null => 0.0,
            x => to_number(Some(&Value::String(js_string(x)))),
        },
        Some(_) => f64::NAN,
    }
}
/// JS `num(v)`: finite number or null
fn num(v: Option<&Value>) -> Option<f64> {
    let n = to_number(v);
    n.is_finite().then_some(n)
}
/// Write a number like JSON.stringify (10, not 10.0)
fn jnum(n: f64) -> Value {
    if n.fract() == 0.0 && n.abs() < 9_007_199_254_740_992.0 {
        Value::from(n as i64)
    } else {
        serde_json::Number::from_f64(n).map(Value::Number).unwrap_or(Value::Null)
    }
}
fn jopt(n: Option<f64>) -> Value {
    n.map(jnum).unwrap_or(Value::Null)
}
fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}
fn js_string(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => match n.as_f64() {
            Some(f) if f.fract() == 0.0 && f.abs() < 1e21 => format!("{}", f as i64),
            Some(f) => f.to_string(),
            None => n.to_string(),
        },
        Value::Bool(b) => b.to_string(),
        Value::Null => "null".into(),
        Value::Array(a) => a.iter().map(|x| if x.is_null() { String::new() } else { js_string(x) }).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}
/// `regex.test(x || '')`: only strings (and numbers) are tested
fn str_of(v: Option<&Value>) -> String {
    match v {
        Some(x) if truthy(Some(x)) => js_string(x),
        _ => String::new(),
    }
}
/// `slice(0, n)` by UTF-16 units
fn slice16(s: &str, n: usize) -> String {
    let mut used = 0;
    let mut out = String::new();
    for c in s.chars() {
        used += c.len_utf16();
        if used > n {
            break;
        }
        out.push(c);
    }
    out
}

static RE_ID16: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[0-9a-f]{16}$").unwrap());
static RE_COLOR: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^#[0-9a-f]{6}$").unwrap());
static RE_MAP: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[a-z0-9-]{2,40}$").unwrap());
static RE_HEX24: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[0-9a-f]{24}$").unwrap());
static RE_ID: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[0-9a-zA-Z_-]{6,40}$").unwrap());

/// Cleans incoming member data (used by both server and client). squad.js `cleanMember`.
pub fn clean_member(m: &Value) -> Option<Value> {
    let o = m.as_object()?;
    let id = str_of(o.get("id"));
    if !RE_ID16.is_match(&id) {
        return None;
    }
    let pos = o.get("pos").filter(|p| truthy(Some(p))).and_then(|p| {
        let (x, z) = (num(p.get("x")), num(p.get("z")));
        match (x, z) {
            (Some(x), Some(z)) => Some(json!({ "x": jnum(x), "y": jnum(num(p.get("y")).unwrap_or(0.0)), "z": jnum(z) })),
            _ => None,
        }
    });
    let name_src = match o.get("name") {
        v if truthy(v) => js_string(v.unwrap()),
        _ => "Oyuncu".to_string(),
    };
    let name: String = name_src.chars().filter(|c| *c != '<' && *c != '>').collect();
    let color = str_of(o.get("color"));
    let map = str_of(o.get("map"));
    let needs = match o.get("needs") {
        Some(Value::Array(a)) => Value::Array(
            a.iter()
                .filter(|n| {
                    let id = str_of(n.get("id"));
                    let cnt = n.get("n").and_then(|x| x.as_f64());
                    RE_HEX24.is_match(&id) && cnt.is_some_and(|c| c.fract() == 0.0 && c > 0.0 && c < 10000.0)
                })
                .take(400)
                .map(|n| json!({ "id": str_of(n.get("id")), "n": jnum(n.get("n").and_then(|x| x.as_f64()).unwrap_or(0.0)), "fir": truthy(n.get("fir")) }))
                .collect(),
        ),
        _ => Value::Null,
    };
    let quests = match o.get("quests") {
        Some(Value::Array(a)) => Value::Array(
            a.iter()
                .filter(|q| RE_ID.is_match(&str_of(q.get("id"))) && q.get("left").is_some_and(Value::is_array))
                .take(80)
                .map(|q| {
                    let left: Vec<Value> = q
                        .get("left")
                        .and_then(Value::as_array)
                        .map_or(&[][..], |v| v.as_slice())
                        .iter()
                        .filter(|x| RE_ID.is_match(&str_of(Some(x))))
                        .take(30)
                        .cloned()
                        .collect();
                    json!({ "id": q.get("id").cloned().unwrap_or(Value::Null), "left": left })
                })
                .collect(),
        ),
        _ => Value::Null,
    };
    Some(json!({
        "id": id,
        "name": slice16(&name, 24),
        "color": if RE_COLOR.is_match(&color) { Value::String(color) } else { Value::Null },
        "map": if RE_MAP.is_match(&map) { Value::String(map) } else { Value::Null },
        "pos": pos.unwrap_or(Value::Null),
        "yaw": jopt(num(o.get("yaw"))),
        "posAt": jopt(num(o.get("posAt"))),
        "needs": needs,
        "quests": quests,
    }))
}

/// Decodes the code: `TYS1-<host>-<port>-<token32>`
pub fn parse_code(code: &str) -> Option<(String, u16, String)> {
    static RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^TYS1-([0-9a-z.:-]+?)-(\d{2,5})-([0-9a-f]{32})$").unwrap());
    let c = RE.captures(code.trim())?;
    let port: u32 = c[2].parse().ok()?;
    Some((c[1].to_string(), u16::try_from(port).ok()?, c[3].to_lowercase()))
}

#[derive(Clone)]
struct JoinInfo {
    host: String,
    port: u16,
    token: String,
}
impl JoinInfo {
    fn url(&self, what: &str) -> String {
        let h = if self.host.contains(':') { format!("[{}]", self.host) } else { self.host.clone() };
        format!("http://{h}:{}/squad/{}/{what}", self.port, self.token)
    }
}

struct St {
    role: &'static str,
    token: Option<String>,
    port: Option<u16>,
    error: Option<String>,
    /// id → member (JSON object, including `seen`; also sent over the wire, as in JS)
    members: Vec<Map<String, Value>>,
    sse: Vec<mpsc::UnboundedSender<Bytes>>,
    shutdown: Option<watch::Sender<bool>>,
    tasks: Vec<JoinHandle<()>>,
    join: Option<JoinInfo>,
    connected: bool,
    session: u64,
}

struct Shared {
    self_id: String,
    get_self: GetSelf,
    on_change: Option<OnChange>,
    http: reqwest::Client,
    st: Mutex<St>,
}

/// LAN squad. Created with `create_squad`; leaves the squad when dropped.
pub struct Squad {
    sh: Arc<Shared>,
}

/// squad.js `createSquad({ getSelf, onChange })`
pub fn create_squad(get_self: impl Fn() -> Value + Send + Sync + 'static, on_change: impl Fn(Value) + Send + Sync + 'static) -> Squad {
    Squad {
        sh: Arc::new(Shared {
            self_id: tc_core::rand_hex(8),
            get_self: Arc::new(get_self),
            on_change: Some(Arc::new(on_change)),
            http: reqwest::Client::builder().connect_timeout(Duration::from_secs(10)).no_proxy().build().expect("http"),
            st: Mutex::new(St {
                role: "off",
                token: None,
                port: None,
                error: None,
                members: Vec::new(),
                sse: Vec::new(),
                shutdown: None,
                tasks: Vec::new(),
                join: None,
                connected: false,
                session: 0,
            }),
        }),
    }
}

fn seen(m: &Map<String, Value>) -> i64 {
    m.get("seen").and_then(Value::as_i64).unwrap_or(0)
}
fn live(st: &St) -> Vec<&Map<String, Value>> {
    let now = now_ms();
    st.members.iter().filter(|m| now - seen(m) < STALE_MS).collect()
}
fn sse_payload(st: &St) -> Bytes {
    let list: Vec<&Map<String, Value>> = live(st);
    Bytes::from(format!("data: {}\n\n", json!({ "members": list })))
}
fn upsert(st: &mut St, m: Option<Value>) -> bool {
    let Some(Value::Object(m)) = m else { return false };
    let id = m.get("id").and_then(Value::as_str).unwrap_or("").to_string();
    let idx = st.members.iter().position(|x| x.get("id").and_then(Value::as_str) == Some(id.as_str()));
    if idx.is_none() && live(st).len() >= MAX_MEMBERS {
        return false;
    }
    let prev = idx.map(|i| st.members[i].clone());
    let used: Vec<String> = live(st).iter().filter_map(|x| x.get("color").and_then(Value::as_str).map(String::from)).collect();
    let pick = |k: &str| -> Value {
        match m.get(k) {
            Some(v) if !v.is_null() => v.clone(),
            _ => prev.as_ref().and_then(|p| p.get(k)).cloned().unwrap_or(Value::Null),
        }
    };
    let color = match (m.get("color"), prev.as_ref().and_then(|p| p.get("color"))) {
        (Some(c), _) if truthy(Some(c)) => c.clone(),
        (_, Some(c)) if truthy(Some(c)) => c.clone(),
        _ => Value::String(COLORS.iter().find(|c| !used.iter().any(|u| u == *c)).unwrap_or(&COLORS[0]).to_string()),
    };
    let (needs, quests) = (pick("needs"), pick("quests"));
    // { ...prev, ...m, color, needs, quests, seen }
    let mut out = prev.clone().unwrap_or_default();
    for (k, v) in m {
        out.insert(k, v);
    }
    out.insert("color".into(), color);
    out.insert("needs".into(), needs);
    out.insert("quests".into(), quests);
    out.insert("seen".into(), Value::from(now_ms()));
    match idx {
        Some(i) => st.members[i] = out,
        None => st.members.push(out),
    }
    true
}

impl Shared {
    fn self_member(&self) -> Option<Value> {
        let mut m = Map::new();
        m.insert("id".into(), Value::String(self.self_id.clone()));
        if let Value::Object(o) = (self.get_self)() {
            for (k, v) in o {
                if k != "id" {
                    m.insert(k, v);
                }
            }
        }
        clean_member(&Value::Object(m))
    }
    fn emit(&self) {
        if let Some(cb) = &self.on_change {
            cb(self.state());
        }
    }
    fn state(&self) -> Value {
        let st = self.st.lock();
        let codes: Vec<Value> = if st.role == "host" {
            let port = st.port.unwrap_or(0);
            let token = st.token.clone().unwrap_or_default();
            lan_addresses()
                .into_iter()
                .map(|a| json!({ "code": format!("TYS1-{}-{}-{}", a["address"].as_str().unwrap_or(""), port, token), "name": a["name"], "vpn": a["vpn"] }))
                .collect()
        } else {
            Vec::new()
        };
        let members: Vec<Value> = live(&st)
            .into_iter()
            .map(|m| {
                let mut m = m.clone();
                m.remove("seen");
                Value::Object(m)
            })
            .collect();
        json!({
            "role": st.role,
            "selfId": self.self_id,
            "port": st.port,
            "codes": codes,
            "connected": st.role == "host" || st.connected,
            "error": st.error,
            "members": members,
            "max": MAX_MEMBERS,
        })
    }
    fn broadcast(&self) {
        {
            let mut st = self.st.lock();
            let p = sse_payload(&st);
            st.sse.retain(|tx| tx.send(p.clone()).is_ok());
        }
        self.emit();
    }
    fn leave(&self) {
        {
            let mut st = self.st.lock();
            for t in st.tasks.drain(..) {
                t.abort();
            }
            st.sse.clear(); // streams end (res.end)
            st.shutdown = None; // the server shuts down
            st.join = None;
            st.connected = false;
            st.role = "off";
            st.members.clear();
            st.session += 1;
        }
        self.emit();
    }
    fn post(self: &Arc<Self>, m: Option<Value>) {
        let Some(m) = m else { return };
        let Some(info) = self.st.lock().join.clone() else { return };
        let http = self.http.clone();
        net::rt().spawn(async move {
            let _ = http
                .post(info.url("update"))
                .header("Content-Type", "application/json")
                .body(m.to_string())
                .timeout(Duration::from_secs(8))
                .send()
                .await;
        });
    }

    // ---------- host ----------
    async fn handle(self: Arc<Self>, req: Request<hyper::body::Incoming>) -> anyhow::Result<Response<Body>> {
        let resp = |code: u16, body: Body| -> Response<Body> {
            Response::builder()
                .status(StatusCode::from_u16(code).unwrap())
                .header("Cache-Control", "no-store")
                .header("X-Content-Type-Options", "nosniff")
                .body(body)
                .unwrap()
        };
        static RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^/squad/([0-9a-f]{32})/(update|events)$").unwrap());
        let path = req.uri().path().to_string();
        let caps = RE.captures(&path);
        let ok_token = {
            let st = self.st.lock();
            match (&caps, &st.token) {
                (Some(c), Some(t)) => net::safe_eq(&c[1], t),
                _ => false,
            }
        };
        let Some(caps) = caps.filter(|_| ok_token) else { return Ok(resp(404, Body::empty())) };
        let action = caps[2].to_string();
        if action == "events" && req.method() == Method::GET {
            let mut st = self.st.lock();
            st.sse.retain(|tx| !tx.is_closed());
            if st.sse.len() >= MAX_MEMBERS * 2 {
                return Ok(resp(429, Body::empty()));
            }
            let (body, tx) = Body::stream(sse_payload(&st));
            st.sse.push(tx);
            let mut r = resp(200, body);
            r.headers_mut().insert("Content-Type", "text/event-stream".parse().unwrap());
            r.headers_mut().insert("Connection", "keep-alive".parse().unwrap());
            return Ok(r);
        }
        if action == "update" && req.method() == Method::POST {
            // if larger than 128 KB the connection is dropped (JS: req.destroy())
            let body =
                http_body_util::Limited::new(req.into_body(), 128 * 1024).collect().await.map_err(|e| anyhow::anyhow!("{e}"))?.to_bytes();
            let ok = match serde_json::from_slice::<Value>(&body) {
                Ok(v) => upsert(&mut self.st.lock(), clean_member(&v)),
                Err(_) => false,
            };
            if ok {
                self.broadcast();
            }
            return Ok(resp(if ok { 204 } else { 400 }, Body::empty()));
        }
        Ok(resp(405, Body::empty()))
    }

    fn host(self: &Arc<Self>, base_port: u16) -> Value {
        self.leave();
        let rt = net::rt();
        {
            let mut st = self.st.lock();
            st.token = Some(tc_core::rand_hex(16));
            st.members.clear();
        }
        let (listener, port) = match net::bind(base_port, 11) {
            Ok(x) => x,
            Err((_, e)) => {
                self.st.lock().error = Some(e.to_string());
                return self.state();
            }
        };
        let (tx, rx) = watch::channel(false);
        let me = self.clone();
        let handler: net::Handler = Arc::new(move |req| Box::pin(me.clone().handle(req)));
        {
            let _g = rt.enter();
            net::serve(&rt, listener, handler, rx);
        }
        let me_self = self.self_member();
        {
            let mut st = self.st.lock();
            st.shutdown = Some(tx);
            st.port = Some(port);
            st.role = "host";
            st.error = None;
            upsert(&mut st, me_self);
        }
        let weak = Arc::downgrade(self);
        let beat = rt.spawn(async move {
            let mut iv = tokio::time::interval(BEAT);
            iv.tick().await;
            loop {
                iv.tick().await;
                let Some(me) = weak.upgrade() else { return };
                let m = me.self_member();
                {
                    let mut st = me.st.lock();
                    upsert(&mut st, m);
                    let ping = Bytes::from_static(b": ping\n\n");
                    st.sse.retain(|tx| tx.send(ping.clone()).is_ok());
                }
                me.broadcast();
            }
        });
        self.st.lock().tasks.push(beat);
        self.emit();
        self.state()
    }

    // ---------- member (joiner) ----------
    fn join(self: &Arc<Self>, code: &str) -> Value {
        let Some((host, port, token)) = parse_code(code) else {
            let mut s = self.state();
            s["error"] = Value::String(T!("Kod biçimi yanlış (TYS1-… ile başlamalı)"));
            return s;
        };
        self.leave();
        let rt = net::rt();
        let session = {
            let mut st = self.st.lock();
            st.join = Some(JoinInfo { host, port, token });
            st.role = "member";
            st.session
        };
        let me = Arc::downgrade(self);
        let stream = rt.spawn(async move {
            loop {
                let Some(sh) = me.upgrade() else { return };
                if !sh.stream_once(session).await {
                    return;
                }
                drop(sh);
                tokio::time::sleep(Duration::from_secs(5)).await;
            }
        });
        let me = Arc::downgrade(self);
        let beat = rt.spawn(async move {
            let mut iv = tokio::time::interval(BEAT);
            iv.tick().await;
            loop {
                iv.tick().await;
                let Some(sh) = me.upgrade() else { return };
                let m = sh.self_member();
                sh.post(m);
            }
        });
        {
            let mut st = self.st.lock();
            st.tasks.push(stream);
            st.tasks.push(beat);
        }
        self.emit();
        self.state()
    }

    /// One connection attempt + stream. true: retry after 5 s.
    async fn stream_once(self: &Arc<Self>, session: u64) -> bool {
        let info = {
            let st = self.st.lock();
            if st.session != session {
                return false;
            }
            match st.join.clone() {
                Some(i) => i,
                None => return false,
            }
        };
        let set = |connected: bool, error: Option<String>| -> bool {
            let mut st = self.st.lock();
            if st.session != session {
                return false;
            }
            st.connected = connected;
            st.error = error;
            true
        };
        let res = tokio::time::timeout(Duration::from_secs(10), self.http.get(info.url("events")).send()).await;
        let mut res = match res {
            Err(_) => {
                if set(false, Some(T!("Bağlanılamadı: {err}", err = T!("zaman aşımı")))) {
                    self.emit();
                }
                return true;
            }
            Ok(Err(e)) => {
                if set(false, Some(T!("Bağlanılamadı: {err}", err = err_msg(&e)))) {
                    self.emit();
                }
                return true;
            }
            Ok(Ok(r)) => r,
        };
        let status = res.status().as_u16();
        if status != 200 {
            let msg = if status == 404 {
                T!("Kod geçersiz (ekip kapanmış ya da yeni kod alınmış)")
            } else {
                T!("Bağlanılamadı (HTTP {status})", status = status)
            };
            if set(false, Some(msg)) {
                self.emit();
            }
            return false; // like JS: does not retry
        }
        if !set(true, None) {
            return false;
        }
        self.post(self.self_member());
        let mut buf: Vec<u8> = Vec::new();
        let err = loop {
            match res.chunk().await {
                Ok(Some(c)) => {
                    buf.extend_from_slice(&c);
                    if buf.len() > 2 * 1024 * 1024 {
                        buf.clear();
                    }
                    while let Some(i) = buf.windows(2).position(|w| w == b"\n\n") {
                        let chunk = String::from_utf8_lossy(&buf[..i]).into_owned();
                        buf.drain(..i + 2);
                        let Some(line) = chunk.split('\n').find(|l| l.starts_with("data: ")) else { continue };
                        let Ok(d) = serde_json::from_str::<Value>(&line[6..]) else { continue };
                        let mut list: Vec<Map<String, Value>> = Vec::new();
                        let arr = d.get("members").and_then(Value::as_array).map_or(&[][..], |v| v.as_slice());
                        for (k, x) in arr.iter().take(MAX_MEMBERS).enumerate() {
                            let Some(Value::Object(mut m)) = clean_member(x) else { continue };
                            if !truthy(m.get("color")) {
                                m.insert("color".into(), Value::String(COLORS[k % COLORS.len()].into()));
                            }
                            m.insert("seen".into(), Value::from(now_ms()));
                            match list.iter().position(|y| y.get("id") == m.get("id")) {
                                Some(p) => list[p] = m,
                                None => list.push(m),
                            }
                        }
                        {
                            let mut st = self.st.lock();
                            if st.session != session {
                                return false;
                            }
                            st.members = list;
                        }
                        self.emit();
                    }
                }
                Ok(None) => break None,
                Err(e) => break Some(T!("Bağlanılamadı: {err}", err = err_msg(&e))),
            }
        };
        let keep_err = { self.st.lock().error.clone() };
        if set(false, err.or(keep_err)) {
            self.emit();
            return true;
        }
        false
    }
}

/// The innermost (most descriptive) cause of a reqwest error
fn err_msg(e: &reqwest::Error) -> String {
    let mut s: &dyn std::error::Error = e;
    while let Some(n) = s.source() {
        s = n;
    }
    s.to_string()
}

impl Squad {
    /// Host: finds a free port starting at `base_port` (at most 11 attempts), listens on 0.0.0.0.
    pub fn host(&self, base_port: u16) -> Value {
        self.sh.host(base_port)
    }
    /// Join with a code. If the code format is wrong, returns a state with `error` set (internal state unchanged).
    pub fn join(&self, code: &str) -> Value {
        self.sh.join(code)
    }
    pub fn leave(&self) {
        self.sh.leave()
    }
    /// Your own info changed: if host, broadcast; if joiner, send.
    pub fn update(&self) {
        let role = self.sh.st.lock().role;
        if role == "host" {
            let m = self.sh.self_member();
            upsert(&mut self.sh.st.lock(), m);
            self.sh.broadcast();
        } else if role == "member" {
            self.sh.post(self.sh.self_member());
        }
    }
    /// `{role, selfId, port, codes:[{code,name,vpn}], connected, error, members, max}`
    pub fn state(&self) -> Value {
        self.sh.state()
    }
    #[cfg(test)]
    fn token(&self) -> Option<String> {
        self.sh.st.lock().token.clone()
    }
}
impl Drop for Squad {
    fn drop(&mut self) {
        let mut st = self.sh.st.lock();
        for t in st.tasks.drain(..) {
            t.abort();
        }
        st.sse.clear();
        st.shutdown = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cleans() {
        assert_eq!(clean_member(&json!({ "id": "x" })), None);
        let c = clean_member(&json!({ "id": "0123456789abcdef", "name": "<b>Ali</b>", "map": "customs", "pos": { "x": 1, "y": 2, "z": 3 }, "needs": [{ "id": "bad", "n": 1 }, { "id": "5449016a4bdc2d6f028b456f", "n": 2 }] })).unwrap();
        assert_eq!(c["name"], "bAli/b");
        assert_eq!(c["needs"].as_array().unwrap().len(), 1);
        assert_eq!(c["pos"], json!({ "x": 1, "y": 2, "z": 3 }));
        assert_eq!(c["needs"].to_string(), r#"[{"id":"5449016a4bdc2d6f028b456f","n":2,"fir":false}]"#);
        let cq = clean_member(&json!({ "id": "0123456789abcdef", "quests": [{ "id": "5936d90786f7742b1420ba5b", "left": ["5967733e86f774602332fc84", "<x>"] }, { "id": "bad id!", "left": [] }, { "id": "59674cd986f7744ab26e32f2" }] })).unwrap();
        assert_eq!(cq["quests"], json!([{ "id": "5936d90786f7742b1420ba5b", "left": ["5967733e86f774602332fc84"] }]));
        // JS order and null behaviour (yaw: null → 0, missing → null)
        let k = clean_member(&json!({ "id": "0123456789abcdef", "yaw": null })).unwrap();
        assert_eq!(
            k.to_string(),
            r#"{"id":"0123456789abcdef","name":"Oyuncu","color":null,"map":null,"pos":null,"yaw":0,"posAt":null,"needs":null,"quests":null}"#
        );
        assert_eq!(
            parse_code(" tys1-192.168.1.5-8766-0123456789ABCDEF0123456789abcdef "),
            Some(("192.168.1.5".into(), 8766, "0123456789abcdef0123456789abcdef".into()))
        );
        assert_eq!(parse_code("TYS1-my-host-1234-0123456789abcdef0123456789abcdef").unwrap().0, "my-host");
    }

    #[test]
    fn addresses() {
        let a = lan_addresses();
        println!("{}", Value::Array(a.clone()));
        // On Windows the interface name should be a user-friendly name ("Wi-Fi", "Ethernet"), not a GUID
        assert!(a.iter().all(|x| !x["name"].as_str().unwrap_or("").starts_with('{')));
    }

    async fn wait_until(mut f: impl FnMut() -> bool, tries: usize) {
        for _ in 0..tries {
            if f() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn host_and_join() {
        let host_st = Arc::new(Mutex::new(Value::Null));
        let mem_st = Arc::new(Mutex::new(Value::Null));
        let (h1, m1) = (host_st.clone(), mem_st.clone());
        let host = create_squad(
            || json!({ "name": "Kurucu", "map": "customs", "pos": { "x": 10, "y": 0, "z": 20 }, "yaw": 90, "needs": [{ "id": "5449016a4bdc2d6f028b456f", "n": 3 }] }),
            move |s| *h1.lock() = s,
        );
        let member = create_squad(
            || json!({ "name": "Katılan", "map": "customs", "pos": { "x": -5, "y": 1, "z": 7 }, "yaw": 0, "needs": null, "quests": [{ "id": "5936d90786f7742b1420ba5b", "left": ["5967733e86f774602332fc84"] }] }),
            move |s| *m1.lock() = s,
        );
        let st = host.host(18766);
        assert_eq!(st["role"], "host", "{st}");
        let port = st["port"].as_u64().unwrap();
        let code = format!("TYS1-127.0.0.1-{port}-{}", host.token().unwrap());
        if let Some(c) = st["codes"].get(0) {
            assert!(c["code"].as_str().unwrap().ends_with(&host.token().unwrap()));
        }
        let bad = member.join("yanlış");
        assert!(bad["error"].as_str().unwrap().contains("Kod") || bad["error"].as_str().unwrap().to_lowercase().contains("code"));
        member.join(&code);
        let n = |s: &Arc<Mutex<Value>>| s.lock()["members"].as_array().map_or(0, |a| a.len());
        wait_until(|| n(&mem_st) == 2 && n(&host_st) == 2, 40).await;
        assert_eq!(n(&host_st), 2, "host should see the joiner");
        assert_eq!(n(&mem_st), 2, "joiner should see the host");
        let ms = mem_st.lock().clone();
        let k = ms["members"].as_array().unwrap().iter().find(|m| m["name"] == "Kurucu").unwrap().clone();
        assert_eq!(k["pos"], json!({ "x": 10, "y": 0, "z": 20 }));
        assert_eq!(k["needs"][0]["n"], 3);
        assert!(ms["connected"].as_bool().unwrap());
        let hs = host_st.lock().clone();
        let kat = hs["members"].as_array().unwrap().iter().find(|m| m["name"] == "Katılan").unwrap().clone();
        assert_eq!(kat["quests"][0]["left"][0], "5967733e86f774602332fc84", "host should see the joiner's quests");
        assert_ne!(kat["color"], k["color"]);

        // wrong key: 404 → "invalid"
        let bad_st = Arc::new(Mutex::new(Value::Null));
        let b1 = bad_st.clone();
        let bad2 = create_squad(|| json!({ "name": "X" }), move |s| *b1.lock() = s);
        bad2.join(&format!("TYS1-127.0.0.1-{port}-{}", "0".repeat(32)));
        wait_until(|| bad_st.lock()["error"].is_string(), 30).await;
        let e = bad_st.lock()["error"].as_str().unwrap_or("").to_lowercase();
        assert!(e.contains("geçersiz") || e.contains("invalid"), "must not connect with a wrong code: {e}");
        bad2.leave();

        // when the host shuts down, the joiner loses the connection
        host.leave();
        wait_until(|| !mem_st.lock()["connected"].as_bool().unwrap_or(true), 30).await;
        assert_eq!(mem_st.lock()["connected"], false);
        member.leave();
        assert_eq!(member.state()["role"], "off");
    }
}
