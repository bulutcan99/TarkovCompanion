//! src/renderer/mapcore.js `findInteractiveMap` (JS dosyası arayüz için yerinde kalır).
use crate::js::{arr, to_str};
use serde_json::Value;

/// tarkov.dev maps.json (grup dizisi) içinden etkileşimli harita ayarı; yoksa `Value::Null`.
pub fn find_interactive_map(maps_json: &Value, normalized_name: &str) -> Value {
    for g in arr(Some(maps_json)) {
        for m in arr(g.get("maps")) {
            if m.get("projection").and_then(Value::as_str) != Some("interactive") {
                continue;
            }
            let key_ok = m.get("key").and_then(Value::as_str) == Some(normalized_name);
            let group_ok = g.get("normalizedName").and_then(Value::as_str) == Some(normalized_name);
            let alt_ok = arr(m.get("altMaps")).iter().any(|a| a.is_string() && to_str(Some(a)) == normalized_name);
            if key_ok || group_ok || alt_ok {
                return m.clone();
            }
        }
    }
    Value::Null
}
