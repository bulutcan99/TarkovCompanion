//! src/extradata.js: boss spawn şansları, Goons ihbarları, mermi tablosu (json.tarkov.dev ham verisinden).
use crate::js::{self, arr, at, num, or, to_num, to_str, truthy, values, Obj};
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Value};

/// `j && j.data && typeof j.data === 'object' ? j.data : j || {}`
fn unwrap(j: &Value) -> &Value {
    match j.get("data") {
        Some(d @ (Value::Object(_) | Value::Array(_))) => d,
        _ => j,
    }
}

static BOSS_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^boss|^sectant|^arenaFighterEvent|^pmcBot|^exUsec|^gifter").unwrap());
static ZONE_CAMEL: Lazy<Regex> = Lazy::new(|| Regex::new(r"([a-z])([A-Z])").unwrap());
static ID_NAME: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[A-Za-z0-9_]{24} ").unwrap());
static CAL_ONE: Lazy<Regex> = Lazy::new(|| Regex::new(r"x\d|\d/\d").unwrap());

fn zone(z: Option<&Value>) -> String {
    let s = if truthy(z) { to_str(z) } else { String::new() };
    let s = s.strip_prefix("Zone").unwrap_or(&s).to_string();
    let s = ZONE_CAMEL.replace_all(&s, "$1 $2").replace('_', " ");
    s.trim().to_string()
}

/// `bossesFromRaw(raw, loc)`: raw = maps.json (data.maps, data.goonReports), loc = maps_<dil>.json
pub fn bosses_from_raw(raw: &Value, loc: &Value) -> Value {
    let d = unwrap(raw);
    let l = unwrap(loc);
    let name = |k: Option<&Value>| -> Option<Value> { or(js::get(Some(l), &to_str(k)), k).cloned() };
    let mut maps: Vec<(Option<Value>, Value)> = Vec::new(); // (id, çıktı)
    for m in values(d.get("maps")) {
        struct B {
            id: Value,
            obj: serde_json::Map<String, Value>,
            chance: Value,
            zones: Vec<Value>,
        }
        let mut bosses: Vec<B> = Vec::new();
        for b in arr(m.get("bosses")) {
            let mob = b.get("mob");
            if !truthy(mob) || !BOSS_RE.is_match(&to_str(mob)) {
                continue;
            }
            let chance = match b.get("spawnChance") {
                Some(v @ Value::Number(_)) => v.clone(),
                _ => Value::Null,
            };
            let zones: Vec<Value> = arr(b.get("spawnLocations"))
                .iter()
                .map(|s| (zone(s.get("name")), s.get("chance")))
                .filter(|(n, _)| !n.is_empty())
                .map(|(n, c)| Obj::new().set("name", n).opt("chance", c).build())
                .collect();
            let escorts: Vec<Value> = arr(b.get("escorts"))
                .iter()
                .map(|e| {
                    let mut mx = 0f64;
                    for a in arr(e.get("amount")) {
                        let c = or(a.get("count"), None);
                        let c = if truthy(c) { to_num(c) } else { 0.0 };
                        if c.is_nan() || mx.is_nan() {
                            mx = f64::NAN;
                        } else if c > mx {
                            mx = c;
                        }
                    }
                    Obj::new().opt_owned("name", name(e.get("mob"))).set("max", num(mx)).build()
                })
                .collect();
            let st = b.get("spawnTime");
            let time = if to_num(st) > 0.0 { st.cloned().unwrap_or(Value::Null) } else { Value::Null };
            let trigger = or(b.get("spawnTrigger"), None).cloned().unwrap_or(Value::Null);
            let mut obj = serde_json::Map::new();
            obj.insert("escorts".into(), Value::Array(escorts));
            obj.insert("time".into(), time);
            obj.insert("trigger".into(), trigger);
            bosses.push(B { id: mob.cloned().unwrap_or(Value::Null), obj, chance, zones });
        }
        // aynı boss birden çok kayıtla gelebilir: en yüksek şans, bölgeler birleşir
        let mut by_id: Vec<B> = Vec::new();
        for b in bosses {
            if let Some(p) = by_id.iter_mut().find(|p| p.id == b.id) {
                let pc = if p.chance.is_null() { 0.0 } else { to_num(Some(&p.chance)) };
                let bc = if b.chance.is_null() { 0.0 } else { to_num(Some(&b.chance)) };
                p.chance = num(pc.max(bc));
                for z in b.zones {
                    if !p.zones.iter().any(|x| x.get("name") == z.get("name")) {
                        p.zones.push(z);
                    }
                }
            } else {
                by_id.push(b);
            }
        }
        let key = |b: &B| if b.chance.is_null() { 0.0 } else { to_num(Some(&b.chance)) };
        by_id.sort_by(|a, b| key(b).partial_cmp(&key(a)).unwrap_or(std::cmp::Ordering::Equal));
        let bosses: Vec<Value> = by_id
            .into_iter()
            .map(|b| {
                let name_v = name(Some(&b.id));
                let mut o = Obj::new().set("id", b.id.clone()).opt_owned("name", name_v).set("chance", b.chance).set("zones", b.zones);
                for (k, v) in b.obj {
                    o = o.set(&k, v);
                }
                o.build()
            })
            .collect();
        let id = m.get("id");
        let mname = or(or(js::get(Some(l), &format!("{} Name", to_str(id))), m.get("name")), m.get("normalizedName"));
        let raid = or(m.get("raidDuration"), None).cloned().unwrap_or(Value::Null);
        let out = Obj::new()
            .opt("id", id)
            .opt("map", m.get("normalizedName"))
            .opt("name", mname)
            .set("raidMinutes", raid)
            .set("bosses", bosses)
            .build();
        maps.push((id.cloned(), out));
    }
    let map_by_id = |id: Option<&Value>| -> Option<Value> {
        // new Map(maps.map(m => [m.id, m.map])): son kayıt kazanır
        maps.iter().rev().find(|(mid, _)| mid.as_ref() == id).and_then(|(_, o)| o.get("map").cloned())
    };
    let mut goons: Vec<(f64, Value)> = Vec::new();
    for g in values(d.get("goonReports")) {
        let map = map_by_id(g.get("map")).filter(|v| truthy(Some(v)));
        let at_n = to_num(g.get("timestamp"));
        let at_ok = at_n != 0.0 && !at_n.is_nan();
        if let (Some(map), true) = (map, at_ok) {
            goons.push((at_n, json!({ "map": map, "at": num(at_n) })));
        }
    }
    goons.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    let maps: Vec<Value> = maps
        .into_iter()
        .map(|(_, o)| o)
        .filter(|o| o.get("bosses").and_then(Value::as_array).map_or(false, |a| !a.is_empty()))
        .collect();
    json!({ "maps": maps, "goons": goons.into_iter().map(|(_, g)| g).collect::<Vec<_>>() })
}

