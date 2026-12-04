//! tarkov.dev verisi (Tauri'ye bağımlı değil): görevler, eşya veritabanı, hideout, harita katmanları, intel.
//! JS kaynakları: tarkovdata.js, maplayers.js, hideout.js, itemdb.js, extradata.js, renderer/mapcore.js (+ main.js işleyicileri).
//! Üretilen JSON, JS'inkiyle aynı biçimdedir (camelCase alanlar, aynı alan sırası, `undefined` alanlar yazılmaz).
//!
//! # Saf dönüştürücüler (ham json.tarkov.dev verisinden)
//! - `tarkovdata::load_tasks(game_mode: &str, lang: &str) -> impl Future<Output = anyhow::Result<Value>>` — `{ maps, tasks, source, note? }`
//! - `tarkovdata::from_graphql(game_mode: &str, lang: &str) -> Result<Value>` (async), `tarkovdata::from_json(game_mode: &str, lang: &str) -> Result<Value>` (async)
//! - ağsız parçalar: `tarkovdata::graphql_response(status: u16, text: &str) -> Result<Value>`,
//!   `tarkovdata::from_json_parts(mode: &str, tasks: &Value, tasks_l: &Value, maps: &Value, maps_l: &Value, traders: &Value, traders_l: &Value) -> Value`,
//!   `tarkovdata::merge_json_extras(g: &mut Value, j: &Value)`, `tarkovdata::tasks_query(game_mode: &str, lang: &str) -> String`
//! - `maplayers::get_text(path: &str) -> Result<String>` (async; `https://json.tarkov.dev/<path>`)
//! - `maplayers::build_layers(raw: &Value, normalized_name: &str) -> Value` — raw = `{ maps, mapsL, itemsL }`; harita yoksa `Value::Null`
//! - `hideout::build_hideout(i: &hideout::HideoutInput) -> Value` — `{ stations, crafts, items, flea }`
//! - `hideout::flea_fee(base_price: f64, price: f64, count: f64, offer_rate: f64, req_rate: f64) -> f64`, `hideout::RUB`
//! - `itemdb::build_item_db(i: &itemdb::ItemDbInput) -> Value` — `{ items, uses, barters, offers, crafts, flea }`
//! - `extradata::bosses_from_raw(raw: &Value, loc: &Value) -> Value` — `{ maps, goons }`
//! - `extradata::ammo_from_raw(raw: &Value, loc: &Value) -> Value` — `{ ammo, calibers }`
//! - `extradata::pen_tier(pen: f64, cls: f64) -> u8`
//! - `mapcore::find_interactive_map(maps_json: &Value, normalized_name: &str) -> Value` — yoksa `Value::Null`
//!
//! # main.js işleyicileri (önbellekli; `tc_core::cached_fetch`, aynı dosya adları ve azami yaşlar) — hepsi async
//! - `service::tasks(mode: &str, lang: &str, force: bool) -> Result<Value>` — data:tasks; `tasks-v5-<mode>-<lang>.json`, 6 saat
//! - `service::maps_json() -> Result<Value>` — data:mapsJson; `maps.json`, 24 saat
//! - `service::layer_raw(mode: &str, lang: &str) -> Result<Arc<Value>>` — `raw-<mode>-{maps,maps_<lang>,items_<lang>}.json`, 24 saat; bellekte süresiz
//! - `service::map_layers(mode: &str, lang: &str, normalized_name: &str) -> Result<Value>` — data:mapLayers
//! - `service::traders(mode: &str, lang: &str, force: bool) -> Result<Value>` — data:traders; `traders-<mode>.json` 10 dk, `traders-<mode>-<lang>.json` 24 saat
//! - `service::hideout(mode: &str, lang: &str, force: bool) -> Result<Arc<Value>>` — data:hideout; `hideout-<mode>-<ad>.json`; bellekte 30 dk
//! - `service::item_db(mode: &str, lang: &str, force: bool) -> Result<Arc<Value>>` — data:items; bellekte 30 dk
//! - `service::intel(mode: &str, lang: &str, force: bool) -> Result<Arc<Value>>` — data:intel; bellekte 30 dk
//! - `service::raid_minutes(map: &str) -> Option<Value>` — son intel yüklemesinden raid süresi (dk)
//! - `service::item_name_candidates(mode: &str, lang: &str) -> Result<Arc<Value>>` — `[{ key, names }]`
//! - `service::slot_candidates(mode: &str, lang: &str, all: bool) -> Result<Value>` — `[{ key, names }]`
//! - `service::task_name_candidates(mode: &str, lang: &str) -> Result<Value>` — `[{ key, names }]`
//! - `service::clear_memory()` — dil değişince bellek önbelleklerini boşaltır
//! - `service::MAPS_JSON_URL`
pub mod extradata;
pub mod hideout;
pub mod itemdb;
pub mod js;
pub mod mapcore;
pub mod maplayers;
pub mod service;
pub mod tarkovdata;

pub use extradata::{ammo_from_raw, bosses_from_raw, pen_tier};
pub use hideout::{build_hideout, flea_fee, HideoutInput};
pub use itemdb::{build_item_db, ItemDbInput};
pub use mapcore::find_interactive_map;
pub use maplayers::{build_layers, get_text};
pub use tarkovdata::load_tasks;

#[cfg(test)]
mod tests;
