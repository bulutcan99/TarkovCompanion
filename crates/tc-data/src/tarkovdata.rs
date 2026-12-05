//! src/tarkovdata.js: quests + maps. Primary: json.tarkov.dev files. Fallback: GraphQL (api.tarkov.dev, retired in 2026).
use crate::js::{self, arr, at, entries, nullish, or, to_str, truthy, values, Obj};
use crate::maplayers::get_text;
use anyhow::{anyhow, Result};
use serde_json::{json, Value};
use std::collections::HashMap;
use tc_core::T;

pub const API_URL: &str = "https://api.tarkov.dev/graphql";
/// json.tarkov.dev modes (verified 2026-12-03)
pub const JSON_MODES: [&str; 3] = ["regular", "pve", "pvp-season"];

pub fn tasks_query(game_mode: &str, lang: &str) -> String {
    format!(
        r#"{{
    maps(lang: {lang}, gameMode: {game_mode}) {{ id name normalizedName nameId }}
    tasks(lang: {lang}, gameMode: {game_mode}) {{
      id name normalizedName wikiLink minPlayerLevel kappaRequired lightkeeperRequired factionName
      trader {{ name normalizedName }}
      map {{ normalizedName name }}
      taskRequirements {{ task {{ id }} status }}
      objectives {{ id type description optional maps {{ normalizedName }} }}
      experience
      finishRewards {{ items {{ item {{ id }} count }} traderStanding {{ trader {{ name }} standing }} }}
    }}
  }}"#
    )
}

/// `fromGraphql(gameMode, lang)`
pub async fn from_graphql(game_mode: &str, lang: &str) -> Result<Value> {
    let body = serde_json::to_string(&json!({ "query": tasks_query(game_mode, lang) }))?;
    let res = tc_core::HTTP
        .post(API_URL)
        .header("Content-Type", "application/json")
        .header("Accept", "application/json")
        .body(body)
        .send()
        .await?;
    let status = res.status().as_u16();
    let text = res.text().await?;
    graphql_response(status, &text)
}

/// The response-handling part of fromGraphql (HTTP status + body) — testable without network
pub fn graphql_response(status: u16, text: &str) -> Result<Value> {
    let mut j: Value = serde_json::from_str(text).map_err(|_| anyhow!(T!("GraphQL yanıtı okunamadı (HTTP {status})", status = status)))?;
    if !(200..300).contains(&status) || !truthy(at(j.get("data"), "tasks")) {
        let e = match j.get("errors") {
            Some(e) if truthy(Some(e)) => serde_json::to_string(e)?,
            _ => status.to_string(),
        };
        return Err(anyhow!("GraphQL: {e}"));
    }
    let data = j.get_mut("data").and_then(Value::as_object_mut).ok_or_else(|| anyhow!("GraphQL: data"))?;
    if let Some(Value::Array(tasks)) = data.get_mut("tasks") {
        for t in tasks.iter_mut() {
            let Some(t) = t.as_object_mut() else { continue };
            let fr = t.get("finishRewards").cloned().filter(|v| truthy(Some(v)));
            let fr = fr.as_ref();
            let items: Vec<Value> = arr(at(fr, "items"))
                .iter()
                .map(|r| (at(r.get("item"), "id"), r.get("count")))
                .filter(|(id, _)| truthy(*id))
                .map(|(id, c)| Obj::new().opt("id", id).opt("count", c).build())
                .collect();
            let standing: Vec<Value> = arr(at(fr, "traderStanding"))
                .iter()
                .map(|r| Obj::new().opt("trader", at(r.get("trader"), "name")).opt("value", r.get("standing")).build())
                .collect();
            t.insert("rewards".into(), json!({ "items": items, "standing": standing }));
            t.shift_remove("finishRewards");
        }
    }
    let mut out = data.clone();
    out.insert("source".into(), json!("api.tarkov.dev (GraphQL)"));
    Ok(Value::Object(out))
}

async fn get_json(path: String) -> Result<Value> {
    let t = get_text(&path).await?;
    Ok(serde_json::from_str(&t)?)
}

fn objective_places(o: &Value, map_nn: &HashMap<String, Value>) -> Option<Value> {
    let nn = |id: Option<&Value>| map_nn.get(&to_str(id)).filter(|v| truthy(Some(v))).cloned();
    let mut places = Vec::new();
    for z in arr(o.get("zones")) {
        if truthy(z.get("position")) {
            if let Some(m) = nn(z.get("map")) {
                places.push(json!({ "map": m, "position": z.get("position").unwrap(), "outline": or(z.get("outline"), None).cloned().unwrap_or(Value::Null) }));
            }
        }
    }
    for pl in arr(o.get("possibleLocations")) {
        for p in arr(pl.get("positions")) {
            if let Some(m) = nn(pl.get("map")) {
                places.push(json!({ "map": m, "position": p, "outline": null, "possible": true }));
            }
        }
    }
    if places.is_empty() {
        None
    } else {
        Some(Value::Array(places))
    }
}

