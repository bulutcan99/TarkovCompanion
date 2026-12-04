//! src/maplayers.js: json.tarkov.dev/<mod>/maps (+ çeviriler, eşya adları) -> harita başına sade katman listesi.
use crate::js::{self, arr, at, num, or, to_num, to_str, truthy, values, Obj};
use anyhow::{anyhow, Result};
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Value};
use tc_core::T;

pub const JSON_BASE: &str = "https://json.tarkov.dev";

/// `getText(path)`: json.tarkov.dev/<path> metni
pub async fn get_text(path: &str) -> Result<String> {
    let res = tc_core::HTTP.get(format!("{JSON_BASE}/{path}")).send().await?;
    if !res.status().is_success() {
        return Err(anyhow!("json.tarkov.dev/{path} HTTP {}", res.status().as_u16()));
    }
    Ok(res.text().await?)
}

/// `P(p)`: `p ? { x: +p.x, y: +p.y, z: +p.z } : null`
pub(crate) fn pt(p: Option<&Value>) -> Value {
    if !truthy(p) {
        return Value::Null;
    }
    json!({ "x": num(to_num(at(p, "x"))), "y": num(to_num(at(p, "y"))), "z": num(to_num(at(p, "z"))) })
}
/// `a || "metin"`
fn or3(a: Option<&Value>, f: impl FnOnce() -> String) -> Value {
    if truthy(a) {
        a.cloned().unwrap()
    } else {
        Value::String(f())
    }
}
fn outline(o: Option<&Value>) -> Value {
    match o {
        Some(Value::Array(a)) if !a.is_empty() => Value::Array(a.iter().map(|x| pt(Some(x))).collect()),
        _ => Value::Null,
    }
}

const MONEY: [(&str, &str); 3] = [("5449016a4bdc2d6f028b456f", "₽"), ("5696686a4bdc2da3298b456a", "$"), ("569668774bdc2da2298b4568", "€")];
static COOP: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)co-?op").unwrap());
static KNOWN_REQ: Lazy<Vec<(Regex, &'static str)>> = Lazy::new(|| {
    vec![
        (Regex::new(r"(?i)cliff descent").unwrap(), "Paracord + Red Rebel buz kazması gerekir; zırhlı yelek giyilemez"),
        (Regex::new(r"(?i)sewer manhole").unwrap(), "Sırt çantasıyla geçilmez"),
    ]
});

fn extract_req(e: &Value, name: &str, il: Option<&Value>) -> Value {
    let mut out: Vec<Value> = Vec::new();
    let t = e.get("transferItem");
    let item = at(t, "item");
    if truthy(item) {
        let item_s = to_str(item);
        let count = at(t, "count");
        if let Some((_, sym)) = MONEY.iter().find(|(id, _)| *id == item_s) {
            let amount = format!("{} {}", js::to_locale_string(to_num(count), tc_core::i18n::locale()), sym);
            out.push(json!({ "kind": "pay", "text": T!("Öde: {amount}", amount = amount) }));
        } else {
            let nm = js::get(il, &format!("{item_s} Name"));
            let nm = if truthy(nm) { to_str(nm) } else { T!("özel eşya") };
            let cnt = if to_num(count) > 1.0 { format!(" ×{}", to_str(count)) } else { String::new() };
            out.push(json!({ "kind": "item", "item": item.cloned().unwrap(), "text": T!("Gerekli: {item}", item = format!("{nm}{cnt}")) }));
        }
    }
    if COOP.is_match(name) {
        out.push(json!({ "kind": "coop", "text": T!("Co-op: PMC ile oyuncu Scav birlikte gelmeli") }));
    }
    for (re, text) in KNOWN_REQ.iter() {
        if re.is_match(name) {
            out.push(json!({ "kind": "known", "text": T!(text) }));
        }
    }
    let mut res: Vec<Value> = Vec::new();
    for r in out {
        if !res.iter().any(|x| x.get("text") == r.get("text")) {
            res.push(r);
        }
    }
    Value::Array(res)
}

