//! Equivalents of main.js's tarkov.dev handlers (data:tasks, data:mapsJson, data:mapLayers, data:traders,
//! data:hideout, data:items, data:intel, itemNameCandidates, slotCandidates, taskNameCandidates).
//! Cache file names and max ages are the same as main.js, so the cache folder stays valid in both versions.
use crate::js::{self, arr, entries, nullish, to_str, truthy, values};
use crate::maplayers::get_text;
use crate::{extradata, hideout, itemdb, maplayers, tarkovdata};
use anyhow::{anyhow, Result};
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::future::Future;
use std::sync::Arc;
use tc_core::{cached_fetch, now_ms, Cached, HOUR};

pub const MAPS_JSON_URL: &str = "https://raw.githubusercontent.com/the-hideout/tarkov-dev/main/src/data/maps.json";
const MIN30: i64 = 30 * 60_000;

// ---------- in-memory cache (JS's Map<key, { at, promise }>) ----------
type Cell = Arc<tokio::sync::OnceCell<Arc<Value>>>;
struct Memo(Lazy<Mutex<HashMap<String, (i64, Cell)>>>);
impl Memo {
    const fn new() -> Self {
        Memo(Lazy::new(|| Mutex::new(HashMap::new())))
    }
    /// ttl = None: indefinite. Concurrent calls share the same work; on error the entry is deleted.
    async fn get<F, Fut>(&self, key: &str, force: bool, ttl: Option<i64>, build: F) -> Result<Arc<Value>>
    where
        F: FnOnce() -> Fut,
        Fut: Future<Output = Result<Value>>,
    {
        let cell = {
            let mut m = self.0.lock();
            match m.get(key) {
                Some((at, c)) if !force && ttl.is_none_or(|t| now_ms() - at < t) => c.clone(),
                _ => {
                    let c: Cell = Arc::new(tokio::sync::OnceCell::new());
                    m.insert(key.to_string(), (now_ms(), c.clone()));
                    c
                }
            }
        };
        match cell.get_or_try_init(|| async { build().await.map(Arc::new) }).await {
            Ok(v) => Ok(v.clone()),
            Err(e) => {
                let mut m = self.0.lock();
                if m.get(key).is_some_and(|(_, c)| Arc::ptr_eq(c, &cell)) {
                    m.remove(key);
                }
                Err(e)
            }
        }
    }
    fn clear(&self) {
        self.0.lock().clear();
    }
    /// Age (ms) of a finished entry, None if there is none yet.
    fn age(&self, key: &str) -> Option<i64> {
        let m = self.0.lock();
        m.get(key).filter(|(_, c)| c.initialized()).map(|(at, _)| now_ms() - at)
    }
    /// Replace the entry with a ready value (readers keep the old one until then, nobody waits).
    fn put(&self, key: &str, v: Value) {
        let c: Cell = Arc::new(tokio::sync::OnceCell::new_with(Some(Arc::new(v))));
        self.0.lock().insert(key.to_string(), (now_ms(), c));
    }
}
static LAYER_RAW: Memo = Memo::new();
static HIDEOUT_MEM: Memo = Memo::new();
static ITEMS_MEM: Memo = Memo::new();
static INTEL_MEM: Memo = Memo::new();
static NAME_CANDS: Memo = Memo::new();
static SLOT_CANDS: Memo = Memo::new();
static GUNS_MEM: Memo = Memo::new();
static RAID_MIN: Lazy<Mutex<HashMap<String, Value>>> = Lazy::new(|| Mutex::new(HashMap::new()));

/// On language change (main.js: layerRaw.clear(), nameCands = null) — all in-memory caches are cleared here.
pub fn clear_memory() {
    for m in [&LAYER_RAW, &HIDEOUT_MEM, &ITEMS_MEM, &INTEL_MEM, &NAME_CANDS, &SLOT_CANDS, &GUNS_MEM] {
        m.clear();
    }
}