/// `fromJson(gameMode, lang)`: the same format from the json.tarkov.dev files
pub async fn from_json(game_mode: &str, lang: &str) -> Result<Value> {
    let mode = if JSON_MODES.contains(&game_mode) { game_mode } else { "regular" };
    let (tasks, tasks_l, maps, maps_l, traders, traders_l) = tokio::try_join!(
        get_json(format!("{mode}/tasks")),
        get_json(format!("{mode}/tasks_{lang}")),
        get_json(format!("{mode}/maps")),
        get_json(format!("{mode}/maps_{lang}")),
        get_json(format!("{mode}/traders")),
        get_json(format!("{mode}/traders_{lang}")),
    )?;
    let mut out = from_json_parts(mode, &tasks, &tasks_l, &maps, &maps_l, &traders, &traders_l);
    // Prestige levels and their conditions (level, quests, hideout, roubles…), for the Overview's prestige card
    let mut prestige: Vec<Value> = js::data(&tasks)
        .and_then(|d| d.get("prestige"))
        .map(|p| match p {
            Value::Object(o) => o.values().cloned().collect(),
            Value::Array(a) => a.clone(),
            _ => vec![],
        })
        .unwrap_or_default()
        .into_iter()
        .map(|p| json!({ "level": p.get("prestigeLevel"), "conditions": p.get("conditions") }))
        .collect();
    prestige.sort_by_key(|p| p["level"].as_i64().unwrap_or(0));
    if let Some(o) = out.as_object_mut() {
        o.insert("prestige".into(), Value::Array(prestige));
    }
    Ok(out)
}

/// The conversion part of fromJson (from the 6 downloaded files); `mode` must be one of JSON_MODES
pub fn from_json_parts(
    mode: &str,
    tasks: &Value,
    tasks_l: &Value,
    maps: &Value,
    maps_l: &Value,
    traders: &Value,
    traders_l: &Value,
) -> Value {
    let tl = js::data(tasks_l);
    let ml = js::data(maps_l);
    let trl = js::data(traders_l);
    let tr = |k: Option<&Value>| -> Option<Value> {
        match k {
            None | Some(Value::Null) => k.cloned(),
            Some(_) => nullish(js::get(tl, &to_str(k)), k).cloned(),
        }
    };

    // id -> (normalizedName, name)
    let mut map_by_id: HashMap<String, (Option<Value>, Option<Value>)> = HashMap::new();
    let mut map_nn: HashMap<String, Value> = HashMap::new();
    let mut out_maps = Vec::new();
    for m in values(at(maps.get("data"), "maps")) {
        let name = nullish(js::get(ml, &to_str(m.get("name"))), m.get("name"));
        let o = Obj::new()
            .opt("id", m.get("id"))
            .opt("name", name)
            .opt("normalizedName", m.get("normalizedName"))
            .opt("nameId", m.get("nameId"))
            .opt("scenePath", m.get("scenePath"))
            .build();
        let id = to_str(m.get("id"));
        map_by_id.insert(id.clone(), (m.get("normalizedName").cloned(), name.cloned()));
        map_nn.insert(id, m.get("normalizedName").cloned().unwrap_or(Value::Null));
        out_maps.push(o);
    }
    let mut trader_by_id: HashMap<String, Value> = HashMap::new();
    for (id, t) in entries(js::data(traders)) {
        let idv = json!(id);
        let name = nullish(nullish(js::get(trl, &to_str(t.get("name"))), t.get("name")), Some(&idv)).cloned().unwrap();
        let nn = match t.get("normalizedName") {
            v if truthy(v) => v.cloned().unwrap(),
            _ => json!(to_str(Some(&name)).to_lowercase()),
        };
        trader_by_id.insert(id, json!({ "name": name, "normalizedName": nn }));
    }
    let map_ref = |id: Option<&Value>| -> Value {
        match map_by_id.get(&to_str(id)) {
            Some((nn, name)) => Obj::new().opt_owned("normalizedName", nn.clone()).opt_owned("name", name.clone()).build(),
            None => Value::Null,
        }
    };
    let mut out_tasks = Vec::new();
    for t in values(at(tasks.get("data"), "tasks")) {
        let trader = match trader_by_id.get(&to_str(t.get("trader"))) {
            Some(v) => v.clone(),
            None => Obj::new().opt("name", t.get("trader")).build(),
        };
        let fr = t.get("finishRewards");
        let r_items: Vec<Value> =
            arr(at(fr, "items")).iter().map(|r| Obj::new().opt("id", r.get("item")).opt("count", r.get("count")).build()).collect();
        let r_standing: Vec<Value> = arr(at(fr, "traderStanding"))
            .iter()
            .map(|r| {
                let n = trader_by_id.get(&to_str(r.get("trader"))).and_then(|x| x.get("name"));
                Obj::new().opt("trader", or(n, r.get("trader"))).opt("value", r.get("standing")).build()
            })
            .collect();
        let mut o = Obj::new()
            .opt("id", t.get("id"))
            .opt_owned("name", tr(t.get("name")))
            .opt("normalizedName", t.get("normalizedName"))
            .opt("wikiLink", t.get("wikiLink"))
            .opt("minPlayerLevel", t.get("minPlayerLevel"))
            .set("kappaRequired", truthy(t.get("kappaRequired")))
            .set("lightkeeperRequired", truthy(t.get("lightkeeperRequired")))
            .set("trader", trader)
            .set("experience", or(t.get("experience"), None).cloned().unwrap_or(json!(0)))
            .set("rewards", json!({ "items": r_items, "standing": r_standing }))
            .set("map", if truthy(t.get("map")) { map_ref(t.get("map")) } else { Value::Null })
            .set(
                "taskRequirements",
                arr(t.get("taskRequirements"))
                    .iter()
                    .map(|r| Obj::new().set("task", Obj::new().opt("id", r.get("task")).build()).opt("status", r.get("status")).build())
                    .collect::<Vec<_>>(),
            );
        let dmin = t.get("availableDelaySecondsMin");
        if truthy(dmin) {
            o = o.opt("delayMin", dmin).opt("delayMax", or(t.get("availableDelaySecondsMax"), dmin));
        }
        // BEAR- or USEC-only quests (most are "Any", which is left out)
        if let Some(f) = t.get("factionName").and_then(Value::as_str).filter(|f| matches!(*f, "BEAR" | "USEC")) {
            o = o.set("faction", json!(f));
        }
        if !arr(t.get("otherRequirements")).is_empty() {
            o = o.set("otherReq", true);
        }
        let objectives: Vec<Value> = arr(t.get("objectives"))
            .iter()
            .map(|ob| {
                let maps: Vec<Value> = arr(ob.get("maps")).iter().map(|x| map_ref(Some(x))).filter(|v| truthy(Some(v))).collect();
                Obj::new()
                    .opt("id", ob.get("id"))
                    .opt("type", ob.get("type"))
                    .opt_owned("description", tr(ob.get("description")))
                    .set("optional", truthy(ob.get("optional")))
                    .opt("count", ob.get("count"))
                    .set("maps", maps)
                    .opt_owned("places", objective_places(ob, &map_nn))
                    .build()
            })
            .collect();
        out_tasks.push(o.set("objectives", objectives).build());
    }
    json!({ "maps": out_maps, "tasks": out_tasks, "source": format!("json.tarkov.dev ({mode})") })
}

