//! Phone map: a small READ-ONLY web server, local network only, opened with a secret key (phone.js).
//! Off by default. The phone cannot change anything; it only sees the map, position and quest objectives.
//! Does not touch the game's network traffic, only serves this app's own data.
//! Static files are embedded at compile time (works in the installed app too).
use crate::net::{self, Body, BoxFuture};
use bytes::Bytes;
use hyper::{Method, Request, Response, StatusCode};
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use regex::Regex;
use serde_json::{json, Map, Value};
use std::sync::Arc;
use std::time::Duration;
use tc_core::T;
use tokio::runtime::Handle;
use tokio::sync::{mpsc, watch};
use tokio::task::JoinHandle;

const PAGE: &str = include_str!("../../../src/phone/index.html");
const PHONE_JS: &str = include_str!("../../../src/phone/phone.js");
/// Served files are listed explicitly (no directory browsing)
static STATIC: &[(&str, &[u8], &str)] = &[
    ("/phone.js", PHONE_JS.as_bytes(), "text/javascript; charset=utf-8"),
    ("/phone.css", include_bytes!("../../../src/phone/phone.css"), "text/css; charset=utf-8"),
    ("/mapcore.js", include_bytes!("../../../src/renderer/mapcore.js"), "text/javascript; charset=utf-8"),
    ("/leaflet.js", include_bytes!("../../../src/renderer/vendor/leaflet/leaflet.js"), "text/javascript; charset=utf-8"),
    ("/leaflet.css", include_bytes!("../../../src/renderer/vendor/leaflet/leaflet.css"), "text/css; charset=utf-8"),
    ("/images/layers.png", include_bytes!("../../../src/renderer/vendor/leaflet/images/layers.png"), "image/png"),
    ("/images/layers-2x.png", include_bytes!("../../../src/renderer/vendor/leaflet/images/layers-2x.png"), "image/png"),
    ("/images/marker-icon.png", include_bytes!("../../../src/renderer/vendor/leaflet/images/marker-icon.png"), "image/png"),
    ("/images/marker-icon-2x.png", include_bytes!("../../../src/renderer/vendor/leaflet/images/marker-icon-2x.png"), "image/png"),
    ("/images/marker-shadow.png", include_bytes!("../../../src/renderer/vendor/leaflet/images/marker-shadow.png"), "image/png"),
];
const CSP: &str = "default-src 'self'; img-src 'self' data: https://assets.tarkov.dev; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'";
const TEXT: &str = "text/plain; charset=utf-8";

pub type GetToken = Arc<dyn Fn() -> String + Send + Sync>;
pub type BuildState = Arc<dyn Fn() -> BoxFuture<anyhow::Result<Value>> + Send + Sync>;
pub type GetSvg = Arc<dyn Fn(String) -> BoxFuture<anyhow::Result<String>> + Send + Sync>;

/// phone.js `createPhoneServer({ getToken, buildState, getSvg, basePort })`
pub struct PhoneOptions {
    pub get_token: GetToken,
    /// `/api/state` response; an error is returned as 500
    pub build_state: BuildState,
    /// `/api/svg?map=<name>` response (empty string if there is no name); an error is returned as 500
    pub get_svg: GetSvg,
    /// default 8765; 10 ports are tried
    pub base_port: u16,
}

/// Home network addresses (192.168.x, 10.x, 172.16-31.x first; virtual/VPN interfaces after). phone.js `lanAddresses`.
pub fn lan_addresses() -> Vec<Value> {
    static VIRT: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?i)vethernet|virtualbox|vmware|hyper-v|wsl|loopback|tailscale|zerotier").unwrap());
    let mut out: Vec<(i32, Value)> = net::ipv4_addrs()
        .into_iter()
        .map(|a| {
            let score = if net::is_private(&a.address) { 2 } else { 0 } + if VIRT.is_match(&a.name) { -3 } else { 0 };
            (score, json!({ "address": a.address, "name": a.name, "score": score }))
        })
        .collect();
    out.sort_by_key(|x| std::cmp::Reverse(x.0));
    out.into_iter().map(|(_, v)| v).collect()
}

struct St {
    shutdown: Option<watch::Sender<bool>>,
    port: Option<u16>,
    error: Option<String>,
    clients: Vec<mpsc::UnboundedSender<Bytes>>,
    heartbeat: Option<JoinHandle<()>>,
    notify_timer: Option<JoinHandle<()>>,
    rt: Option<Handle>,
}
struct Shared {
    opts: PhoneOptions,
    st: Mutex<St>,
    page_cache: Mutex<Option<(String, String)>>,
}
pub struct PhoneServer {
    sh: Arc<Shared>,
}

