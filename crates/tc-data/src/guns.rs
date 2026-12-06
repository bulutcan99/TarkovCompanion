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

/// A preset's parts (without the gun itself)
fn preset_parts(pr: &Value, gun: &str) -> Vec<Value> {
    arr(pr.get("containsItems"))
        .iter()
        .filter_map(|c| {
            let iid = to_str(c.get("item").and_then(|i| if i.is_string() { Some(i) } else { i.get("id") }));
            (iid != gun).then_some(json!(iid))
        })
        .collect()
}

/// `build_guns(items, items_l)` -> `{ guns: [...], mods: { id: {...} } }`
/// - gun: `{ id, name, short, icon, img, cls, caliber, ergo, rv, rh, weight, rate, slots, preset: [ids] }`
/// - mod: `{ name, short, icon, ergo, rm (recoil modifier in %), weight, slots, conf: [ids], cslots: [slot nameIds],
///   acc (accuracy modifier in %), vel (muzzle velocity modifier in %), cat / catName (handbook category), cap (magazine
///   capacity), zoom (strongest scope zoom), sup (a suppressor) }`
/// - gun also: `variants: [{ id, name, default, parts }]` (every preset), `modes` (fire modes), `vel`, `ammo`, `defAmmo`
/// - ammo: `{ id: { name, short, icon, speed (m/s), dmg, pen, acc (%), rm (%) } }`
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
    let mut want_ammo: HashSet<String> = HashSet::new();
    // every preset of each gun (base item -> [(preset id, preset)])
    let mut presets_of: HashMap<String, Vec<(String, &Value)>> = HashMap::new();
    for (pid, pr) in entries(all) {
        let base = to_str(at(pr.get("properties"), "baseItem"));
        if !base.is_empty() && base != "null" {
            presets_of.entry(base).or_default().push((pid, pr));
        }
    }
    let first_cat = |it: &Value| {
        arr(it.get("handbookCategories")).first().and_then(|c| {
            let cid = if c.is_string() { to_str(Some(c)) } else { to_str(c.get("id")) };
            cat_nn.get(&cid).cloned()
        })
    };
    let mut guns = Vec::new();
    for (id, it) in entries(all) {
        let Some(p) = it.get("properties").filter(|p| to_str(p.get("propertiesType")) == "ItemPropertiesWeapon") else { continue };
        let Some((nn, cls)) = first_cat(it) else {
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
        let preset: Vec<Value> = js::get(all, &to_str(p.get("defaultPreset"))).map(|pr| preset_parts(pr, &id)).unwrap_or_default();
        let def = to_str(p.get("defaultPreset"));
        let mut variants: Vec<Value> = presets_of
            .get(&id)
            .map(|v| v.iter().map(|(pid, pr)| json!({ "id": pid, "name": name(il, pr, "name"), "default": *pid == def, "parts": preset_parts(pr, &id) })).collect())
            .unwrap_or_default();
        variants.sort_by_key(|v| (!v["default"].as_bool().unwrap_or(false), to_str(v.get("name"))));
        let ammo: Vec<Value> = arr(p.get("allowedAmmo")).to_vec();
        for a in &ammo {
            want_ammo.insert(to_str(Some(a)));
        }
        guns.push(json!({
            "id": id,
            "name": name(il, it, "name"),
            "short": name(il, it, "shortName"),
            "icon": it.get("iconLink"),
            // the gun as it's sold (its default preset's picture), else the bare gun
            "img": js::get(all, &def).and_then(|pr| pr.get("image512pxLink")).filter(|v| truthy(Some(v))).or(it.get("image512pxLink")).or(it.get("baseImageLink")),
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
            "variants": variants,
            "modes": p.get("fireModes").cloned().unwrap_or(json!([])),
            "vel": it.get("velocity").cloned().unwrap_or(json!(0)),
            "ammo": ammo,
            "defAmmo": p.get("defaultAmmo"),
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
        let (cat, cat_name) = first_cat(it).unwrap_or_default();
        // the strongest zoom of a scope (zoomLevels: one list per sight mode)
        let zoom = arr(p.and_then(|p| p.get("zoomLevels")))
            .iter()
            .flat_map(|z| arr(Some(z)).iter().map(|v| to_num(Some(v))).collect::<Vec<_>>())
            .fold(0.0_f64, f64::max);
        // accuracy in % (properties holds a fraction, the item itself a percentage)
        let acc = match p.and_then(|p| p.get("accuracyModifier")) {
            Some(v) => to_num(Some(v)) * 100.0,
            None => to_num(it.get("accuracyModifier")),
        };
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
                "acc": r2(acc),
                "vel": r2(to_num(it.get("velocity"))),
                "cat": cat,
                "catName": if cat_name.is_null() { json!("") } else { cat_name },
                "cap": p.and_then(|p| p.get("capacity")).cloned().unwrap_or(Value::Null),
                "zoom": zoom,
                "sup": arr(it.get("types")).iter().any(|t| t == "suppressor"),
            }),
        );
    }
    guns.sort_by_key(|a| to_str(a.get("name")));
    let mut ammo = Map::new();
    for aid in want_ammo {
        let Some(it) = js::get(all, &aid) else { continue };
        let p = it.get("properties");
        let n = |k: &str| p.and_then(|p| p.get(k)).map(|v| to_num(Some(v))).unwrap_or(0.0);
        ammo.insert(
            aid,
            json!({
                "name": name(il, it, "name"),
                "short": name(il, it, "shortName"),
                "icon": it.get("iconLink"),
                "speed": n("initialSpeed"),
                "dmg": n("damage"),
                "pen": n("penetrationPower"),
                "acc": r2(n("accuracyModifier") * 100.0),
                "rm": r2(n("recoilModifier") * 100.0),
            }),
        );
    }
    json!({ "guns": guns, "mods": mods, "ammo": ammo })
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
                         "defaultPreset": "p", "allowedAmmo": ["a1"], "slots": [{ "id": "s1", "nameId": "mod_stock", "required": true, "filters": { "allowedItems": ["m1"] } },
                                                         { "id": "s2", "nameId": "mod_empty", "filters": { "allowedItems": [] } }] } },
                "f": { "id": "f", "name": "f", "handbookCategories": ["c2"], "properties": { "propertiesType": "ItemPropertiesWeapon",
                         "slots": [{ "id": "s", "filters": { "allowedItems": ["m1"] } }] } },
                "m1": { "id": "m1", "name": "m1", "conflictingItems": ["m2"], "velocity": 2.5, "properties": { "ergonomics": 5, "recoilModifier": -0.12, "accuracyModifier": -0.03,
                         "slots": [{ "id": "s3", "nameId": "mod_pad", "filters": { "allowedItems": ["m2"] } }] } },
                "m2": { "id": "m2", "name": "m2", "properties": { "ergonomics": -1, "recoilModifier": 0 } },
                "a1": { "id": "a1", "name": "a1", "properties": { "propertiesType": "ItemPropertiesAmmo", "initialSpeed": 900, "accuracyModifier": 0.05 } },
                "p": { "id": "p", "name": "p", "properties": { "baseItem": "g" }, "containsItems": [{ "item": "g", "count": 1 }, { "item": "m1", "count": 1 }] }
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
        assert_eq!(r["mods"]["m1"]["acc"], json!(-3.0));
        assert_eq!(r["mods"]["m1"]["vel"], json!(2.5));
        assert_eq!(guns[0]["variants"], json!([{ "id": "p", "name": null, "default": true, "parts": ["m1"] }]));
        assert_eq!(r["ammo"]["a1"]["speed"], json!(900.0));
        assert_eq!(r["ammo"]["a1"]["acc"], json!(5.0));
    }
}
