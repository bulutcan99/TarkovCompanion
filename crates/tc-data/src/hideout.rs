//! src/hideout.js: hideout istasyonları, üretimler, kullanılan eşyaların fiyatları.
use crate::js::{self, arr, at, entries, nullish, num, or, to_num, to_str, truthy, values, Obj};
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Map, Value};
use std::collections::HashSet;

pub const RUB: &str = "5449016a4bdc2d6f028b456f";
const GPU: &str = "57347ca924597744596b4e71";

/// tarkov.dev'in bit pazarı ücreti formülü (`fleaFee(basePrice, price, count = 1, offerRate = 0.05, reqRate = 0.05)`)
pub fn flea_fee(base_price: f64, price: f64, count: f64, offer_rate: f64, req_rate: f64) -> f64 {
    if base_price == 0.0 || base_price.is_nan() || price == 0.0 || price.is_nan() {
        return 0.0;
    }
    let mut p0 = (base_price / price).log10();
    let mut pr = (price / base_price).log10();
    if price < base_price {
        p0 = p0.powf(1.08);
    } else {
        pr = pr.powf(1.08);
    }
    js::round(base_price * offer_rate * 4f64.powf(p0) * count + price * req_rate * 4f64.powf(pr) * count)
}

/// `traderInfo`: id -> (name, normalizedName)
pub(crate) fn trader_info(traders: &Value, traders_l: &Value) -> Map<String, Value> {
    let trl = js::data(traders_l);
    let mut out = Map::new();
    for (id, t) in entries(js::data(traders)) {
        let name = nullish(js::get(trl, &to_str(t.get("name"))), t.get("normalizedName"));
        out.insert(id, Obj::new().opt("name", name).opt("normalizedName", t.get("normalizedName")).build());
    }
    out
}
/// `traderInfo[x]?.<k> || x`
pub(crate) fn ti_or<'a>(ti: &'a Map<String, Value>, id: Option<&'a Value>, k: &str) -> Option<&'a Value> {
    or(ti.get(&to_str(id)).and_then(|t| t.get(k)), id)
}

/// `flea: { minPlayerLevel, offerRate, reqRate }`
pub(crate) fn flea_info(items: &Value) -> Value {
    let flea = at(items.get("data"), "fleaMarket");
    let flea = if truthy(flea) { flea } else { None };
    let d = |k: &str, def: Value| nullish(at(flea, k), None).cloned().unwrap_or(def);
    json!({
        "minPlayerLevel": d("minPlayerLevel", json!(15)),
        "offerRate": d("sellOfferFeeRate", json!(0.05)),
        "reqRate": d("sellRequirementFeeRate", json!(0.05)),
    })
}

/// en ucuz tüccar alışı / en iyi tüccar satışı (`buy`, `sell`)
pub(crate) fn buy_sell(it: &Value, ti: &Map<String, Value>) -> (Value, Value) {
    let mut buy: Option<(f64, Value)> = None;
    for b in arr(it.get("buyFromTrader")) {
        let p = b.get("priceRUB");
        if truthy(p) && buy.as_ref().is_none_or(|(bp, _)| to_num(p) < *bp) {
            let o =
                Obj::new().opt("price", p).opt("trader", ti_or(ti, b.get("trader"), "name")).opt("level", b.get("minTraderLevel")).build();
            buy = Some((to_num(p), o));
        }
    }
    let mut sell: Option<(f64, Value)> = None;
    for s in arr(it.get("sellToTrader")) {
        let p = s.get("priceRUB");
        if truthy(p) && sell.as_ref().is_none_or(|(sp, _)| to_num(p) > *sp) {
            let o = Obj::new().opt("price", p).opt("trader", ti_or(ti, s.get("trader"), "name")).build();
            sell = Some((to_num(p), o));
        }
    }
    (buy.map_or(Value::Null, |b| b.1), sell.map_or(Value::Null, |s| s.1))
}

static UNLOCK: Lazy<Regex> = Lazy::new(|| Regex::new(r"^Unlock").unwrap());

/// Girdiler: buildHideout({ hideout, hideoutL, crafts, items, itemsL, traders, tradersL })
pub struct HideoutInput<'a> {
    pub hideout: &'a Value,
    pub hideout_l: &'a Value,
    pub crafts: &'a Value,
    pub items: &'a Value,
    pub items_l: &'a Value,
    pub traders: &'a Value,
    pub traders_l: &'a Value,
}