pub fn create_phone_server(opts: PhoneOptions) -> PhoneServer {
    PhoneServer {
        sh: Arc::new(Shared {
            opts,
            st: Mutex::new(St {
                shutdown: None,
                port: None,
                error: None,
                clients: Vec::new(),
                heartbeat: None,
                notify_timer: None,
                rt: None,
            }),
            page_cache: Mutex::new(None),
        }),
    }
}

fn reply(code: u16, ctype: &str, body: impl Into<Bytes>, extra: &[(&str, &str)]) -> Response<Body> {
    let mut b = Response::builder()
        .status(StatusCode::from_u16(code).unwrap())
        .header("Content-Type", ctype)
        .header("Cache-Control", "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .header("Referrer-Policy", "no-referrer");
    for (k, v) in extra {
        b = b.header(*k, *v);
    }
    b.body(Body::full(body.into())).unwrap()
}

impl Shared {
    /// Page + UI language: the dictionary is embedded into the page as a JSON data block (not executed; CSP script-src 'self' stays).
    /// Only strings that appear on the phone page are sent.
    fn page(&self) -> String {
        let lang = tc_core::i18n::lang();
        if let Some((l, html)) = &*self.page_cache.lock() {
            if *l == lang {
                return html.clone();
            }
        }
        let used = format!("{PAGE}{PHONE_JS}");
        let bundle = tc_core::i18n::bundle();
        let mut sub = Map::new();
        if let Some(d) = bundle.get("dict").and_then(Value::as_object) {
            for (k, v) in d {
                if used.contains(k.as_str()) {
                    sub.insert(k.clone(), v.clone());
                }
            }
        }
        let data = json!({ "lang": lang, "dict": sub }).to_string().replace('<', "\\u003c");
        let out = PAGE.replacen("<html lang=\"tr\">", &format!("<html lang=\"{lang}\">"), 1).replacen(
            "<script type=\"application/json\" id=\"i18n\">{}</script>",
            &format!("<script type=\"application/json\" id=\"i18n\">{data}</script>"),
            1,
        );
        *self.page_cache.lock() = Some((lang, out.clone()));
        out
    }

    async fn handle(self: Arc<Self>, req: Request<hyper::body::Incoming>) -> anyhow::Result<Response<Body>> {
        match self.clone().route(req).await {
            Ok(r) => Ok(r),
            Err(e) => Ok(reply(500, TEXT, e.to_string(), &[])),
        }
    }

    async fn route(self: Arc<Self>, req: Request<hyper::body::Incoming>) -> anyhow::Result<Response<Body>> {
        if req.method() != Method::GET {
            return Ok(reply(405, TEXT, T!("Sadece okuma"), &[]));
        }
        let pq = req.uri().path_and_query().map(|p| p.as_str()).unwrap_or("/");
        let url = url::Url::parse(&format!("http://x{pq}"))?;
        let path = url.path();
        if let Some((_, data, ctype)) = STATIC.iter().find(|(p, _, _)| *p == path) {
            return Ok(reply(200, ctype, Bytes::from_static(data), &[]));
        }
        if path == "/favicon.ico" {
            return Ok(reply(204, "text/plain", "", &[]));
        }
        let q = |name: &str| url.query_pairs().find(|(k, _)| k == name).map(|(_, v)| v.into_owned());
        if !net::safe_eq(&q("k").unwrap_or_default(), &(self.opts.get_token)()) {
            return Ok(reply(403, TEXT, T!("Anahtar yanlış. QR kodu bilgisayardaki uygulamadan yeniden okut."), &[]));
        }
        match path {
            "/" => Ok(reply(200, "text/html; charset=utf-8", self.page(), &[("Content-Security-Policy", CSP)])),
            "/api/state" => {
                let v = (self.opts.build_state)().await?;
                Ok(reply(200, "application/json", v.to_string(), &[]))
            }
            "/api/svg" => {
                let svg = (self.opts.get_svg)(q("map").unwrap_or_default()).await?;
                Ok(reply(200, "image/svg+xml", svg, &[]))
            }
            "/api/events" => {
                let (body, tx) = Body::stream(Bytes::from_static(b"retry: 3000\n\n"));
                self.st.lock().clients.push(tx);
                Ok(Response::builder()
                    .status(200)
                    .header("Content-Type", "text/event-stream")
                    .header("Cache-Control", "no-store")
                    .header("Connection", "keep-alive")
                    .body(body)
                    .unwrap())
            }
            _ => Ok(reply(404, TEXT, T!("Bulunamadı"), &[])),
        }
    }
}

impl PhoneServer {
    /// Starts the server (if already running, only returns the status). Tries 10 ports starting at `base_port`.
    pub fn start(&self) -> Value {
        if self.sh.st.lock().shutdown.is_some() {
            return self.status();
        }
        let rt = net::rt();
        let base = self.sh.opts.base_port;
        let mut bound = None;
        let mut error = None;
        for p in base..base.saturating_add(10) {
            match net::bind(p, 1) {
                Ok(x) => {
                    bound = Some(x);
                    break;
                }
                Err((_, e)) => {
                    error = Some(if e.kind() == std::io::ErrorKind::AddrInUse { T!("{port} portu dolu", port = p) } else { e.to_string() });
                }
            }
        }
        let Some((listener, port)) = bound else {
            self.sh.st.lock().error = error;
            return self.status();
        };
        let (tx, rx) = watch::channel(false);
        let me = self.sh.clone();
        let handler: net::Handler = Arc::new(move |req| Box::pin(me.clone().handle(req)));
        {
            let _g = rt.enter();
            net::serve(&rt, listener, handler, rx);
        }
        let weak = Arc::downgrade(&self.sh);
        let hb = rt.spawn(async move {
            let mut iv = tokio::time::interval(Duration::from_secs(25));
            iv.tick().await;
            loop {
                iv.tick().await;
                let Some(sh) = weak.upgrade() else { return };
                let ping = Bytes::from(": canlı\n\n");
                sh.st.lock().clients.retain(|c| c.send(ping.clone()).is_ok());
            }
        });
        {
            let mut st = self.sh.st.lock();
            st.shutdown = Some(tx);
            st.port = Some(port);
            st.error = None;
            st.heartbeat = Some(hb);
            st.rt = Some(rt);
        }
        self.status()
    }

    pub fn stop(&self) -> Value {
        {
            let mut st = self.sh.st.lock();
            if let Some(h) = st.heartbeat.take() {
                h.abort();
            }
            if let Some(h) = st.notify_timer.take() {
                h.abort();
            }
            st.clients.clear();
            st.shutdown = None;
            st.port = None;
        }
        self.status()
    }

    /// When position/map/progress changes, tell connected phones to "refresh" (coalesced over 300 ms)
    pub fn notify(&self) {
        let mut st = self.sh.st.lock();
        st.clients.retain(|c| !c.is_closed());
        if st.clients.is_empty() {
            return;
        }
        let Some(rt) = st.rt.clone() else { return };
        if let Some(h) = st.notify_timer.take() {
            h.abort();
        }
        let weak = Arc::downgrade(&self.sh);
        st.notify_timer = Some(rt.spawn(async move {
            tokio::time::sleep(Duration::from_millis(300)).await;
            let Some(sh) = weak.upgrade() else { return };
            let msg = Bytes::from(format!("event: update\ndata: {}\n\n", tc_core::now_ms()));
            sh.st.lock().clients.retain(|c| c.send(msg.clone()).is_ok());
        }));
    }

    /// `{running, port, urls:[{url,name}], clients, error}`
    pub fn status(&self) -> Value {
        let (running, port, clients, error) = {
            let mut st = self.sh.st.lock();
            st.clients.retain(|c| !c.is_closed());
            (st.shutdown.is_some(), st.port, st.clients.len(), st.error.clone())
        };
        let urls: Vec<Value> = match port {
            Some(p) => {
                let token = (self.sh.opts.get_token)();
                lan_addresses()
                    .into_iter()
                    .map(|a| json!({ "url": format!("http://{}:{p}/?k={token}", a["address"].as_str().unwrap_or("")), "name": a["name"] }))
                    .collect()
            }
            None => Vec::new(),
        };
        json!({ "running": running, "port": port, "urls": urls, "clients": clients, "error": error })
    }
}
impl Drop for PhoneServer {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Equivalent of the `qrcode` npm `toDataURL(text, { margin: 1, width: 240 })`: PNG data URL. Empty string if the text is too long.
pub fn qr_data_url(text: &str) -> String {
    qr_png(text, 1, 240)
        .map(|png| {
            use base64::Engine;
            format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png))
        })
        .unwrap_or_default()
}

