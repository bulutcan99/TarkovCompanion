//! Weapons and their mods for the gun builder (renderer/guns.js), from the cached tarkov.dev item list.
//! A build's numbers: ergonomics = the gun's + every mod's; recoil = the gun's × (1 + the sum of the mods'
//! recoil modifiers). Checked against tarkov.dev's preset stats (387 of 401 match to the point).
use crate::js::{self, arr, at, entries, nullish, to_num, to_str, truthy};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};

/// Handbook classes left out: flare pistols, rocket launchers and the like have no build to make.
const SKIP_CLASSES: [&str; 1] = ["special-weapons"];

fn name(il: Option<&Value>, it: &Value, k: &str) -> Value {
    nullish(js::get(il, &to_str(it.get(k))), it.get("normalizedName")).cloned().unwrap_or(Value::Null)
}

fn r2(x: f64) -> Value {
    json!((x * 100.0).round() / 100.0)
}

/// The slots of a gun or mod: `[{ id, n (nameId), req, ok: [item ids] }]` (slots nothing fits are left out)
fn slots(p: Option<&Value>, mods: &mut HashSet<String>) -> Vec<Value> {
    arr(p.and_then(|p| p.get("slots")))
        .iter()
        .filter_map(|s| {
            let ok: Vec<String> = arr(at(s.get("filters"), "allowedItems")).iter().map(|v| to_str(Some(v))).collect();
            if ok.is_empty() {
                return None;
            }
            mods.extend(ok.iter().cloned());
            Some(json!({ "id": s.get("id"), "n": s.get("nameId"), "req": s.get("required").and_then(Value::as_bool).unwrap_or(false), "ok": ok }))
        })
        .collect()
}