/// `ammoFromRaw(raw, loc)`: raw = items.json (data.items), loc = items_<dil>.json
pub fn ammo_from_raw(raw: &Value, loc: &Value) -> Value {
    let d = unwrap(raw);
    let l = unwrap(loc);
    let mut list: Vec<Value> = Vec::new();
    for it in values(d.get("items")) {
        let p = it.get("properties");
        if !truthy(p) || at(p, "propertiesType").and_then(Value::as_str) != Some("ItemPropertiesAmmo") || !truthy(at(p, "caliber")) {
            continue;
        }
        if arr(it.get("types")).iter().any(|t| t == "disabled") {
            continue;
        }
        let id = to_str(it.get("id"));
        let name = or(js::get(Some(l), &format!("{id} Name")), it.get("name"));
        if !truthy(name) {
            continue;
        }
        let name_s = to_str(name);
        if ID_NAME.is_match(&name_s) {
            continue;
        }
        let short = or(or(js::get(Some(l), &format!("{id} ShortName")), it.get("shortName")), name);
        let pc = at(p, "projectileCount");
        let proj = if truthy(pc) { to_num(pc) } else { 1.0 };
        let nz = |k: &str| -> Option<&Value> { js::nullish(at(p, k), None) };
        let dmg = nz("damage").map_or(0.0, |v| to_num(Some(v))) * proj;
        let frag = js::round(nz("fragmentationChance").map_or(0.0, |v| to_num(Some(v))) * 100.0);
        list.push(
            Obj::new()
                .opt("id", it.get("id"))
                .opt("name", name)
                .opt("short", short)
                .opt("caliber", at(p, "caliber"))
                .set("pen", nz("penetrationPower").cloned().unwrap_or(json!(0)))
                .set("dmg", num(dmg))
                .set("projectiles", if truthy(pc) { pc.cloned().unwrap() } else { json!(1) })
                .set("armorDmg", nz("armorDamage").cloned().unwrap_or(json!(0)))
                .set("frag", num(frag))
                .set("speed", nz("initialSpeed").cloned().unwrap_or(Value::Null))
                .set("tracer", truthy(at(p, "tracer")))
                .set("type", or(at(p, "ammoType"), None).cloned().unwrap_or(Value::Null))
                .build(),
        );
    }
    // kalibre etiketi: o kalibredeki adların en sık ilk kelimesi
    let mut by_cal: Vec<(String, Value, Vec<String>)> = Vec::new();
    for a in &list {
        let cal = a.get("caliber").cloned().unwrap_or(Value::Null);
        let key = to_str(Some(&cal));
        let nm = to_str(a.get("name"));
        match by_cal.iter_mut().find(|(k, _, _)| *k == key) {
            Some((_, _, v)) => v.push(nm),
            None => by_cal.push((key, cal, vec![nm])),
        }
    }
    let mut calibers: Vec<(String, Value)> = by_cal
        .into_iter()
        .map(|(_, id, names)| {
            let mut firsts: Vec<(String, usize)> = Vec::new();
            for n in &names {
                let ws: Vec<&str> = n.split(' ').collect();
                let w = if CAL_ONE.is_match(ws[0]) || ws.len() < 3 { ws[0].to_string() } else { format!("{} {}", ws[0], ws[1]) };
                match firsts.iter_mut().find(|(k, _)| *k == w) {
                    Some((_, c)) => *c += 1,
                    None => firsts.push((w, 1)),
                }
            }
            let mut best: Option<&(String, usize)> = None;
            for f in &firsts {
                if best.map_or(true, |b| f.1 > b.1) {
                    best = Some(f);
                }
            }
            let label = match best {
                Some((w, _)) if !w.is_empty() => w.clone(),
                _ => {
                    let s = to_str(Some(&id));
                    s.strip_prefix("Caliber").unwrap_or(&s).to_string()
                }
            };
            let v = json!({ "id": id, "label": label, "count": names.len() });
            (label, v)
        })
        .collect();
    calibers.sort_by(|a, b| js::locale_compare(&a.0, &b.0));
    json!({ "ammo": list, "calibers": calibers.into_iter().map(|(_, v)| v).collect::<Vec<_>>() })
}

/// Zırh sınıfına karşı kaba etkinlik (0..3)
pub fn pen_tier(pen: f64, cls: f64) -> u8 {
    let d = pen - cls * 10.0;
    if d >= 10.0 {
        3
    } else if d >= 0.0 {
        2
    } else if d >= -10.0 {
        1
    } else {
        0
    }
}