/// `buildHideout(...)` -> `{ stations, crafts, items, flea }`
pub fn build_hideout(i: &HideoutInput) -> Value {
    let hl = js::data(i.hideout_l);
    let il = js::data(i.items_l);
    let ti = trader_info(i.traders, i.traders_l);

    let mut used: Vec<String> = Vec::new();
    let mut used_set: HashSet<String> = HashSet::new();
    let mut add = |id: Option<&Value>, used: &mut Vec<String>| {
        let k = to_str(id);
        if used_set.insert(k.clone()) {
            used.push(k);
        }
    };

    let mut stations = Vec::new();
    for s in values(js::data(i.hideout)) {
        let mut levels = Vec::new();
        for l in arr(s.get("levels")) {
            for r in arr(l.get("itemRequirements")) {
                add(r.get("item"), &mut used);
            }
            let items: Vec<Value> = arr(l.get("itemRequirements"))
                .iter()
                .map(|r| {
                    Obj::new()
                        .opt("item", r.get("item"))
                        .opt("count", r.get("count"))
                        .set("fir", truthy(at(r.get("attributes"), "foundInRaid")))
                        .build()
                })
                .collect();
            let st: Vec<Value> = arr(l.get("stationLevelRequirements"))
                .iter()
                .map(|r| Obj::new().opt("station", r.get("station")).opt("level", r.get("level")).build())
                .collect();
            let trs: Vec<Value> = arr(l.get("traderRequirements"))
                .iter()
                .filter(|r| r.get("requirementType").and_then(Value::as_str) == Some("level"))
                .map(|r| {
                    Obj::new()
                        .opt("trader", ti_or(&ti, r.get("trader"), "normalizedName"))
                        .opt("name", ti_or(&ti, r.get("trader"), "name"))
                        .opt("level", r.get("value"))
                        .build()
                })
                .collect();
            let skills: Vec<Value> = arr(l.get("skillRequirements"))
                .iter()
                .map(|r| {
                    Obj::new()
                        .opt("name", nullish(js::get(hl, &to_str(r.get("skill"))), r.get("skill")))
                        .opt("level", r.get("level"))
                        .build()
                })
                .collect();
            let bonuses: Vec<Value> = arr(l.get("bonuses"))
                .iter()
                .map(|b| {
                    let label = nullish(js::get(hl, &to_str(b.get("name"))), b.get("type"));
                    let ty = to_str(b.get("type"));
                    let mut val = String::new();
                    if !UNLOCK.is_match(&ty) {
                        if ["AdditionalSlots", "StashSize", "MaximumEnergyReserve"].contains(&ty.as_str())
                            && b.get("type").is_some_and(Value::is_string)
                        {
                            val = format!("+{}", to_str(b.get("value")));
                        } else if let Some(v) = b.get("value").and_then(Value::as_f64) {
                            val = format!("{}{}%", if v > 0.0 { "+" } else { "" }, js::fmt_num(js::round(v * 1000.0) / 10.0));
                        }
                    }
                    let text = if !val.is_empty() { Some(Value::String(format!("{} {}", to_str(label), val))) } else { label.cloned() };
                    Obj::new().opt("type", b.get("type")).opt_owned("text", text).build()
                })
                .collect();
            levels.push(
                Obj::new()
                    .opt("level", l.get("level"))
                    .opt("constructionTime", l.get("constructionTime"))
                    .set("items", items)
                    .set("stations", st)
                    .set("traders", trs)
                    .set("skills", skills)
                    .set("bonuses", bonuses)
                    .build(),
            );
        }
        stations.push(
            Obj::new()
                .opt("id", s.get("id"))
                .opt("name", nullish(js::get(hl, &to_str(s.get("name"))), s.get("normalizedName")))
                .opt("normalizedName", s.get("normalizedName"))
                .set("levels", levels)
                .build(),
        );
    }

    let mut out_crafts = Vec::new();
    for c in values(js::data(i.crafts)) {
        for r in arr(c.get("requiredItems")) {
            add(r.get("item"), &mut used);
        }
        let pi = c.get("productItem");
        add(at(pi, "item"), &mut used);
        let inputs: Vec<Value> = arr(c.get("requiredItems"))
            .iter()
            .map(|r| {
                Obj::new()
                    .opt("item", r.get("item"))
                    .opt("count", r.get("count"))
                    .set("tool", truthy(at(r.get("attributes"), "tool")))
                    .build()
            })
            .collect();
        out_crafts.push(
            Obj::new()
                .opt("id", c.get("id"))
                .opt("station", c.get("station"))
                .opt("level", c.get("level"))
                .opt("duration", c.get("duration"))
                .set("inputs", inputs)
                .set("product", Obj::new().opt("item", at(pi, "item")).opt("count", at(pi, "count")).build())
                .build(),
        );
    }

    add(Some(&json!(GPU)), &mut used);
    let all = at(i.items.get("data"), "items");
    let mut out_items = Map::new();
    for id in &used {
        let Some(it) = js::get(all, id) else { continue };
        if !truthy(Some(it)) {
            continue;
        }
        let no_flea = arr(it.get("types")).iter().any(|t| t == "noFlea");
        let flea =
            if no_flea { Value::Null } else { or(or(it.get("avg24hPrice"), it.get("lastLowPrice")), None).cloned().unwrap_or(Value::Null) };
        let (buy, sell) = buy_sell(it, &ti);
        out_items.insert(
            id.clone(),
            Obj::new()
                .opt("name", nullish(js::get(il, &to_str(it.get("name"))), it.get("normalizedName")))
                .set("short", nullish(js::get(il, &to_str(it.get("shortName"))), None).cloned().unwrap_or(json!("")))
                .opt("icon", it.get("iconLink"))
                .opt("basePrice", it.get("basePrice"))
                .set("flea", flea)
                .set("fleaMinLevel", nullish(it.get("minLevelForFlea"), None).cloned().unwrap_or(Value::Null))
                .set("buy", buy)
                .set("sell", sell)
                .build(),
        );
    }
    if let Some(Value::Object(r)) = out_items.get_mut(RUB) {
        r.insert("unit".into(), num(1.0));
    }

    json!({ "stations": stations, "crafts": out_crafts, "items": out_items, "flea": flea_info(i.items) })
}
