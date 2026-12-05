//! Raid history (src/raids.js): extracts raid records from application log events (raid-map, raid-transit, raid-start, raid-end).
//! Pure logic; reads no files. One tracker is used per game session (log folder).
//!
//! Raid record: { nameId, map, scene, queued, raidId, transits, start, mode, key, end, endReason }
//!   queued = map started loading, start = GameStarted, end = return to menu (null if none)
//!   endReason: 'menu' (normal), 'next-raid' (a new raid started without an end being seen), 'closed' (game closed / log ended)
use crate::js;
use serde_json::{Map, Value};
use std::cmp::Ordering;
use std::collections::HashMap;

/// `modeAt(time)`: the game mode at that moment ("regular" | "pve" | "pvp-season")
pub type ModeAt = Box<dyn Fn(&str) -> Option<String> + Send + Sync>;

/// raidKey(r) = `${r.start}|${r.nameId}`
pub fn raid_key(r: &Value) -> String {
    format!("{}|{}", js::template(r.get("start")), js::template(r.get("nameId")))
}

/// createRaidTracker({ modeAt })
pub struct RaidTracker {
    mode_at: Option<ModeAt>,
    /// map is loading, not started yet
    pending: Option<Map<String, Value>>,
    /// raid in progress
    current: Option<Map<String, Value>>,
}

impl RaidTracker {
    pub fn new(mode_at: Option<ModeAt>) -> Self {
        Self { mode_at, pending: None, current: None }
    }

    /// `end` None = undefined (key is not written), Some(Null) = null
    fn finish(&mut self, end: Option<&Value>, reason: &str) -> Option<Value> {
        let mut r = self.current.take()?;
        js::put(&mut r, "end", end);
        r.insert("endReason".into(), reason.into());
        Some(Value::Object(r))
    }

    /// Processes an event; returns the finished raid, if any
    pub fn feed(&mut self, ev: &Value) -> Option<Value> {
        match ev.get("kind").and_then(Value::as_str) {
            Some("raid-map") => {
                let mut p = Map::new();
                js::put(&mut p, "nameId", ev.get("nameId"));
                js::put(&mut p, "map", ev.get("guess"));
                js::put(&mut p, "scene", ev.get("scene"));
                js::put(&mut p, "queued", ev.get("time"));
                p.insert("raidId".into(), Value::Null);
                p.insert("transits".into(), 0.into());
                self.pending = Some(p);
                None
            }
            Some("raid-transit") => {
                if let Some(t) = self.current.as_mut().or(self.pending.as_mut()) {
                    if !js::truthy(t.get("raidId")) {
                        js::put(t, "raidId", ev.get("raidId"));
                    }
                    let prev = if js::truthy(t.get("transits")) { js::to_number(t.get("transits")) } else { 0.0 };
                    t.insert("transits".into(), js::num(js::max(prev, js::to_number(ev.get("count")))));
                }
                None
            }
            Some("raid-start") => {
                // start with an unknown map (e.g. hideout): ignore
                let pending = self.pending.take()?;
                let done = self.finish(pending.get("queued"), "next-raid");
                let mut cur = pending;
                js::put(&mut cur, "start", ev.get("time"));
                let mode = self.mode_at.as_ref().and_then(|f| f(&js::template(ev.get("time")))).filter(|m| !m.is_empty());
                cur.insert("mode".into(), mode.map_or(Value::Null, Value::from));
                let key = raid_key(&Value::Object(cur.clone()));
                cur.insert("key".into(), key.into());
                self.current = Some(cur);
                done
            }
            Some("raid-end") => {
                self.pending = None;
                self.finish(ev.get("time"), "menu")
            }
            _ => None,
        }
    }

    /// Session ended (game closed): the ongoing raid is saved without a known end (`end: null`)
    pub fn close(&mut self) -> Option<Value> {
        self.pending = None;
        self.finish(Some(&Value::Null), "closed")
    }

