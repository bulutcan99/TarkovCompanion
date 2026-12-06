//! tarkov.dev data (independent of Tauri): quests, item database, hideout, map layers, intel.
//! JS sources: tarkovdata.js, maplayers.js, hideout.js, itemdb.js, extradata.js, renderer/mapcore.js (+ main.js handlers).
//! The generated JSON has the same format as the JS one (camelCase fields, same field order, `undefined` fields are not written).
//!
//! # Pure converters (from raw json.tarkov.dev data)
//! - `tarkovdata::load_tasks(game_mode: &str, lang: &str) -> impl Future<Output = anyhow::Result<Value>>` — `{ maps, tasks, source, note? }`
//! - `tarkovdata::from_graphql(game_mode: &str, lang: &str) -> Result<Value>` (async), `tarkovdata::from_json(game_mode: &str, lang: &str) -> Result<Value>` (async)
//! - network-free parts: `tarkovdata::graphql_response(status: u16, text: &str) -> Result<Value>`,
//!   `tarkovdata::from_json_parts(mode: &str, tasks: &Value, tasks_l: &Value, maps: &Value, maps_l: &Value, traders: &Value, traders_l: &Value) -> Value`,
//!   `tarkovdata::merge_json_extras(g: &mut Value, j: &Value)`, `tarkovdata::tasks_query(game_mode: &str, lang: &str) -> String`
//! - `maplayers::get_text(path: &str) -> Result<String>` (async; `https://json.tarkov.dev/<path>`)
//! - `maplayers::build_layers(raw: &Value, normalized_name: &str) -> Value` — raw = `{ maps, mapsL, itemsL }`; `Value::Null` if the map is missing
//! - `hideout::build_hideout(i: &hideout::HideoutInput) -> Value` — `{ stations, crafts, items, flea }`
//! - `hideout::flea_fee(base_price: f64, price: f64, count: f64, offer_rate: f64, req_rate: f64) -> f64`, `hideout::RUB`
//! - `itemdb::build_item_db(i: &itemdb::ItemDbInput) -> Value` — `{ items, uses, barters, offers, crafts, flea }`
//! - `extradata::bosses_from_raw(raw: &Value, loc: &Value) -> Value` — `{ maps, goons }`
//! - `extradata::ammo_from_raw(raw: &Value, loc: &Value) -> Value` — `{ ammo, calibers }`
//! - `extradata::pen_tier(pen: f64, cls: f64) -> u8`
//! - `mapcore::find_interactive_map(maps_json: &Value, normalized_name: &str) -> Value` — `Value::Null` if missing
//!
//! # main.js handlers (cached; `tc_core::cached_fetch`, same file names and max ages) — all async
//! - `service::tasks(mode: &str, lang: &str, force: bool) -> Result<Value>` — data:tasks; `tasks-v5-<mode>-<lang>.json`, 6 hours
//! - `service::maps_json() -> Result<Value>` — data:mapsJson; `maps.json`, 24 hours
//! - `service::layer_raw(mode: &str, lang: &str) -> Result<Arc<Value>>` — `raw-<mode>-{maps,maps_<lang>,items_<lang>}.json`, 24 hours; in memory indefinitely
//! - `service::map_layers(mode: &str, lang: &str, normalized_name: &str) -> Result<Value>` — data:mapLayers
//! - `service::traders(mode: &str, lang: &str, force: bool) -> Result<Value>` — data:traders; `traders-<mode>.json` 10 min, `traders-<mode>-<lang>.json` 24 hours
//! - `service::hideout(mode: &str, lang: &str, force: bool) -> Result<Arc<Value>>` — data:hideout; `hideout-<mode>-<name>.json`; in memory 30 min
//! - `service::item_db(mode: &str, lang: &str, force: bool) -> Result<Arc<Value>>` — data:items; in memory 30 min
//! - `service::intel(mode: &str, lang: &str, force: bool) -> Result<Arc<Value>>` — data:intel; in memory 30 min
//! - `service::raid_minutes(map: &str) -> Option<Value>` — raid duration (min) from the last intel load
//! - `service::item_name_candidates(mode: &str, lang: &str) -> Result<Arc<Value>>` — `[{ key, names }]`
//! - `service::slot_candidates(mode: &str, lang: &str, all: bool) -> Result<Value>` — `[{ key, names }]`
//! - `service::task_name_candidates(mode: &str, lang: &str) -> Result<Value>` — `[{ key, names }]`
//! - `service::guns(mode: &str, lang: &str) -> Result<Arc<Value>>` — data:guns; weapons + mods for the gun builder, wearable gear for the loadout builder; in memory 30 min
//! - `service::clear_memory()` — empties the in-memory caches when the language changes
//! - `service::MAPS_JSON_URL`
pub mod extradata;
pub mod gear;
pub mod guns;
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
