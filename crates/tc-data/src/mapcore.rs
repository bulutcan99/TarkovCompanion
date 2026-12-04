//! src/renderer/mapcore.js `findInteractiveMap` (the JS file stays in place for the UI).
use crate::js::{arr, to_str};
use serde_json::Value;

/// Interactive map settings from tarkov.dev maps.json (group array); `Value::Null` if missing.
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