/// `build_guns(items, items_l)` -> `{ guns: [...], mods: { id: {...} } }`
/// - gun: `{ id, name, short, icon, img, cls, caliber, ergo, rv, rh, weight, rate, slots, preset: [ids] }`
/// - mod: `{ name, short, icon, ergo, rm (recoil modifier, -0.05 = -5 %), weight, slots, conf: [ids], cslots: [slot nameIds] }`
pub fn build_guns(items: &Value, items_l: &Value) -> Value {
    let il = js::data(items_l);
    let data = items.get("data");
    let all = at(data, "items");
    // handbook class of a weapon: its first handbook category's normalized name
    let mut cat_nn: HashMap<String, (String, Value)> = HashMap::new();
    for (key, c) in entries(at(data, "handbookCategories")) {
        let id = if truthy(c.get("id")) { to_str(c.get("id")) } else { key };
        cat_nn.insert(id, (to_str(c.get("normalizedName")), name(il, c, "name")));
    }
    let mut want: HashSet<String> = HashSet::new();
    let mut guns = Vec::new();
    for (id, it) in entries(all) {
        let Some(p) = it.get("properties").filter(|p| to_str(p.get("propertiesType")) == "ItemPropertiesWeapon") else { continue };
        let Some((nn, cls)) = arr(it.get("handbookCategories")).first().and_then(|c| {
            let cid = if c.is_string() { to_str(Some(c)) } else { to_str(c.get("id")) };
            cat_nn.get(&cid).cloned()
        }) else {
            continue;
        };
        if SKIP_CLASSES.contains(&nn.as_str()) {
            continue;
        }
        let sl = slots(Some(p), &mut want);
        if sl.is_empty() {
            continue;
        }
        // the default preset's parts, to start a build from the gun as it's sold
        let preset: Vec<Value> = js::get(all, &to_str(p.get("defaultPreset")))
            .map(|pr| {
                arr(pr.get("containsItems"))
                    .iter()
                    .filter_map(|c| {
                        let iid = to_str(c.get("item").and_then(|i| if i.is_string() { Some(i) } else { i.get("id") }));
                        (iid != id).then_some(json!(iid))
                    })
                    .collect()
            })
            .unwrap_or_default();
        guns.push(json!({
            "id": id,
            "name": name(il, it, "name"),
            "short": name(il, it, "shortName"),
            "icon": it.get("iconLink"),
            "img": it.get("image512pxLink").or(it.get("baseImageLink")),
            "cls": cls,
            "clsKey": nn,
            "caliber": p.get("caliber"),
            "ergo": p.get("ergonomics"),
            "rv": p.get("recoilVertical"),
            "rh": p.get("recoilHorizontal"),
            "weight": it.get("weight"),
            "rate": p.get("fireRate"),
            "slots": sl,
            "preset": preset,
        }));
    }
    // every mod that fits somewhere, and the mods that fit on those (breadth first)
    let mut mods = Map::new();
    let mut queue: Vec<String> = want.iter().cloned().collect();
    while let Some(mid) = queue.pop() {
        if mods.contains_key(&mid) {
            continue;
        }
        let Some(it) = js::get(all, &mid) else { continue };
        let p = it.get("properties");
        let mut more = HashSet::new();
        let sl = slots(p, &mut more);
        queue.extend(more.into_iter().filter(|m| !mods.contains_key(m)));
        let n = |k: &str| p.and_then(|p| p.get(k)).map(|v| to_num(Some(v))).unwrap_or(0.0);
        let conf: Vec<Value> = arr(it.get("conflictingItems"))
            .iter()
            .map(|c| if c.is_string() { c.clone() } else { c.get("id").cloned().unwrap_or(Value::Null) })
            .filter(|c| !c.is_null())
            .collect();
        mods.insert(
            mid.clone(),
            json!({
                "name": name(il, it, "name"),
                "short": name(il, it, "shortName"),
                "icon": it.get("iconLink"),
                "ergo": r2(n("ergonomics")),
                "rm": r2(n("recoilModifier") * 100.0),
                "weight": it.get("weight"),
                "slots": sl,
                "conf": conf,
                "cslots": it.get("conflictingSlotIds").cloned().unwrap_or(json!([])),
            }),
        );
    }
    guns.sort_by_key(|a| to_str(a.get("name")));
    json!({ "guns": guns, "mods": mods })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gun_with_mods() {
        let items = json!({ "data": {
            "handbookCategories": [{ "id": "c1", "name": "c1", "normalizedName": "assault-rifles" }, { "id": "c2", "name": "c2", "normalizedName": "special-weapons" }],
            "items": {
                "g": { "id": "g", "name": "g", "shortName": "gs", "weight": 3.0, "handbookCategories": ["c1"],
                       "properties": { "propertiesType": "ItemPropertiesWeapon", "ergonomics": 50, "recoilVertical": 100, "recoilHorizontal": 200,
                         "defaultPreset": "p", "slots": [{ "id": "s1", "nameId": "mod_stock", "required": true, "filters": { "allowedItems": ["m1"] } },
                                                         { "id": "s2", "nameId": "mod_empty", "filters": { "allowedItems": [] } }] } },
                "f": { "id": "f", "name": "f", "handbookCategories": ["c2"], "properties": { "propertiesType": "ItemPropertiesWeapon",
                         "slots": [{ "id": "s", "filters": { "allowedItems": ["m1"] } }] } },
                "m1": { "id": "m1", "name": "m1", "conflictingItems": ["m2"], "properties": { "ergonomics": 5, "recoilModifier": -0.12,
                         "slots": [{ "id": "s3", "nameId": "mod_pad", "filters": { "allowedItems": ["m2"] } }] } },
                "m2": { "id": "m2", "name": "m2", "properties": { "ergonomics": -1, "recoilModifier": 0 } },
                "p": { "id": "p", "containsItems": [{ "item": "g", "count": 1 }, { "item": "m1", "count": 1 }] }
            } } });
        let l = json!({ "data": { "g": "Gun", "gs": "G", "m1": "Stock", "c1": "Assault rifles" } });
        let r = build_guns(&items, &l);
        let guns = r["guns"].as_array().unwrap();
        assert_eq!(guns.len(), 1, "special weapons are left out");
        assert_eq!(guns[0]["name"], "Gun");
        assert_eq!(guns[0]["cls"], "Assault rifles");
        assert_eq!(guns[0]["slots"].as_array().unwrap().len(), 1, "a slot nothing fits is left out");
        assert_eq!(guns[0]["preset"], json!(["m1"]));
        assert_eq!(r["mods"]["m1"]["rm"], json!(-12.0));
        assert_eq!(r["mods"]["m1"]["conf"], json!(["m2"]));
        assert!(r["mods"].get("m2").is_some(), "mods of mods are included");
    }
}