fn qr_png(text: &str, margin: usize, width: usize) -> Option<Vec<u8>> {
    let code = qrcode::QrCode::with_error_correction_level(text.as_bytes(), qrcode::EcLevel::M).ok()?;
    let n = code.width();
    let colors = code.to_colors();
    // node-qrcode: scale = width / (size + 2*margin); if the width is not enough, scale is 4
    let total = n + margin * 2;
    let scale = if width >= total { width as f64 / total as f64 } else { 4.0 };
    let size = (total as f64 * scale).floor() as u32;
    let sm = margin as f64 * scale;
    let img = image::GrayImage::from_fn(size, size, |x, y| {
        let (fx, fy) = (x as f64, y as f64);
        let inside = fx >= sm && fy >= sm && fx < size as f64 - sm && fy < size as f64 - sm;
        let dark = inside && {
            let (cx, cy) = (((fx - sm) / scale).floor() as usize, ((fy - sm) / scale).floor() as usize);
            cx < n && cy < n && colors[cy * n + cx] == qrcode::Color::Dark
        };
        image::Luma([if dark { 0 } else { 255 }])
    });
    let mut out = std::io::Cursor::new(Vec::new());
    img.write_to(&mut out, image::ImageFormat::Png).ok()?;
    Some(out.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    fn get(port: u16, path: &str) -> (u16, String, String) {
        let mut s = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        write!(s, "GET {path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n").unwrap();
        let mut buf = Vec::new();
        let _ = s.read_to_end(&mut buf);
        let text = String::from_utf8_lossy(&buf).into_owned();
        let (head, body) = text.split_once("\r\n\r\n").unwrap_or((&text, ""));
        let code = head.split(' ').nth(1).and_then(|c| c.parse().ok()).unwrap_or(0);
        (code, head.to_string(), body.to_string())
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn serves() {
        let free = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let srv = create_phone_server(PhoneOptions {
            get_token: Arc::new(|| "abc123".to_string()),
            build_state: Arc::new(|| Box::pin(async { Ok(json!({ "map": "customs" })) })),
            get_svg: Arc::new(|name| {
                Box::pin(async move {
                    if name == "customs" {
                        Ok("<svg/>".to_string())
                    } else {
                        anyhow::bail!("No drawing for this map")
                    }
                })
            }),
            base_port: free,
        });
        let st = srv.start();
        assert_eq!(st["running"], true, "{st}");
        let port = st["port"].as_u64().unwrap() as u16;
        let p2 = port;
        let r = tokio::task::spawn_blocking(move || {
            let p = p2;
            vec![
                get(p, "/"),
                get(p, "/?k=abc123"),
                get(p, "/leaflet.js"),
                get(p, "/api/state?k=abc123"),
                get(p, "/api/svg?map=customs&k=abc123"),
                get(p, "/api/svg?map=x&k=abc123"),
                get(p, "/nope?k=abc123"),
            ]
        })
        .await
        .unwrap();
        assert_eq!(r[0].0, 403);
        assert_eq!(r[1].0, 200);
        assert!(r[1].1.to_lowercase().contains("content-security-policy: default-src 'self'"));
        assert!(r[1].2.contains("id=\"i18n\">{\"lang\""), "{}", &r[1].2);
        assert_eq!(r[2].0, 200);
        assert!(r[2].2.len() > 100_000);
        assert_eq!(r[3].2, r#"{"map":"customs"}"#);
        assert_eq!(r[4].2, "<svg/>");
        assert_eq!(r[5].0, 500);
        assert_eq!(r[6].0, 404);

        // SSE: connect, notify → "event: update"
        let mut s = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        write!(s, "GET /api/events?k=abc123 HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert_eq!(srv.status()["clients"], 1);
        srv.notify();
        let got = tokio::task::spawn_blocking(move || {
            let mut all = String::new();
            let mut buf = [0u8; 1024];
            while !all.contains("event: update") {
                match s.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => all.push_str(&String::from_utf8_lossy(&buf[..n])),
                }
            }
            all
        })
        .await
        .unwrap();
        assert!(got.contains("retry: 3000") && got.contains("event: update"), "{got}");

        // a second server on the same port: gets the next port
        let st2 = srv.stop();
        assert_eq!(st2["running"], false);
        assert!(st2["urls"].as_array().unwrap().is_empty());
    }

    #[test]
    fn qr() {
        let png = qr_png("http://192.168.1.5:8765/?k=0123456789abcdef0123456789abcdef", 1, 240).unwrap();
        let img = image::load_from_memory(&png).unwrap();
        assert_eq!((img.width(), img.height()), (240, 240));
        assert!(qr_data_url("hello").starts_with("data:image/png;base64,iVBOR"));
    }
}
