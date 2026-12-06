//! Wearable gear for the loadout builder (renderer/loadout.js), from the cached tarkov.dev item list:
//! headwear, face cover, eyewear, headset, body armor, chest rig and backpack, with armor class, durability,
//! penalties, protected zones and what each one blocks. Armor numbers are the item as sold (with its default plates).
use crate::js::{self, arr, at, entries, nullish, to_num, to_str, truthy};
use serde_json::{json, Map, Value};

/// Item category -> loadout slot
const SLOTS: [(&str, &str); 7] = [
    ("5a341c4086f77401f2541505", "head"),
    ("5a341c4686f77469e155819e", "face"),
    ("5448e5724bdc2ddf718b4568", "eyes"),
    ("5645bcb74bdc2ded0b8b4578", "ears"),
    ("5448e54d4bdc2dcc718b4568", "armor"),
    ("5448e5284bdc2dcb718b4567", "rig"),
    ("5448e53e4bdc2d60728b4567", "back"),
];

fn r2(x: f64) -> Value {
    json!((x * 100.0).round() / 100.0)
}
fn pct(p: Option<&Value>, k: &str) -> Value {
    json!((to_num(at(p, k)) * 1000.0).round() / 10.0)
}

/// A zone name without its prefix: "Collider Type RibcageUp" -> "RibcageUp", "Armor Zone Plate_Granit_SAPI_chest" -> "plate"
fn zone(z: &str) -> String {
    if z.starts_with("Armor Zone") {
        "plate".into()
    } else {
        z.trim_start_matches("Collider Type ").to_string()
    }
}

