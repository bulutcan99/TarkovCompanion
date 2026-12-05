//! src/itemdb.js: all items (name/icon/price) + where they are used (quest, hideout, barter, craft) and quest keys.
use crate::hideout::{buy_sell, flea_info, ti_or, trader_info};
use crate::js::{self, arr, at, entries, nullish, num, or, to_num, to_str, truthy, values, Obj};
use serde_json::{json, Map, Value};
use std::collections::HashSet;

/// Inputs: buildItemDb({ items, itemsL, traders, tradersL, tasks, tasksL, hideout, hideoutL, crafts, barters, maps, mapsL })
pub struct ItemDbInput<'a> {
    pub items: &'a Value,
    pub items_l: &'a Value,
    pub traders: &'a Value,
    pub traders_l: &'a Value,
    pub tasks: &'a Value,
    pub tasks_l: &'a Value,
    pub hideout: &'a Value,
    pub hideout_l: &'a Value,
    pub crafts: &'a Value,
    pub barters: &'a Value,
    pub maps: &'a Value,
    pub maps_l: &'a Value,
}

const USE_KEYS: [&str; 7] = ["quests", "hideout", "barterIn", "craftIn", "barterOut", "craftOut", "keyFor"];
const KEEP_TYPES: [&str; 10] = ["keys", "barter", "meds", "provisions", "ammo", "gun", "mods", "wearable", "container", "noFlea"];

struct Uses(Map<String, Value>);
impl Uses {
    fn push(&mut self, id: Option<&Value>, list: &str, v: Value) {
        let k = to_str(id);
        let e = self.0.entry(k).or_insert_with(|| {
            let mut m = Map::new();
            for u in USE_KEYS {
                m.insert(u.into(), json!([]));
            }
            Value::Object(m)
        });
        if let Some(Value::Array(a)) = e.get_mut(list) {
            a.push(v);
        }
    }
}