/// `cachedFetch(file, () => getText(path), maxAge)` + JSON parsing (on a separate thread for large files)
async fn raw_json(file: String, path: String, max_age: i64) -> Result<Value> {
    let c = cached_fetch(&file, max_age, move || async move { get_text(&path).await }).await?;
    parse_blocking(c.data).await
}
async fn parse_blocking(s: String) -> Result<Value> {
    tokio::task::spawn_blocking(move || serde_json::from_str::<Value>(s.trim_start_matches('\u{feff}')).map_err(anyhow::Error::from))
        .await?
}
fn age(force: bool, max: i64) -> i64 {
    if force {
        0
    } else {
        max
    }
}
/// `{ ...r, <extra> , data }`: the Cached fields + extra fields, `data` is the parsed JSON
fn cached_with(r: Cached, data: Value, extra: &[(&str, Value)]) -> Value {
    let mut o = Map::new();
    o.insert("data".into(), data);
    o.insert("fromCache".into(), json!(r.from_cache));
    if r.stale {
        o.insert("stale".into(), json!(true));
    }
    if let Some(e) = r.error {
        o.insert("error".into(), json!(e));
    }
    for (k, v) in extra {
        o.insert((*k).into(), v.clone());
    }
    Value::Object(o)
}

/// data:tasks — `{ data, fromCache, stale?, error?, mode }`; cache `tasks-v7-<mode>-<lang>.json`, 6 hours
pub async fn tasks(mode: &str, lang: &str, force: bool) -> Result<Value> {
    let key = format!("tasks-v7-{mode}-{lang}.json");
    let (m, l) = (mode.to_string(), lang.to_string());
    let r =
        cached_fetch(&key, age(force, 6 * HOUR), move || async move { Ok(serde_json::to_string(&tarkovdata::load_tasks(&m, &l).await?)?) })
            .await?;
    let data = parse_blocking(r.data.clone()).await?;
    Ok(cached_with(r, data, &[("mode", json!(mode))]))
}

/// data:season — PvP Season dates `{ start, end }` in ms (json.tarkov.dev/pvp-season/season); 6 hours
pub async fn season(force: bool) -> Result<Value> {
    let v = raw_json("season.json".into(), "pvp-season/season".into(), age(force, 6 * HOUR)).await?;
    let d = js::data(&v).cloned().unwrap_or(Value::Null);
    Ok(json!({ "start": d.get("start"), "end": d.get("end") }))
}

/// data:seasonPerks — the current PvP season's modifiers with their names (json.tarkov.dev/pvp-season/season and its
/// translation file season_<lang>, English when that language has none); 6 hours.
/// `{ id, name, start, end, common: [perk], personal: [perk] }`, perk = `{ id, name, description, points, exclusive: [id], image }`.
/// points: what the perk costs (< 0) or gives (> 0) in the season's point budget; common ones are season-wide rules (null).
pub async fn season_perks(lang: &str, force: bool) -> Result<Value> {
    let v = raw_json("season.json".into(), "pvp-season/season".into(), age(force, 6 * HOUR)).await?;
    let tr = match raw_json(format!("season_{lang}.json"), format!("pvp-season/season_{lang}"), age(force, 6 * HOUR)).await {
        Ok(t) if lang != "en" => t,
        _ => raw_json("season_en.json".into(), "pvp-season/season_en".into(), age(force, 6 * HOUR)).await.unwrap_or(Value::Null),
    };
    let tr = js::data(&tr).cloned().unwrap_or(Value::Null);
    let t = |k: Option<&Value>| -> Value {
        let k = k.and_then(Value::as_str).unwrap_or("");
        tr.get(k).cloned().unwrap_or_else(|| json!(k))
    };
    let d = js::data(&v).cloned().unwrap_or(Value::Null);
    let perks = |group: &str| -> Vec<Value> {
        arr(d.get("perks").and_then(|p| p.get(group)))
            .iter()
            .map(|p| {
                json!({
                    "id": p.get("id"), "name": t(p.get("name")), "description": t(p.get("description")),
                    "points": p.get("points"),
                    "exclusive": arr(p.get("exclusiveToPerks")).iter().filter_map(|e| e.get("id").or(Some(e))).cloned().collect::<Vec<_>>(),
                    "image": p.get("imageLink"),
                })
            })
            .collect()
    };
    Ok(json!({
        "id": d.get("id"), "name": t(d.get("name")), "start": d.get("start"), "end": d.get("end"),
        "common": perks("common"), "personal": perks("personal"),
    }))
}

/// data:serverStatus — EFT server status as tarkov.dev reports it: `{ general: {status, message}, services: [{name, status}] }`
/// (status 0 = OK, 1 = updating, 2 = issues, 3 = down); 5 minutes
pub async fn server_status(force: bool) -> Result<Value> {
    let v = raw_json("status.json".into(), "status".into(), age(force, 5 * 60_000)).await?;
    let d = js::data(&v).cloned().unwrap_or(Value::Null);
    let services: Vec<Value> =
        arr(d.get("currentStatuses")).iter().map(|s| json!({ "name": s.get("name"), "status": s.get("status") })).collect();
    let g = d.get("generalStatus").cloned().unwrap_or(Value::Null);
    let msgs: Vec<Value> = arr(d.get("messages")).iter().filter_map(|m| m.get("content").cloned()).take(3).collect();
    Ok(
        json!({ "general": { "status": g.get("status"), "message": g.get("message") }, "services": services, "messages": msgs, "fetchedAt": now_ms() }),
    )
}

