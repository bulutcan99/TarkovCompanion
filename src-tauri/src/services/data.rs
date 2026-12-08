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

/// A quest's guide on the Tarkov wiki (photos of the places, with captions): the page as the wiki's parser renders it,
/// cached for 7 days. Only wiki quest links are accepted; the page title is the only thing sent.
pub async fn wiki_guide(link: &str) -> Result<String> {
    let u = url::Url::parse(link)?;
    let title = u.path().strip_prefix("/wiki/").map(percent_decode).unwrap_or_default();
    if u.scheme() != "https" || u.host_str() != Some(WIKI_HOST) || title.is_empty() {
        return Err(anyhow!(T!("İzin verilmeyen adres")));
    }
    let api = url::Url::parse_with_params(
        &format!("https://{WIKI_HOST}/api.php"),
        &[("action", "parse"), ("page", title.as_str()), ("prop", "text"), ("format", "json"), ("formatversion", "2"), ("redirects", "1")],
    )?
    .to_string();
    let key = format!(
        "wiki-{}.json",
        title.chars().map(|c| if c.is_ascii_alphanumeric() || "._-".contains(c) { c } else { '_' }).collect::<String>()
    );
    Ok(cached_fetch(&key, 7 * DAY, || async move { tc_core::get_text(&api).await }).await?.data)
}
const WIKI_HOST: &str = "escapefromtarkov.fandom.com";
const WIKI_IMG_HOST: &str = "static.wikia.nocookie.net";
/// A photo from a wiki guide as a data: URL. The window can't load these itself (the image host refuses it), so
/// they come through here, sized by the wiki, and are kept on disk for 30 days.
pub async fn wiki_image(link: &str) -> Result<String> {
    let u = url::Url::parse(link)?;
    if u.scheme() != "https" || u.host_str() != Some(WIKI_IMG_HOST) || !u.path().starts_with("/escapefromtarkov_gamepedia/") {
        return Err(anyhow!(T!("İzin verilmeyen adres")));
    }
    let name: String = format!("{}{}", u.path(), u.query().map(|q| format!("_{q}")).unwrap_or_default())
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || "._-".contains(c) { c } else { '_' })
        .collect();
    let file = tc_core::cache_dir().join("wiki-img").join(&name[name.len().saturating_sub(160)..]);
    let fresh = tc_core::mtime_ms(&file).is_some_and(|m| tc_core::now_ms() - m < 30 * DAY);
    let bytes = match (fresh, std::fs::read(&file)) {
        (true, Ok(b)) => b,
        (_, old) => {
            let got = async {
                let res = tc_core::HTTP.get(link).header("Referer", format!("https://{WIKI_HOST}/")).send().await?;
                if !res.status().is_success() {
                    return Err(anyhow!("{link} HTTP {}", res.status().as_u16()));
                }
                Ok::<_, anyhow::Error>(res.bytes().await?.to_vec())
            }
            .await;
            match (got, old) {
                (Ok(b), _) => {
                    if let Some(d) = file.parent() {
                        let _ = std::fs::create_dir_all(d);
                    }
                    let _ = std::fs::write(&file, &b);
                    b
                }
                (Err(_), Ok(b)) => b, // offline: the old copy
                (Err(e), Err(_)) => return Err(e),
            }
        }
    };
    let mime = match bytes.get(..4) {
        Some([0x89, b'P', b'N', b'G']) => "image/png",
        Some([0xFF, 0xD8, ..]) => "image/jpeg",
        Some([b'G', b'I', b'F', _]) => "image/gif",
        _ => "image/webp",
    };
    use base64::Engine;
    Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}
/// "Against_the_Conscience_-_Part_1", "Sew_it_Good_%E2%80%93_Part_1" → the page title (UTF-8)
fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Some(v) = std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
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
        "data:seasonPerks" => service::season_perks(&lang(), force(a)).await,
        "data:serverStatus" => service::server_status(force(a)).await,
        "data:asset" => asset(a.as_str().unwrap_or("")).await.map(Value::String),
        "data:wikiGuide" => wiki_guide(a.as_str().unwrap_or("")).await.map(Value::String),
        "data:wikiImage" => wiki_image(a.as_str().unwrap_or("")).await.map(Value::String),
        _ => return None,
    };
    Some(r)
}

#[cfg(test)]
mod tests {
    use super::percent_decode;
    #[test]
    fn wiki_titles_decode() {
        assert_eq!(percent_decode("Delivery_From_the_Past"), "Delivery_From_the_Past");
        assert_eq!(percent_decode("Shaking_up_the_Teller%27s"), "Shaking_up_the_Teller's");
        assert_eq!(percent_decode("Sew_it_Good_%E2%80%93_Part_1"), "Sew_it_Good_–_Part_1");
        assert_eq!(percent_decode("100%"), "100%");
    }
}
