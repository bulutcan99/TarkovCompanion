//! Ortak yardımcılar (Tauri'ye bağımlı değil): JSON dosyaları, zaman, HTTP, önbellekli indirme, i18n.
//! KURAL: oyun işlemine, belleğe, ağ trafiğine, BattlEye'a dokunulmaz. Oyunun dosyaları sadece okunur.
pub mod i18n;

use anyhow::{anyhow, Result};
use once_cell::sync::{Lazy, OnceCell};
use serde::Serialize;
use serde_json::Value;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub use serde_json::json;

pub const MODES: [&str; 3] = ["regular", "pve", "pvp-season"];
/// Telefon haritasının dinlediği olay kanalları
pub const PHONE_CHANNELS: [&str; 5] = ["position", "map-select", "progress", "mode", "markers"];
pub const HOUR: i64 = 3_600_000;
pub const DAY: i64 = 24 * HOUR;

/// Arayüze olay gönderme (Electron'daki `send(channel, payload)`); uygulama crate'i doldurur.
pub type Emit = Arc<dyn Fn(&str, Value) + Send + Sync>;
pub fn noop_emit() -> Emit {
    Arc::new(|_, _| {})
}

static USER_DIR: OnceCell<PathBuf> = OnceCell::new();
/// Uygulama başlarken bir kez: %APPDATA%\tarkov-yardimci (ya da TQ_USERDATA)
pub fn set_user_dir(p: PathBuf) {
    let _ = USER_DIR.set(p);
}
pub fn user_dir() -> PathBuf {
    USER_DIR.get().cloned().unwrap_or_else(|| std::env::temp_dir().join("tarkov-yardimci-test"))
}
pub fn cache_dir() -> PathBuf {
    user_dir().join("cache")
}

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}
pub fn mtime_ms(p: &Path) -> Option<i64> {
    let m = std::fs::metadata(p).ok()?.modified().ok()?;
    Some(m.duration_since(UNIX_EPOCH).ok()?.as_millis() as i64)
}
pub fn is_hex24(s: &str) -> bool {
    s.len() == 24 && s.bytes().all(|b| b.is_ascii_hexdigit())
}
pub fn rand_hex(bytes: usize) -> String {
    use rand::RngCore;
    let mut b = vec![0u8; bytes];
    rand::thread_rng().fill_bytes(&mut b);
    hex::encode(b)
}

pub fn read_json(p: &Path) -> Option<Value> {
    let text = std::fs::read_to_string(p).ok()?;
    serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()
}
/// Önce geçici dosyaya yazar, sonra yer değiştirir: yarım JSON kalmaz.
pub fn write_json(p: &Path, v: &impl Serialize) -> Result<()> {
    if let Some(d) = p.parent() {
        std::fs::create_dir_all(d)?;
    }
    let tmp = p.with_extension("tmp");
    std::fs::write(&tmp, serde_json::to_string_pretty(v)?)?;
    std::fs::rename(&tmp, p)?;
    Ok(())
}

// ---------- HTTP ----------
pub static HTTP: Lazy<reqwest::Client> = Lazy::new(|| {
    reqwest::Client::builder()
        .user_agent(concat!("TarkovCompanion/", env!("CARGO_PKG_VERSION")))
        .timeout(Duration::from_secs(90))
        .build()
        .expect("http istemcisi")
});
pub async fn get_text(url: &str) -> Result<String> {
    let res = HTTP.get(url).send().await?;
    if !res.status().is_success() {
        return Err(anyhow!("{url} HTTP {}", res.status().as_u16()));
    }
    Ok(res.text().await?)
}
pub async fn get_bytes(url: &str) -> Result<Vec<u8>> {
    let res = HTTP.get(url).send().await?;
    if !res.status().is_success() {
        return Err(anyhow!("{url} HTTP {}", res.status().as_u16()));
    }
    Ok(res.bytes().await?.to_vec())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Cached {
    pub data: String,
    pub from_cache: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub stale: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// main.js `cachedFetch(key, fetcher, maxAgeMs)`: önbellek tazeyse onu döner, değilse indirir;
/// indirme başarısızsa eski önbelleği `stale: true` ile döner, hiç yoksa hata.
pub async fn cached_fetch<F, Fut>(key: &str, max_age_ms: i64, fetcher: F) -> Result<Cached>
where
    F: FnOnce() -> Fut,
    Fut: Future<Output = Result<String>>,
{
    let file = cache_dir().join(key);
    let age = mtime_ms(&file).map(|m| now_ms() - m);
    if let Some(a) = age {
        if a < max_age_ms {
            if let Ok(data) = tokio::fs::read_to_string(&file).await {
                return Ok(Cached { data, from_cache: true, stale: false, error: None });
            }
        }
    }
    match fetcher().await {
        Ok(data) => {
            let _ = tokio::fs::create_dir_all(cache_dir()).await;
            let _ = tokio::fs::write(&file, &data).await;
            Ok(Cached { data, from_cache: false, stale: false, error: None })
        }
        Err(err) => match tokio::fs::read_to_string(&file).await {
            Ok(data) if age.is_some() => Ok(Cached { data, from_cache: true, stale: true, error: Some(err.to_string()) }),
            _ => Err(err),
        },
    }
}
/// cached_fetch + JSON çözümleme
pub async fn cached_json<F, Fut>(key: &str, max_age_ms: i64, fetcher: F) -> Result<Value>
where
    F: FnOnce() -> Fut,
    Fut: Future<Output = Result<String>>,
{
    let c = cached_fetch(key, max_age_ms, fetcher).await?;
    Ok(serde_json::from_str(&c.data)?)
}

/// JSON kısayolları
pub trait J {
    fn s(&self, k: &str) -> Option<&str>;
    fn n(&self, k: &str) -> Option<f64>;
    fn b(&self, k: &str) -> bool;
    fn arr(&self, k: &str) -> &[Value];
}
static EMPTY: Vec<Value> = Vec::new();
impl J for Value {
    fn s(&self, k: &str) -> Option<&str> {
        self.get(k).and_then(Value::as_str)
    }
    fn n(&self, k: &str) -> Option<f64> {
        self.get(k).and_then(Value::as_f64)
    }
    fn b(&self, k: &str) -> bool {
        self.get(k).and_then(Value::as_bool).unwrap_or(false)
    }
    fn arr(&self, k: &str) -> &[Value] {
        self.get(k).and_then(Value::as_array).map(|v| v.as_slice()).unwrap_or(&EMPTY)
    }
}