/// data:mapsJson — `{ data, fromCache, stale?, error? }`; cache `maps.json`, 24 hours
pub async fn maps_json() -> Result<Value> {
    let r = cached_fetch("maps.json", 24 * HOUR, || async {
        let res = tc_core::HTTP.get(MAPS_JSON_URL).send().await?;
        if !res.status().is_success() {
            return Err(anyhow!("maps.json HTTP {}", res.status().as_u16()));
        }
        Ok(res.text().await?)
    })
    .await?;
    let data = parse_blocking(r.data.clone()).await?;
    Ok(cached_with(r, data, &[]))
}

/// `loadLayerRaw(mode)`: `{ maps, mapsL, itemsL }`; cache `raw-<mode>-{maps,maps_<lang>,items_<lang>}.json`, 24 hours.
/// Kept in memory indefinitely (per mode|lang); cleared by `clear_memory`.
pub async fn layer_raw(mode: &str, lang: &str) -> Result<Arc<Value>> {
    LAYER_RAW
        .get(&format!("{mode}|{lang}"), false, None, || async {
            let get = |name: String| raw_json(format!("raw-{mode}-{name}.json"), format!("{mode}/{name}"), 24 * HOUR);
            let (maps, maps_l, items_l) = tokio::try_join!(get("maps".into()), get(format!("maps_{lang}")), get(format!("items_{lang}")))?;
            Ok(json!({ "maps": maps, "mapsL": maps_l, "itemsL": items_l }))
        })
        .await
}

/// data:mapLayers — result of `buildLayers`, or `null`
pub async fn map_layers(mode: &str, lang: &str, normalized_name: &str) -> Result<Value> {
    let raw = layer_raw(mode, lang).await?;
    Ok(maplayers::build_layers(&raw, normalized_name))
}

/// data:traders — `{ mode, list, fromCache, stale, fetchedAt }`; cache `traders-<mode>.json` (10 min) + `traders-<mode>-<lang>.json` (24 hours)
pub async fn traders(mode: &str, lang: &str, force: bool) -> Result<Value> {
    let p = format!("{mode}/traders");
    let raw = cached_fetch(&format!("traders-{mode}.json"), age(force, 10 * 60_000), move || async move { get_text(&p).await }).await?;
    let p = format!("{mode}/traders_{lang}");
    let tl = cached_fetch(&format!("traders-{mode}-{lang}.json"), 24 * HOUR, move || async move { get_text(&p).await }).await?;
    let tlv: Value = serde_json::from_str(&tl.data)?;
    let names = js::data(&tlv);
    let rv: Value = serde_json::from_str(&raw.data)?;
    let list: Vec<Value> = values(js::data(&rv))
        .into_iter()
        .map(|t| {
            let levels: Vec<Value> = arr(t.get("levels"))
                .iter()
                .map(|l| {
                    js::Obj::new()
                        .opt("level", l.get("level"))
                        .opt("requiredPlayerLevel", l.get("requiredPlayerLevel"))
                        .opt("requiredReputation", l.get("requiredReputation"))
                        .opt("requiredCommerce", l.get("requiredCommerce"))
                        .build()
                })
                .collect();
            js::Obj::new()
                .opt("id", t.get("id"))
                .opt("name", nullish(js::get(names, &to_str(t.get("name"))), t.get("normalizedName")))
                .opt("normalizedName", t.get("normalizedName"))
                .opt("imageLink", t.get("imageLink"))
                .opt("currency", t.get("currency"))
                .opt("resetTime", t.get("resetTime"))
                .set("levels", levels)
                .build()
        })
        .collect();
    Ok(json!({ "mode": mode, "list": list, "fromCache": raw.from_cache, "stale": raw.stale, "fetchedAt": now_ms() }))
}