    /// The ongoing raid right now (copy)
    pub fn current(&self) -> Option<Value> {
        self.current.clone().map(Value::Object)
    }
}

fn parse_time(v: Option<&Value>) -> f64 {
    match v {
        Some(Value::String(s)) if !s.is_empty() => js::date_parse(&s.replacen(' ', "T", 1)),
        _ => f64::NAN,
    }
}

/// A raid record's time ("2026-12-03 18:36:42.944", local time) in ms; NaN if missing
pub fn raid_time_ms(v: Option<&Value>) -> f64 {
    parse_time(v)
}

/// Position screenshots taken during a raid, for the optional cleanup after it ends.
/// `files`: (file name, modified time in ms). A file is picked only if its name has a position
/// (the game's "Screenshot key in raid" format) AND both the minute in its name and its modified
/// time fall between `from_ms` and `to_ms`. Other screenshots are never picked.
pub fn position_shots_in_raid(files: &[(String, f64)], from_ms: f64, to_ms: f64) -> Vec<String> {
    if !from_ms.is_finite() || !to_ms.is_finite() || to_ms < from_ms {
        return vec![];
    }
    const SLACK: f64 = 2_000.0;
    let minute_from = (from_ms / 60_000.0).floor() * 60_000.0;
    files
        .iter()
        .filter(|(name, mtime)| {
            let Some(p) = crate::parse_screenshot_name(name) else { return false };
            let taken = js::date_parse(&p["takenAt"].as_str().unwrap_or("").replacen(' ', "T", 1));
            taken.is_finite()
                && taken >= minute_from
                && taken <= to_ms
                && mtime.is_finite()
                && *mtime >= from_ms - SLACK
                && *mtime <= to_ms + SLACK
        })
        .map(|(n, _)| n.clone())
        .collect()
}

/// raidDuration(r): duration (ms) or None
pub fn raid_duration(r: &Value) -> Option<f64> {
    let a = parse_time(r.get("start"));
    let b = parse_time(r.get("end"));
    (a.is_finite() && b.is_finite() && b >= a).then_some(b - a)
}

/// mergeRaids(existing, fresh, max): merges by key (the newer one wins), sorts by start from newest to oldest,
/// returns the first `max` records (JS default 3000: [`MAX_RAIDS`]).
pub fn merge_raids(existing: &[Value], fresh: &[Value], max: usize) -> Vec<Value> {
    let mut order: Vec<Value> = Vec::new();
    let mut idx: HashMap<String, usize> = HashMap::new();
    let key_of = |r: &Value| -> Option<String> {
        let k = r.get("key").filter(|k| js::truthy(Some(k)))?;
        Some(serde_json::to_string(k).unwrap_or_default())
    };
    for r in existing {
        if let Some(k) = key_of(r) {
            match idx.get(&k) {
                Some(&i) => order[i] = r.clone(),
                None => {
                    idx.insert(k, order.len());
                    order.push(r.clone());
                }
            }
        }
    }
    for r in fresh {
        let Some(k) = key_of(r) else { continue };
        let Some(obj) = r.as_object() else { continue };
        let mut merged = match idx.get(&k).map(|&i| &order[i]) {
            Some(Value::Object(o)) => o.clone(),
            _ => Map::new(),
        };
        for (a, b) in obj {
            merged.insert(a.clone(), b.clone());
        }
        match idx.get(&k) {
            Some(&i) => order[i] = Value::Object(merged),
            None => {
                idx.insert(k, order.len());
                order.push(Value::Object(merged));
            }
        }
    }
    // (a, b) => (a.start < b.start ? 1 : -1): newest to oldest
    order.sort_by(|a, b| match (a.get("start").and_then(Value::as_str), b.get("start").and_then(Value::as_str)) {
        (Some(x), Some(y)) => y.cmp(x),
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (None, None) => Ordering::Equal,
    });
    order.truncate(max);
    order
}

/// Default upper limit of mergeRaids
pub const MAX_RAIDS: usize = 3000;