/// `buildLayers(raw, normalizedName)`; raw = `{ maps, mapsL, itemsL }` (çözümlenmiş JSON). Harita yoksa `Value::Null`.
pub fn build_layers(raw: &Value, normalized_name: &str) -> Value {
    let ml = raw.get("mapsL").and_then(js::data);
    let il = raw.get("itemsL").and_then(js::data);
    let tr = |k: Option<&Value>| -> Value {
        match k {
            None | Some(Value::Null) => json!(""),
            Some(kv) => js::nullish(js::get(ml, &to_str(k)), Some(kv)).cloned().unwrap(),
        }
    };
    let mdata = raw.get("maps").and_then(|m| m.get("data"));
    let container_types = or(at(mdata, "lootContainers"), None);
    let all_maps = values(at(mdata, "maps"));
    let Some(m) = all_maps.iter().find(|x| x.get("normalizedName").and_then(Value::as_str) == Some(normalized_name)) else {
        return Value::Null;
    };
    let map_name = |id: Option<&Value>| -> Value {
        match all_maps.iter().find(|x| x.get("id") == id) {
            Some(t) => tr(t.get("name")),
            None => json!(""),
        }
    };
    let extracts: Vec<Value> = values(m.get("extracts"))
        .into_iter()
        .map(|e| {
            let name = tr(e.get("name"));
            let req = extract_req(e, &to_str(Some(&name)), il);
            Obj::new()
                .set("name", name)
                .set("faction", or(e.get("faction"), None).cloned().unwrap_or(json!("shared")))
                .set("position", pt(e.get("position")))
                .set("outline", outline(e.get("outline")))
                .opt("top", e.get("top"))
                .opt("bottom", e.get("bottom"))
                .set("req", req)
                .build()
        })
        .collect();
    let transits: Vec<Value> = values(m.get("transits"))
        .into_iter()
        .map(|t| {
            let mn = map_name(t.get("map"));
            let target = if truthy(Some(&mn)) { mn } else { tr(t.get("description")) };
            Obj::new()
                .set("name", T!("Geçiş → {map}", map = to_str(Some(&target))))
                .set("position", pt(t.get("position")))
                .set("outline", outline(t.get("outline")))
                .opt("top", t.get("top"))
                .opt("bottom", t.get("bottom"))
                .build()
        })
        .collect();
    let spawns: Vec<Value> = values(m.get("spawns"))
        .into_iter()
        .filter(|s| arr(s.get("categories")).iter().any(|c| c == "player"))
        .map(|s| {
            Obj::new()
                .set("position", pt(s.get("position")))
                .set("sides", or(s.get("sides"), None).cloned().unwrap_or(json!([])))
                .opt("zone", s.get("zoneName"))
                .build()
        })
        .collect();
    let locks: Vec<Value> = values(m.get("locks"))
        .into_iter()
        .map(|l| {
            let key = to_str(l.get("key"));
            let name = or3(or(js::get(il, &format!("{key} Name")), js::get(il, &format!("{key} ShortName"))), || T!("Anahtar"));
            Obj::new()
                .set("name", name)
                .opt("lockType", l.get("lockType"))
                .set("needsPower", truthy(l.get("needsPower")))
                .opt("keyId", l.get("key"))
                .set("position", pt(l.get("position")))
                .build()
        })
        .collect();
    let hazards: Vec<Value> = values(m.get("hazards"))
        .into_iter()
        .map(|h| {
            Obj::new()
                .set("name", tr(h.get("name")))
                .opt("type", h.get("hazardType"))
                .set("position", pt(h.get("position")))
                .set("outline", outline(h.get("outline")))
                .build()
        })
        .collect();
    let containers: Vec<Value> = values(m.get("lootContainers"))
        .into_iter()
        .map(|c| {
            let t = js::get(container_types, &to_str(c.get("lootContainer")));
            let t = if truthy(t) { t } else { None };
            let ty = or(at(t, "normalizedName"), c.get("lootContainer"));
            let tn = tr(at(t, "name"));
            let name =
                if truthy(Some(&tn)) { tn } else { or(at(t, "normalizedName"), None).cloned().unwrap_or_else(|| json!(T!("Konteyner"))) };
            Obj::new().opt("type", ty).set("name", name).set("position", pt(c.get("position"))).build()
        })
        .collect();
    let stationary: Vec<Value> = values(m.get("stationaryWeapons"))
        .into_iter()
        .map(|s| {
            let id = to_str(s.get("stationaryWeapon"));
            let name = or3(or(js::get(il, &format!("{id} ShortName")), js::get(il, &format!("{id} Name"))), || T!("Sabit silah"));
            json!({ "name": name, "position": pt(s.get("position")) })
        })
        .collect();
    let switches: Vec<Value> =
        values(m.get("switches")).into_iter().map(|s| json!({ "name": tr(s.get("name")), "position": pt(s.get("position")) })).collect();
    let loose: Vec<Value> = values(m.get("lootLoose"))
        .into_iter()
        .filter(|l| truthy(l.get("position")) && l.get("items").is_some_and(Value::is_array))
        .map(|l| json!({ "position": pt(l.get("position")), "items": arr(l.get("items")).iter().take(60).cloned().collect::<Vec<_>>() }))
        .collect();
    json!({
        "map": normalized_name,
        "extracts": extracts,
        "transits": transits,
        "spawns": spawns,
        "locks": locks,
        "hazards": hazards,
        "containers": containers,
        "stationary": stationary,
        "switches": switches,
        "loose": loose,
    })
}