fn hget(mode: &str, name: String, force: bool, max_age: i64) -> impl Future<Output = Result<Value>> {
    raw_json(format!("hideout-{mode}-{name}.json"), format!("{mode}/{name}"), age(force, max_age))
}
fn wrap(mode: &str, built: Value, pre: &[(&str, Value)]) -> Value {
    let mut o = Map::new();
    o.insert("mode".into(), json!(mode));
    for (k, v) in pre {
        o.insert((*k).into(), v.clone());
    }
    if let Value::Object(b) = built {
        o.extend(b);
    }
    o.insert("fetchedAt".into(), json!(now_ms()));
    Value::Object(o)
}

/// data:hideout — `{ mode, stations, crafts, items, flea, fetchedAt }`; cache `hideout-<mode>-<name>.json`
/// (items 3 hours, others 24 hours); the result is kept in memory for 30 min (per mode|lang).
pub async fn hideout(mode: &str, lang: &str, force: bool) -> Result<Arc<Value>> {
    HIDEOUT_MEM
        .get(&format!("{mode}|{lang}"), force, Some(MIN30), || async {
            let d = 24 * HOUR;
            let (h, hl, c, it, il, t, tl) = tokio::try_join!(
                hget(mode, "hideout".into(), force, d),
                hget(mode, format!("hideout_{lang}"), force, d),
                hget(mode, "crafts".into(), force, d),
                hget(mode, "items".into(), force, 3 * HOUR),
                hget(mode, format!("items_{lang}"), force, d),
                hget(mode, "traders".into(), force, d),
                hget(mode, format!("traders_{lang}"), force, d),
            )?;
            let built = tokio::task::spawn_blocking(move || {
                hideout::build_hideout(&hideout::HideoutInput {
                    hideout: &h,
                    hideout_l: &hl,
                    crafts: &c,
                    items: &it,
                    items_l: &il,
                    traders: &t,
                    traders_l: &tl,
                })
            })
            .await?;
            Ok(wrap(mode, built, &[]))
        })
        .await
}

/// data:items — `{ mode, items, uses, barters, offers, crafts, flea, fetchedAt }`; same cache files as hideout
/// (items 3 hours, tasks 6 hours, others 24 hours). The result stays in memory until it is forced or refreshed
/// (`refresh_item_db`, outside raids), so a price lookup in raid never waits for a download.
pub async fn item_db(mode: &str, lang: &str, force: bool) -> Result<Arc<Value>> {
    ITEMS_MEM.get(&format!("{mode}|{lang}"), force, None, || build_item_db(mode, lang, force, 3 * HOUR)).await
}

/// Rebuild the item data in the background when it is older than 30 min (prices: files older than 30 min are
/// downloaded again). Meant for moments outside a raid (back in the menu, the periodic refresh); the old data
/// stays in use until the new one is ready. Returns true when it rebuilt.
pub async fn refresh_item_db(mode: &str, lang: &str) -> Result<bool> {
    let key = format!("{mode}|{lang}");
    if ITEMS_MEM.age(&key).is_none_or(|a| a < MIN30) {
        return Ok(false);
    }
    let v = build_item_db(mode, lang, false, MIN30).await?;
    ITEMS_MEM.put(&key, v);
    Ok(true)
}

async fn build_item_db(mode: &str, lang: &str, force: bool, items_age: i64) -> Result<Value> {
    let d = 24 * HOUR;
    let (items, items_l, traders, traders_l, tasks, tasks_l, hideout, hideout_l, crafts, barters, maps, maps_l) = tokio::try_join!(
        hget(mode, "items".into(), force, items_age),
        hget(mode, format!("items_{lang}"), force, d),
        hget(mode, "traders".into(), force, d),
        hget(mode, format!("traders_{lang}"), force, d),
        hget(mode, "tasks".into(), force, 6 * HOUR),
        hget(mode, format!("tasks_{lang}"), force, d),
        hget(mode, "hideout".into(), force, d),
        hget(mode, format!("hideout_{lang}"), force, d),
        hget(mode, "crafts".into(), force, d),
        hget(mode, "barters".into(), force, d),
        hget(mode, "maps".into(), force, d),
        hget(mode, format!("maps_{lang}"), force, d),
    )?;
    let built = tokio::task::spawn_blocking(move || {
        itemdb::build_item_db(&itemdb::ItemDbInput {
            items: &items,
            items_l: &items_l,
            traders: &traders,
            traders_l: &traders_l,
            tasks: &tasks,
            tasks_l: &tasks_l,
            hideout: &hideout,
            hideout_l: &hideout_l,
            crafts: &crafts,
            barters: &barters,
            maps: &maps,
            maps_l: &maps_l,
        })
    })
    .await?;
    Ok(wrap(mode, built, &[]))
}