/// `buildItemDb(...)` -> `{ items, uses, barters, offers, crafts, flea }`
pub fn build_item_db(i: &ItemDbInput) -> Value {
    let il = js::data(i.items_l);
    let tl = js::data(i.tasks_l);
    let hl = js::data(i.hideout_l);
    let _ = i.maps_l; // mapInfo.name is not used in JS either
    let ti = trader_info(i.traders, i.traders_l);
    // mapInfo: id -> normalizedName
    let mut map_nn: Map<String, Value> = Map::new();
    let maps_data = at(i.maps.get("data"), "maps");
    for m in values(if truthy(maps_data) { maps_data } else { None }) {
        map_nn.insert(to_str(m.get("id")), m.get("normalizedName").cloned().unwrap_or(Value::Null));
    }

    let mut uses = Uses(Map::new());

    // Quests
    let td = i.tasks.get("data");
    let tasks_src = {
        let t = at(td, "tasks");
        if truthy(t) {
            t
        } else if truthy(td) {
            td
        } else {
            None
        }
    };
    for t in values(tasks_src) {
        let objectives = arr(t.get("objectives"));
        let mut give: HashSet<String> = HashSet::new();
        for o in objectives {
            if o.get("type").and_then(Value::as_str) == Some("giveItem") {
                for x in arr(o.get("items")) {
                    give.insert(to_str(Some(x)));
                }
            }
        }
        for o in objectives {
            let ty = o.get("type").and_then(Value::as_str).unwrap_or("");
            if !["giveItem", "plantItem", "findItem", "mark"].contains(&ty) {
                continue;
            }
            if ty == "findItem" && arr(o.get("items")).iter().any(|x| give.contains(&to_str(Some(x)))) {
                continue;
            }
            let list: Vec<Value> = if ty == "mark" {
                let first = arr(o.get("items")).first();
                or(o.get("markerItem"), first).filter(|v| truthy(Some(v))).cloned().into_iter().collect()
            } else {
                match o.get("items") {
                    Some(Value::Array(a)) if truthy(o.get("items")) => a.clone(),
                    _ => Vec::new(),
                }
            };
            if list.is_empty() || list.len() > 12 {
                continue;
            }
            let kind = match ty {
                "giveItem" => "give",
                "plantItem" => "plant",
                "mark" => "mark",
                _ => "find",
            };
            let count = or(o.get("count"), None).cloned().unwrap_or(json!(1));
            let text = nullish(js::get(tl, &to_str(o.get("description"))), None).cloned().unwrap_or(json!(""));
            for x in &list {
                let q = Obj::new()
                    .opt("task", t.get("id"))
                    .opt("obj", o.get("id"))
                    .set("kind", kind)
                    .set("count", count.clone())
                    .set("fir", truthy(o.get("foundInRaid")))
                    .set("alt", list.len() > 1)
                    .set("text", text.clone())
                    .build();
                uses.push(Some(x), "quests", q);
            }
        }
        for nk in arr(t.get("neededKeys")) {
            let keys = arr(nk.get("keys"));
            for k in keys {
                let map = map_nn.get(&to_str(nk.get("map"))).filter(|v| truthy(Some(v))).cloned().unwrap_or(Value::Null);
                let v = Obj::new().opt("task", t.get("id")).set("map", map).set("alt", keys.len() > 1).build();
                uses.push(Some(k), "keyFor", v);
            }
        }
    }

    // Hideout
    let hdata = js::data(i.hideout);
    for s in values(hdata) {
        for l in arr(s.get("levels")) {
            for r in arr(l.get("itemRequirements")) {
                let v = Obj::new()
                    .opt("station", s.get("id"))
                    .opt("name", nullish(js::get(hl, &to_str(s.get("name"))), s.get("normalizedName")))
                    .opt("level", l.get("level"))
                    .opt("count", r.get("count"))
                    .set("fir", truthy(at(r.get("attributes"), "foundInRaid")))
                    .build();
                uses.push(r.get("item"), "hideout", v);
            }
        }
    }

    // Barters
    let mut out_barters = Vec::new();
    for b in values(js::data(i.barters)) {
        for r in arr(b.get("requiredItems")) {
            uses.push(r.get("item"), "barterIn", b.get("id").cloned().unwrap_or(Value::Null));
        }
        let oi = b.get("offeredItem");
        uses.push(at(oi, "item"), "barterOut", b.get("id").cloned().unwrap_or(Value::Null));
        let tr_key = ti.get(&to_str(b.get("trader"))).and_then(|t| t.get("normalizedName"));
        out_barters.push(
            Obj::new()
                .opt("id", b.get("id"))
                .opt("trader", ti_or(&ti, b.get("trader"), "name"))
                .set("traderKey", or(tr_key, None).cloned().unwrap_or(Value::Null))
                .opt("level", b.get("minTraderLevel"))
                .set("task", or(b.get("taskUnlock"), None).cloned().unwrap_or(Value::Null))
                .set(
                    "inputs",
                    arr(b.get("requiredItems"))
                        .iter()
                        .map(|r| Obj::new().opt("item", r.get("item")).opt("count", r.get("count")).build())
                        .collect::<Vec<_>>(),
                )
                .set("output", Obj::new().opt("item", at(oi, "item")).opt("count", at(oi, "count")).build())
                .build(),
        );
    }
    // Crafts
    let mut station_name: Map<String, Value> = Map::new();
    for s in values(hdata) {
        let n = nullish(js::get(hl, &to_str(s.get("name"))), s.get("normalizedName"));
        station_name.insert(to_str(s.get("id")), n.cloned().unwrap_or(Value::Null));
    }
    let mut out_crafts = Vec::new();
    for c in values(js::data(i.crafts)) {
        for r in arr(c.get("requiredItems")) {
            uses.push(r.get("item"), "craftIn", c.get("id").cloned().unwrap_or(Value::Null));
        }
        let pi = c.get("productItem");
        uses.push(at(pi, "item"), "craftOut", c.get("id").cloned().unwrap_or(Value::Null));
        out_crafts.push(
            Obj::new()
                .opt("id", c.get("id"))
                .opt("station", or(station_name.get(&to_str(c.get("station"))), c.get("station")))
                .opt("level", c.get("level"))
                .opt("duration", c.get("duration"))
                .set(
                    "inputs",
                    arr(c.get("requiredItems"))
                        .iter()
                        .map(|r| {
                            Obj::new()
                                .opt("item", r.get("item"))
                                .opt("count", r.get("count"))
                                .set("tool", truthy(at(r.get("attributes"), "tool")))
                                .build()
                        })
                        .collect::<Vec<_>>(),
                )
                .set("output", Obj::new().opt("item", at(pi, "item")).opt("count", at(pi, "count")).build())
                .build(),
        );
    }

    // Items (except preset weapon builds)
    let mut out_items = Map::new();
    let mut out_offers = Vec::new();
    let all = at(i.items.get("data"), "items");
    for (id, it) in entries(if truthy(all) { all } else { None }) {
        let types = arr(it.get("types"));
        if types.iter().any(|t| t == "preset") {
            continue;
        }
        let no_flea = types.iter().any(|t| t == "noFlea");
        for b in arr(it.get("buyFromTrader")) {
            if let Some(t) = ti.get(&to_str(b.get("trader"))) {
                out_offers.push(
                    Obj::new()
                        .set("item", id.clone())
                        .opt("traderKey", t.get("normalizedName"))
                        .opt("price", b.get("price"))
                        .opt("currency", b.get("currency"))
                        .opt("priceRUB", b.get("priceRUB"))
                        .set("level", or(b.get("minTraderLevel"), None).cloned().unwrap_or(json!(1)))
                        .set("task", or(b.get("taskUnlock"), None).cloned().unwrap_or(Value::Null))
                        .set("limit", or(b.get("buyLimit"), None).cloned().unwrap_or(Value::Null))
                        .build(),
                );
            }
        }
        let (buy, sell) = buy_sell(it, &ti);
        let w = or(it.get("width"), None).cloned().unwrap_or(json!(1));
        let h = or(it.get("height"), None).cloned().unwrap_or(json!(1));
        let slots = num(to_num(Some(&w)) * to_num(Some(&h)));
        let link = if truthy(it.get("link")) {
            it.get("link").cloned().unwrap()
        } else if truthy(it.get("normalizedName")) {
            json!(format!("https://tarkov.dev/item/{}", to_str(it.get("normalizedName"))))
        } else {
            Value::Null
        };
        // What it sells for: the lower of the 24 h average and the lowest offer now. A few odd trades can push the
        // average far up (often in PvP season, where the market is small), and you have to beat the lowest offer anyway.
        let flea = if no_flea {
            Value::Null
        } else {
            let p = |k: &str| it.get(k).and_then(Value::as_i64).filter(|v| *v > 0);
            match (p("avg24hPrice"), p("lastLowPrice")) {
                (Some(a), Some(l)) => json!(a.min(l)),
                (a, l) => a.or(l).map(|v| json!(v)).unwrap_or(Value::Null),
            }
        };
        out_items.insert(
            id.clone(),
            Obj::new()
                .opt("name", nullish(js::get(il, &to_str(it.get("name"))), it.get("normalizedName")))
                .set("short", nullish(js::get(il, &to_str(it.get("shortName"))), None).cloned().unwrap_or(json!("")))
                .opt("icon", it.get("iconLink"))
                .set("wiki", or(it.get("wikiLink"), None).cloned().unwrap_or(Value::Null))
                .set("link", link)
                .set("flea", flea)
                .set("fleaMinLevel", nullish(it.get("minLevelForFlea"), None).cloned().unwrap_or(Value::Null))
                .opt("basePrice", it.get("basePrice"))
                .set("buy", buy)
                .set("sell", sell)
                .set("slots", slots)
                .set("w", w)
                .set("h", h)
                .set("grid", or(it.get("gridImageLink"), None).cloned().unwrap_or(Value::Null))
                .set("cat", arr(it.get("handbookCategories")).first().cloned().unwrap_or(Value::Null))
                .set("types", types.iter().filter(|t| t.as_str().is_some_and(|s| KEEP_TYPES.contains(&s))).cloned().collect::<Vec<_>>())
                .build(),
        );
    }
    // Handbook categories (the in-game handbook tree), for grouping items by type: id -> { name, nn, parent }
    let mut cats = Map::new();
    for (key, c) in entries(at(i.items.get("data"), "handbookCategories")) {
        let id = if truthy(c.get("id")) { to_str(c.get("id")) } else { key };
        cats.insert(
            id,
            Obj::new()
                .opt("name", nullish(js::get(il, &to_str(c.get("name"))), c.get("normalizedName")))
                .opt("nn", c.get("normalizedName"))
                .set("parent", c.get("parent").cloned().unwrap_or(Value::Null))
                .build(),
        );
    }
    let uses: Map<String, Value> = uses.0.into_iter().filter(|(k, _)| out_items.contains_key(k)).collect();
    json!({
        "items": out_items,
        "uses": uses,
        "barters": out_barters,
        "offers": out_offers,
        "crafts": out_crafts,
        "flea": flea_info(i.items),
        "cats": cats,
    })
}
