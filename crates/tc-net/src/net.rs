//! Ortak HTTP yardımcıları: küçük hyper sunucusu, akış (SSE) gövdesi, ağ adresleri, tokio çalışma ortamı.
use bytes::Bytes;
use http_body::{Body as HttpBody, Frame, SizeHint};
use hyper::body::Incoming;
use hyper::{Request, Response};
use hyper_util::rt::TokioIo;
use once_cell::sync::Lazy;
use std::convert::Infallible;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll};
use tokio::runtime::{Handle, Runtime};
use tokio::sync::{mpsc, watch};

/// Çağıran bir tokio ortamındaysa onu, değilse kendi küçük ortamımızı kullan.
static FALLBACK: Lazy<Runtime> = Lazy::new(|| {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .thread_name("tc-net")
        .enable_all()
        .build()
        .expect("tokio")
});
pub(crate) fn rt() -> Handle {
    Handle::try_current().unwrap_or_else(|_| FALLBACK.handle().clone())
}

/// Tam gövde ya da kanal üzerinden akan (SSE) gövde.
pub(crate) struct Body {
    first: Option<Bytes>,
    rx: Option<mpsc::UnboundedReceiver<Bytes>>,
}
impl Body {
    pub fn full(b: impl Into<Bytes>) -> Self {
        let b = b.into();
        Body { first: if b.is_empty() { None } else { Some(b) }, rx: None }
    }
    pub fn empty() -> Self {
        Body { first: None, rx: None }
    }
    /// Akış: ilk parça + kanal. Gönderici bırakılınca akış biter.
    pub fn stream(first: impl Into<Bytes>) -> (Self, mpsc::UnboundedSender<Bytes>) {
        let (tx, rx) = mpsc::unbounded_channel();
        (Body { first: Some(first.into()), rx: Some(rx) }, tx)
    }
}
impl HttpBody for Body {
    type Data = Bytes;
    type Error = Infallible;
    fn poll_frame(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Result<Frame<Bytes>, Infallible>>> {
        let me = self.get_mut();
        if let Some(b) = me.first.take() {
            return Poll::Ready(Some(Ok(Frame::data(b))));
        }
        match &mut me.rx {
            None => Poll::Ready(None),
            Some(rx) => rx.poll_recv(cx).map(|o| o.map(|b| Ok(Frame::data(b)))),
        }
    }
    fn is_end_stream(&self) -> bool {
        self.first.is_none() && self.rx.is_none()
    }
    fn size_hint(&self) -> SizeHint {
        if self.rx.is_none() {
            SizeHint::with_exact(self.first.as_ref().map_or(0, |b| b.len() as u64))
        } else {
            SizeHint::default()
        }
    }
}

pub type BoxFuture<T> = Pin<Box<dyn Future<Output = T> + Send>>;
pub(crate) type Handler = Arc<dyn Fn(Request<Incoming>) -> BoxFuture<anyhow::Result<Response<Body>>> + Send + Sync>;

/// `base`'den başlayarak `tries` port dener (0.0.0.0). Hata: son denenen port + hata.
pub(crate) fn bind(base: u16, tries: u16) -> Result<(std::net::TcpListener, u16), (u16, std::io::Error)> {
    let mut last = None;
    for i in 0..tries.max(1) {
        let p = base.saturating_add(i);
        match std::net::TcpListener::bind(("0.0.0.0", p)) {
            Ok(l) => {
                if let Err(e) = l.set_nonblocking(true) {
                    return Err((p, e));
                }
                return Ok((l, p));
            }
            Err(e) => {
                let in_use = e.kind() == std::io::ErrorKind::AddrInUse;
                last = Some((p, e));
                if !in_use {
                    break;
                }
            }
        }
    }
    Err(last.unwrap())
}

/// Dinleyiciyi çalıştırır; `shutdown` göndericisi bırakılınca (ya da true yazılınca) her bağlantı kapanır.
pub(crate) fn serve(rt: &Handle, listener: std::net::TcpListener, handler: Handler, shutdown: watch::Receiver<bool>) {
    rt.spawn(async move {
        let listener = match tokio::net::TcpListener::from_std(listener) {
            Ok(l) => l,
            Err(_) => return,
        };
        let mut sd = shutdown.clone();
        loop {
            tokio::select! {
                r = listener.accept() => {
                    let Ok((sock, _)) = r else { continue };
                    let _ = sock.set_nodelay(true);
                    let h = handler.clone();
                    let mut csd = shutdown.clone();
                    tokio::spawn(async move {
                        let svc = hyper::service::service_fn(move |req| {
                            let h = h.clone();
                            async move { h(req).await.map_err(|e| std::io::Error::other(e.to_string())) }
                        });
                        let conn = hyper::server::conn::http1::Builder::new().serve_connection(TokioIo::new(sock), svc);
                        tokio::select! {
                            _ = conn => {}
                            _ = csd.changed() => {}
                        }
                    });
                }
                _ = sd.changed() => break,
            }
        }
    });
}

#[derive(Debug, Clone)]
pub(crate) struct Addr {
    pub address: String,
    pub name: String,
}
/// Dış (loopback olmayan) IPv4 adresleri, arayüz adıyla.
pub(crate) fn ipv4_addrs() -> Vec<Addr> {
    if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter(|i| !i.is_loopback())
        .filter_map(|i| match i.ip() {
            std::net::IpAddr::V4(v4) => Some(Addr { address: v4.to_string(), name: i.name.clone() }),
            _ => None,
        })
        .collect()
}
pub(crate) fn is_private(a: &str) -> bool {
    static RE: Lazy<regex::Regex> = Lazy::new(|| regex::Regex::new(r"^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)").unwrap());
    RE.is_match(a)
}

/// Sabit zamanlı karşılaştırma (crypto.timingSafeEqual gibi)
pub(crate) fn safe_eq(a: &str, b: &str) -> bool {
    let (x, y) = (a.as_bytes(), b.as_bytes());
    x.len() == y.len() && x.iter().zip(y).fold(0u8, |acc, (p, q)| acc | (p ^ q)) == 0
}