fn note_raid_minutes(maps_raw: &Value) {
    let d = match maps_raw.get("data") {
        Some(d @ (Value::Object(_) | Value::Array(_))) => d,
        _ => maps_raw,
    };
    let mut rm = RAID_MIN.lock();
    for m in values(d.get("maps")) {
        if truthy(m.get("normalizedName")) && truthy(m.get("raidDuration")) {
            rm.insert(to_str(m.get("normalizedName")), m["raidDuration"].clone());
        }
    }
}
/// Raid duration (minutes), from the last `intel` load (main.js raidMinByMap)
pub fn raid_minutes(map: &str) -> Option<Value> {
    RAID_MIN.lock().get(map).cloned()
}

/// data:intel — `{ mode, bosses, ammo, fetchedAt }`; cache `intel-<mode>-maps.json` (3 hours), `raw-<mode>-maps_<lang>.json` (24 hours),
/// `hideout-<mode>-items.json` (3 hours), `hideout-<mode>-items_<lang>.json` (24 hours); 30 min in memory (mode|lang).
pub async fn intel(mode: &str, lang: &str, force: bool) -> Result<Arc<Value>> {
    INTEL_MEM
        .get(&format!("{mode}|{lang}"), force, Some(MIN30), || async {
            let d = 24 * HOUR;
            let (maps, maps_l, items, items_l) = tokio::try_join!(
                raw_json(format!("intel-{mode}-maps.json"), format!("{mode}/maps"), age(force, 3 * HOUR)),
                raw_json(format!("raw-{mode}-maps_{lang}.json"), format!("{mode}/maps_{lang}"), age(force, d)),
                raw_json(format!("hideout-{mode}-items.json"), format!("{mode}/items"), age(force, 3 * HOUR)),
                raw_json(format!("hideout-{mode}-items_{lang}.json"), format!("{mode}/items_{lang}"), age(force, d)),
            )?;
            note_raid_minutes(&maps);
            let (bosses, ammo) = tokio::task::spawn_blocking(move || {
                (extradata::bosses_from_raw(&maps, &maps_l), extradata::ammo_from_raw(&items, &items_l))
            })
            .await?;
            Ok(json!({ "mode": mode, "bosses": bosses, "ammo": ammo, "fetchedAt": now_ms() }))
        })
        .await
}

/// data:guns — weapons and the mods that fit them (gun builder), from the cached item list; in memory 30 min
pub async fn guns(mode: &str, lang: &str) -> Result<Arc<Value>> {
    GUNS_MEM
        .get(&format!("{mode}|{lang}"), false, Some(MIN30), || async {
            let (items, items_l) =
                tokio::try_join!(hget(mode, "items".into(), false, 3 * HOUR), hget(mode, format!("items_{lang}"), false, 24 * HOUR))?;
            let g = tokio::task::spawn_blocking(move || {
                let mut g = crate::guns::build_guns(&items, &items_l);
                g["gear"] = crate::gear::build_gear(&items, &items_l);
                g
            })
            .await?;
            Ok(g)
        })
        .await
}

/// itemNameCandidates — `[{ key, names: [name, short] }]` (from the item database)
/// data:itemInfo — one item's in-game description, weight, size and plain stats (ammo, armor, meds…),
/// from the same cached tarkov.dev files as the item list. Lists of slots, grids and zones are left out.
pub async fn item_info(mode: &str, lang: &str, id: &str) -> Result<Value> {
    let (items, items_l) =
        tokio::try_join!(hget(mode, "items".into(), false, 3 * HOUR), hget(mode, format!("items_{lang}"), false, 24 * HOUR))?;
    let il = js::data(&items_l);
    let it = js::get(crate::js::at(items.get("data"), "items"), id).ok_or_else(|| anyhow!("unknown item"))?;
    let mut props = Map::new();
    if let Some(Value::Object(p)) = it.get("properties") {
        for (k, v) in p {
            let keep = match v {
                Value::Number(_) | Value::Bool(_) | Value::String(_) => true,
                Value::Array(a) => !a.is_empty() && a.iter().all(Value::is_string),
                _ => false,
            };
            if keep {
                props.insert(k.clone(), v.clone());
            }
        }
    }
    Ok(json!({
        "desc": nullish(js::get(il, &to_str(it.get("description"))), None).cloned().unwrap_or(Value::Null),
        "weight": it.get("weight").cloned().unwrap_or(Value::Null),
        "w": it.get("width").cloned().unwrap_or(Value::Null),
        "h": it.get("height").cloned().unwrap_or(Value::Null),
        "image": it.get("image512pxLink").cloned().unwrap_or(Value::Null),
        "props": props,
    }))
}
pub async fn item_name_candidates(mode: &str, lang: &str) -> Result<Arc<Value>> {
    NAME_CANDS
        .get(&format!("{mode}|{lang}"), false, None, || async {
            let db = item_db(mode, lang, false).await?;
            let list: Vec<Value> = entries(db.get("items"))
                .into_iter()
                .map(|(key, it)| {
                    let names: Vec<Value> =
                        [it.get("name"), it.get("short")].into_iter().filter(|v| truthy(*v)).map(|v| v.unwrap().clone()).collect();
                    json!({ "key": key, "names": names })
                })
                .collect();
            Ok(Value::Array(list))
        })
        .await
}