/// `build_gear(items, items_l)` -> `{ slot: { id: {...} } }`, slot one of head, face, eyes, ears, armor, rig, back.
/// Item: `{ name, short, icon, img, cls (armor class, 0 = none), dur, mat, at (Light/Heavy/None), sp / tp / ep (speed,
/// turn and ergonomics penalty in %), w (kg), cap (grid cells), zones, plates (plate slots), ric (ricochet chance %),
/// deaf, blind (%), bh / be / bw (blocks headset / eyewear / headwear), conf (items it can't be worn with, as the game's
/// conflictingItems: an Altyn and most masks), cs (slots it can't be worn with) }`
pub fn build_gear(items: &Value, items_l: &Value) -> Value {
    let il = js::data(items_l);
    let all = at(items.get("data"), "items");
    let mut out: Map<String, Value> = SLOTS.iter().map(|(_, s)| (s.to_string(), json!({}))).collect();
    for (id, it) in entries(all) {
        let cats: Vec<String> =
            arr(it.get("categories")).iter().map(|c| if c.is_string() { to_str(Some(c)) } else { to_str(c.get("id")) }).collect();
        let Some((_, slot)) = SLOTS.iter().find(|(c, _)| cats.iter().any(|x| x == c)) else { continue };
        if arr(it.get("types")).iter().any(|t| t == "preset") {
            continue;
        }
        let p = it.get("properties").filter(|p| truthy(Some(p)));
        let nm = |k: &str| nullish(js::get(il, &to_str(it.get(k))), it.get("normalizedName")).cloned().unwrap_or(Value::Null);
        let mut zones: Vec<String> = arr(at(p, "zones")).iter().map(|z| zone(&to_str(Some(z)))).collect();
        zones.dedup();
        let plates = arr(at(p, "armorSlots")).iter().filter(|s| truthy(s.get("allowedPlates"))).count();
        let ric = to_num(at(p, "ricochetY"));
        let conf: Vec<String> =
            arr(it.get("conflictingItems")).iter().map(|c| if c.is_string() { to_str(Some(c)) } else { to_str(c.get("id")) }).collect();
        let cs: Vec<&str> = arr(it.get("conflictingCategories"))
            .iter()
            .filter_map(|c| {
                let cid = if c.is_string() { to_str(Some(c)) } else { to_str(c.get("id")) };
                SLOTS.iter().find(|(k, _)| *k == cid).map(|(_, s)| *s)
            })
            .collect();
        let v = json!({
            "name": nm("name"),
            "short": nm("shortName"),
            "icon": it.get("iconLink"),
            "img": nullish(it.get("gridImageLink"), it.get("iconLink")),
            "cls": to_num(at(p, "class")),
            "dur": to_num(at(p, "durability")),
            "mat": at(p, "material"),
            "at": at(p, "armorType"),
            "sp": pct(p, "speedPenalty"),
            "tp": pct(p, "turnPenalty"),
            "ep": pct(p, "ergoPenalty"),
            "w": r2(to_num(it.get("weight"))),
            "cap": to_num(at(p, "capacity")),
            "zones": zones,
            "plates": plates,
            "ric": if ric > 0.0 { json!((ric * 100.0).round()) } else { Value::Null },
            "deaf": at(p, "deafening"),
            "blind": pct(p, "blindnessProtection"),
            "bh": at(p, "blocksHeadset").or(it.get("blocksHeadphones")).and_then(Value::as_bool).unwrap_or(false),
            "be": at(p, "blocksEyewear").and_then(Value::as_bool).unwrap_or(false),
            "bw": at(p, "blocksHeadwear").and_then(Value::as_bool).unwrap_or(false),
            "conf": conf,
            "cs": cs,
        });
        if let Some(m) = out.get_mut(*slot).and_then(Value::as_object_mut) {
            m.insert(id, v);
        }
    }
    Value::Object(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gear_slots_and_stats() {
        let items = json!({ "data": { "items": {
            "h1": { "name": "h1", "normalizedName": "helmet-one", "weight": 1.2, "types": ["helmet", "wearable"],
                "categories": ["5a341c4086f77401f2541505", "x"], "conflictingItems": [{ "id": "m1" }], "conflictingCategories": ["5a341c4686f77469e155819e"],
                "properties": { "class": 3, "durability": 63, "speedPenalty": 0, "turnPenalty": -0.01, "ergoPenalty": -0.01,
                    "ricochetY": 0.7, "deafening": "High", "blocksHeadset": true, "blocksEyewear": false,
                    "zones": ["Collider Type ParietalHead", "Collider Type BackHead"] } },
            "a1": { "name": "a1", "normalizedName": "armor-one", "weight": 10.8, "types": ["armor"], "categories": ["5448e54d4bdc2dcc718b4568"],
                "properties": { "class": 6, "speedPenalty": -0.09, "zones": ["Armor Zone Plate_A_chest", "Armor Zone Plate_A_back", "Collider Type RibcageUp"],
                    "armorSlots": [{ "nameId": "Front_plate", "allowedPlates": ["p"] }, { "nameId": "Soft_armor_front" }] } },
            "b1": { "name": "b1", "normalizedName": "bag", "weight": 1.1, "types": ["backpack"], "categories": ["5448e53e4bdc2d60728b4567"],
                "properties": { "capacity": 16 } },
            "g1": { "name": "g1", "normalizedName": "gun", "types": ["gun"], "categories": ["5447b5cf4bdc2d65278b4567"] }
        } } });
        let l = json!({ "data": { "h1": "Kiver" } });
        let g = build_gear(&items, &l);
        let h = &g["head"]["h1"];
        assert_eq!(h["name"], "Kiver");
        assert_eq!(h["cls"], 3.0);
        assert_eq!(h["tp"], -1.0);
        assert_eq!(h["ric"], 70.0);
        assert_eq!(h["bh"], true);
        assert_eq!(h["conf"], json!(["m1"]));
        assert_eq!(h["cs"], json!(["face"]));
        assert_eq!(h["zones"], json!(["ParietalHead", "BackHead"]));
        let a = &g["armor"]["a1"];
        assert_eq!(a["sp"], -9.0);
        assert_eq!(a["plates"], 1);
        assert_eq!(a["zones"], json!(["plate", "RibcageUp"]));
        assert_eq!(g["back"]["b1"]["cap"], 16.0);
        assert!(g["head"].get("g1").is_none() && g["rig"].as_object().unwrap().is_empty());
    }
}