/// `loadTasks(gameMode, lang)`: `{ maps, tasks, source, note? }`
pub async fn load_tasks(game_mode: &str, lang: &str) -> Result<Value> {
    // json.tarkov.dev is the main source (it has every mode). The GraphQL API was retired in 2026;
    // it is only tried if the JSON files can't be fetched.
    match from_json(game_mode, lang).await {
        Ok(d) => Ok(d),
        Err(e1) if ["regular", "pve"].contains(&game_mode) => match from_graphql(game_mode, lang).await {
            Ok(mut g) => {
                if let Some(o) = g.as_object_mut() {
                    o.insert("note".into(), json!(T!("json.tarkov.dev erişilemedi ({err}); GraphQL API kullanıldı.", err = e1)));
                }
                Ok(g)
            }
            Err(e2) => Err(anyhow!("{e1} / {e2}")),
        },
        Err(e) => Err(e),
    }
}

/// loadTasks: adds objective locations, counts and delays from json.tarkov.dev to the GraphQL result
pub fn merge_json_extras(g: &mut Value, j: &Value) {
    let mut places: HashMap<String, Value> = HashMap::new();
    let mut counts: HashMap<String, Value> = HashMap::new();
    let mut extra: HashMap<String, &Value> = HashMap::new();
    for t in arr(j.get("tasks")) {
        for o in arr(t.get("objectives")) {
            if truthy(o.get("places")) {
                places.insert(to_str(o.get("id")), o["places"].clone());
            }
            if truthy(o.get("count")) {
                counts.insert(to_str(o.get("id")), o["count"].clone());
            }
        }
        extra.insert(to_str(t.get("id")), t);
    }
    let Some(Value::Array(tasks)) = g.get_mut("tasks") else { return };
    for t in tasks.iter_mut() {
        if let Some(Value::Array(objs)) = t.get_mut("objectives") {
            for o in objs.iter_mut() {
                let id = to_str(o.get("id"));
                if let Some(om) = o.as_object_mut() {
                    if let Some(p) = places.get(&id) {
                        om.insert("places".into(), p.clone());
                    }
                    if let Some(c) = counts.get(&id) {
                        om.insert("count".into(), c.clone());
                    }
                }
            }
        }
        let id = to_str(t.get("id"));
        if let (Some(x), Some(tm)) = (extra.get(&id), t.as_object_mut()) {
            if truthy(x.get("delayMin")) {
                tm.insert("delayMin".into(), x.get("delayMin").cloned().unwrap_or(Value::Null));
                if let Some(dm) = x.get("delayMax") {
                    tm.insert("delayMax".into(), dm.clone());
                } else {
                    tm.shift_remove("delayMax"); // Object.assign writes undefined
                }
            }
            if x.get("otherReq").is_some_and(|v| truthy(Some(v))) {
                tm.insert("otherReq".into(), json!(true));
            }
        }
    }
}