/// slotCandidates(all) — short names for the kit check (plus English short names if the language is not English)
pub async fn slot_candidates(mode: &str, lang: &str, all: bool) -> Result<Value> {
    let v = SLOT_CANDS
        .get(&format!("{mode}|{lang}"), false, None, || async {
            let db = item_db(mode, lang, false).await?;
            let mut en: HashMap<String, Value> = HashMap::new();
            if lang != "en" {
                let r = tokio::try_join!(hget(mode, "items".into(), false, 24 * HOUR), hget(mode, "items_en".into(), false, 24 * HOUR));
                if let Ok((raw, loc)) = r {
                    let l = js::data(&loc);
                    for (id, it) in entries(js::at(raw.get("data"), "items")) {
                        let s = js::get(l, &to_str(it.get("shortName")));
                        if truthy(s) {
                            en.insert(id, s.unwrap().clone());
                        }
                    }
                }
            }
            let mut list = Vec::new();
            let mut everything = Vec::new();
            for (key, it) in entries(db.get("items")) {
                let mut names: Vec<Value> = Vec::new();
                for n in [it.get("short"), en.get(&key)] {
                    if truthy(n) && !names.contains(n.unwrap()) {
                        names.push(n.unwrap().clone());
                    }
                }
                if names.is_empty() {
                    continue;
                }
                let e = json!({ "key": key, "names": names });
                everything.push(e.clone());
                let ty: Vec<&Value> = arr(it.get("types")).iter().filter(|t| *t != "noFlea").collect();
                if ty.is_empty() || ty.iter().any(|t| *t == "gun" || *t == "wearable" || *t == "container") {
                    list.push(e);
                }
            }
            Ok(json!({ "list": list, "all": everything }))
        })
        .await?;
    Ok(v.get(if all { "all" } else { "list" }).cloned().unwrap_or(json!([])))
}

/// taskNameCandidates — `[{ key, names }]` (quest names; plus English names if the language is not English)
pub async fn task_name_candidates(mode: &str, lang: &str) -> Result<Value> {
    let t = tasks(mode, lang, false).await?;
    let mut by_id: Vec<(Value, Vec<Value>)> = Vec::new();
    for x in arr(t.get("data").and_then(|d| d.get("tasks"))) {
        let id = x.get("id").cloned().unwrap_or(Value::Null);
        let name = x.get("name").cloned().unwrap_or(Value::Null);
        match by_id.iter_mut().find(|(k, _)| *k == id) {
            Some((_, v)) => *v = vec![name], // new Map(): the last record wins
            None => by_id.push((id, vec![name])),
        }
    }
    if lang != "en" {
        let m = mode.to_string();
        let r = cached_fetch(&format!("tasks-v7-{mode}-en.json"), 6 * HOUR, move || async move {
            Ok(serde_json::to_string(&tarkovdata::load_tasks(&m, "en").await?)?)
        })
        .await;
        if let Ok(r) = r {
            if let Ok(v) = serde_json::from_str::<Value>(&r.data) {
                for x in arr(v.get("tasks")) {
                    let id = x.get("id").cloned().unwrap_or(Value::Null);
                    let name = x.get("name").cloned().unwrap_or(Value::Null);
                    if let Some((_, names)) = by_id.iter_mut().find(|(k, _)| *k == id) {
                        if !names.contains(&name) {
                            names.push(name);
                        }
                    }
                }
            }
        }
    }
    Ok(Value::Array(
        by_id
            .into_iter()
            .map(|(k, names)| json!({ "key": k, "names": names.into_iter().filter(|n| truthy(Some(n))).collect::<Vec<_>>() }))
            .collect(),
    ))
}
