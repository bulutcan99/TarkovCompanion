//! Log ayrıştırıcıları, oyun oturumu, raid izleyici (parsers.js, gamesession.js, raids.js karşılığı).
//! Oyunun log dosyaları yalnızca okunur; bu crate dosya okumaz bile, metin alır (tek yazdığı: `Session` dosyası).
//! Tüm olaylar / kayıtlar JS ile aynı biçimde (camelCase, aynı null/eksik alan davranışı) `serde_json::Value`'dur.
//!
//! # Genel API
//! ```text
//! // parsers
//! pub fn parse_screenshot_name(file_name: &str) -> Option<Value>;
//! pub fn parse_application_log(text: &str) -> Vec<Value>; // raid-map, raid-start, raid-end, matched, loaded, server, raid-transit
//! pub fn parse_push_log(text: &str) -> Vec<Value>;        // quest, flea-sold, flea-expired, insurance
//! pub fn parse_backend_log(text: &str) -> Vec<Value>;     // mode
//! pub fn parse_network_log(text: &str) -> Vec<Value>;     // net-connect, net-stats
//! pub const NAMEID_FALLBACK: [(&str, &str); 19];
//! pub fn nameid_fallback(lowercase_name_id: &str) -> Option<&'static str>;
//!
//! // gamesession  (createSession)
//! pub type RaidMinutes = Box<dyn Fn(&str) -> Option<f64> + Send + Sync>;
//! #[derive(Clone)] pub struct Session;                    // Send + Sync, iç durum Arc<Mutex<..>>
//! impl Session {
//!     pub fn new(file: impl Into<PathBuf>, send: tc_core::Emit, raid_minutes: RaidMinutes) -> Session;
//!     pub fn ingest(&self, ev: &Value, live: bool, mode: Option<&str>); // emits 'game-event' / 'session' when live
//!     pub fn summary(&self) -> Value;                     // 'session:get'
//!     pub fn flush(&self);                                // bekleyen (800 ms gecikmeli) kaydı hemen yazar
//! }
//!
//! // raids  (createRaidTracker, mergeRaids, raidDuration, raidKey)
//! pub type ModeAt = Box<dyn Fn(&str) -> Option<String> + Send + Sync>;
//! pub struct RaidTracker;
//! impl RaidTracker {
//!     pub fn new(mode_at: Option<ModeAt>) -> RaidTracker;
//!     pub fn feed(&mut self, ev: &Value) -> Option<Value>; // biten raid kaydı
//!     pub fn close(&mut self) -> Option<Value>;            // endReason 'closed', end null
//!     pub fn current(&self) -> Option<Value>;              // JS `tracker.current`
//! }
//! pub fn merge_raids(existing: &[Value], fresh: &[Value], max: usize) -> Vec<Value>; // JS varsayılanı: MAX_RAIDS (3000)
//! pub const MAX_RAIDS: usize = 3000;
//! pub fn raid_duration(r: &Value) -> Option<f64>;          // ms
//! pub fn raid_key(r: &Value) -> String;
//! ```
pub mod gamesession;
mod js;
pub mod parsers;
pub mod raids;

pub use gamesession::{RaidMinutes, Session};
pub use parsers::{
    nameid_fallback, parse_application_log, parse_backend_log, parse_network_log, parse_push_log, parse_screenshot_name,
    NAMEID_FALLBACK,
};
pub use raids::{merge_raids, raid_duration, raid_key, ModeAt, RaidTracker, MAX_RAIDS};

#[cfg(test)]
mod tests;
