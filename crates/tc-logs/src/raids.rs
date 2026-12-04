//! Raid geçmişi (src/raids.js): application log olaylarından (raid-map, raid-transit, raid-start, raid-end)
//! raid kayıtları çıkarır. Saf mantık; dosya okumaz. Bir oyun oturumu (log klasörü) için bir izleyici kullanılır.
//!
//! Raid kaydı: { nameId, map, scene, queued, raidId, transits, start, mode, key, end, endReason }
//!   queued = harita yüklenmeye başladı, start = GameStarted, end = menüye dönüş (yoksa null)
//!   endReason: 'menu' (normal), 'next-raid' (bitiş görülmeden yeni raid başladı), 'closed' (oyun kapandı / log bitti)
use crate::js;
use serde_json::{Map, Value};
use std::cmp::Ordering;
use std::collections::HashMap;

/// `modeAt(time)`: o andaki oyun modu ("regular" | "pve" | "pvp-season")
pub type ModeAt = Box<dyn Fn(&str) -> Option<String> + Send + Sync>;

/// raidKey(r) = `${r.start}|${r.nameId}`
pub fn raid_key(r: &Value) -> String {
    format!("{}|{}", js::template(r.get("start")), js::template(r.get("nameId")))
}

/// createRaidTracker({ modeAt })
pub struct RaidTracker {
    mode_at: Option<ModeAt>,
    /// harita yükleniyor, henüz başlamadı
    pending: Option<Map<String, Value>>,
    /// raid sürüyor
    current: Option<Map<String, Value>>,
}

impl RaidTracker {
    pub fn new(mode_at: Option<ModeAt>) -> Self {
        Self { mode_at, pending: None, current: None }
    }

    /// `end` None = undefined (anahtar yazılmaz), Some(Null) = null
    fn finish(&mut self, end: Option<&Value>, reason: &str) -> Option<Value> {
        let mut r = self.current.take()?;
        js::put(&mut r, "end", end);
        r.insert("endReason".into(), reason.into());
        Some(Value::Object(r))
    }

    /// Bir olayı işler; biten raid varsa onu döndürür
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
                // haritası bilinmeyen başlangıç (ör. hideout): yok say
                let pending = self.pending.take()?;
                let done = self.finish(pending.get("queued"), "next-raid");
                let mut cur = pending;
                js::put(&mut cur, "start", ev.get("time"));
                let mode = self
                    .mode_at
                    .as_ref()
                    .and_then(|f| f(&js::template(ev.get("time"))))
                    .filter(|m| !m.is_empty());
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

    /// Oturum bitti (oyun kapandı): süren raid bitişi bilinmeden (`end: null`) kaydedilir
    pub fn close(&mut self) -> Option<Value> {
        self.pending = None;
        self.finish(Some(&Value::Null), "closed")
    }

    /// Şu an süren raid (kopya)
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

/// raidDuration(r): süre (ms) veya None
pub fn raid_duration(r: &Value) -> Option<f64> {
    let a = parse_time(r.get("start"));
    let b = parse_time(r.get("end"));
    (a.is_finite() && b.is_finite() && b >= a).then_some(b - a)
}

/// mergeRaids(existing, fresh, max): anahtara göre birleştirir (yenisi kazanır), başlangıca göre yeniden eskiye
/// sıralar, ilk `max` kaydı döner (JS varsayılanı 3000: [`MAX_RAIDS`]).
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
    // (a, b) => (a.start < b.start ? 1 : -1): yeniden eskiye
    order.sort_by(|a, b| match (a.get("start").and_then(Value::as_str), b.get("start").and_then(Value::as_str)) {
        (Some(x), Some(y)) => y.cmp(x),
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (None, None) => Ordering::Equal,
    });
    order.truncate(max);
    order
}

/// mergeRaids'in varsayılan üst sınırı
pub const MAX_RAIDS: usize = 3000;
