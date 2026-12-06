//! tarkov.dev data (tc-data) → IPC. Mode and language come from the app.
use crate::state::{self, ST};
use anyhow::{anyhow, Result};
use serde_json::Value;
use tc_core::{cached_fetch, DAY, J, T};
use tc_data::service;

fn mode() -> String {
    ST.lock().active_mode()
}
fn lang() -> String {
    state::data_lang()
}

pub async fn tasks(force: bool) -> Result<Value> {
    service::tasks(&mode(), &lang(), force).await
}
pub async fn maps_json() -> Result<Value> {
    service::maps_json().await
}
pub async fn map_layers(name: &str) -> Result<Value> {
    service::map_layers(&mode(), &lang(), name).await
}
pub async fn item_db(force: bool) -> Result<std::sync::Arc<Value>> {
    service::item_db(&mode(), &lang(), force).await
}
/// Refresh prices while not in a raid (back in the menu, the periodic check): the old data stays in use until the new
/// data is built, then the windows are told ('items-refreshed') to pick it up.
pub fn refresh_items_outside_raid() {
    if crate::watch::current_raid().is_some() {
        return;
    }
    tauri::async_runtime::spawn(async {
        if let Ok(true) = service::refresh_item_db(&mode(), &lang()).await {
            crate::emit("items-refreshed", Value::Null, None);
        }
    });
}
pub async fn intel(force: bool) -> Result<std::sync::Arc<Value>> {
    service::intel(&mode(), &lang(), force).await
}
pub async fn item_name_candidates() -> Result<std::sync::Arc<Value>> {
    service::item_name_candidates(&mode(), &lang()).await
}
pub async fn slot_candidates(all: bool) -> Result<Value> {
    service::slot_candidates(&mode(), &lang(), all).await
}
pub async fn task_name_candidates() -> Result<Value> {
    service::task_name_candidates(&mode(), &lang()).await
}
pub fn raid_minutes(map: &str) -> Option<f64> {
    service::raid_minutes(map).and_then(|v| v.as_f64())
}
pub fn lang_changed() {
    service::clear_memory();
}

const ALLOWED_ASSET_HOSTS: [&str; 2] = ["assets.tarkov.dev", "raw.githubusercontent.com"];
/// Text assets such as map drawings (only from allowed URLs, cached for 7 days)
pub async fn asset(url: &str) -> Result<String> {
    let u = url::Url::parse(url)?;
    if u.scheme() != "https" || !u.host_str().is_some_and(|h| ALLOWED_ASSET_HOSTS.contains(&h)) {
        return Err(anyhow!(T!("İzin verilmeyen adres")));
    }
    let key: String = format!(
        "asset-{}",
        u.path().chars().map(|c| if c.is_ascii_alphanumeric() || "._-".contains(c) { c } else { '_' }).collect::<String>()
    );
    let url = url.to_string();
    Ok(cached_fetch(&key, 7 * DAY, || async move { tc_core::get_text(&url).await }).await?.data)
}

fn force(a: &Value) -> bool {
    a.b("force")
}

pub async fn dispatch(ch: &str, a: &Value) -> Option<Result<Value>> {
    let r = match ch {
        "data:tasks" => tasks(force(a)).await,
        "data:mapsJson" => maps_json().await,
        "data:mapLayers" => map_layers(a.as_str().unwrap_or("")).await,
        "data:traders" => service::traders(&mode(), &lang(), force(a)).await,
        "data:hideout" => service::hideout(&mode(), &lang(), force(a)).await.map(|v| (*v).clone()),
        "data:items" => item_db(force(a)).await.map(|v| (*v).clone()),
        "data:refreshItems" => {
            refresh_items_outside_raid();
            Ok(Value::Null)
        }
        "data:intel" => intel(force(a)).await.map(|v| (*v).clone()),
        "data:guns" => service::guns(&mode(), &lang()).await.map(|v| (*v).clone()),
        "data:itemInfo" => service::item_info(&mode(), &lang(), a.as_str().unwrap_or("")).await,
        "data:season" => service::season(force(a)).await,
        "data:serverStatus" => service::server_status(force(a)).await,
        "data:asset" => asset(a.as_str().unwrap_or("")).await.map(Value::String),
        _ => return None,
    };
    Some(r)
}
