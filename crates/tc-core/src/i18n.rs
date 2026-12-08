//! UI language (counterpart of src/i18n.js). Source texts are written in Turkish and used as keys;
//! their English versions live in src/locales/en/*.json (embedded at build time). Text without a translation is returned as is.
//!   t("Görev tamamlandı", &[])             → "Quest completed" (en)
//!   t("{n} görev bulundu", &[("n", "3")])  → "3 quests found"
use include_dir::{include_dir, Dir};
use once_cell::sync::Lazy;
use parking_lot::RwLock;
use serde_json::{Map, Value};

static LOCALES: Dir = include_dir!("$CARGO_MANIFEST_DIR/../../src/locales/en");
pub const LANGS: [&str; 2] = ["en", "tr"];

static DICT: Lazy<Map<String, Value>> = Lazy::new(|| {
    let mut files: Vec<_> = LOCALES.files().filter(|f| f.path().extension().is_some_and(|e| e == "json")).collect();
    files.sort_by_key(|f| f.path().to_path_buf());
    let mut out = Map::new();
    for f in files {
        let text = f.contents_utf8().unwrap_or("").trim_start_matches('\u{feff}');
        match serde_json::from_str::<Map<String, Value>>(text) {
            Ok(m) => out.extend(m),
            Err(e) => crate::applog::error("i18n", format!("could not read {}: {e}", f.path().display())),
        }
    }
    out
});
static LANG: Lazy<RwLock<String>> = Lazy::new(|| RwLock::new("en".into()));

pub fn set_lang(l: &str) {
    *LANG.write() = if LANGS.contains(&l) { l.to_string() } else { "en".into() };
}
pub fn lang() -> String {
    LANG.read().clone()
}

/// Fills `{key}` placeholders; an unknown key is left as is.
pub fn fill(s: &str, vars: &[(&str, &str)]) -> String {
    if vars.is_empty() {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('{') {
        out.push_str(&rest[..i]);
        let tail = &rest[i + 1..];
        match tail.find('}') {
            Some(j) if tail[..j].chars().all(|c| c.is_alphanumeric() || c == '_') && !tail[..j].is_empty() => {
                let k = &tail[..j];
                match vars.iter().find(|(n, _)| *n == k) {
                    Some((_, v)) => out.push_str(v),
                    None => {
                        out.push('{');
                        out.push_str(k);
                        out.push('}');
                    }
                }
                rest = &tail[j + 1..];
            }
            _ => {
                out.push('{');
                rest = tail;
            }
        }
    }
    out.push_str(rest);
    out
}

pub fn t(s: &str, vars: &[(&str, &str)]) -> String {
    if *LANG.read() == "tr" {
        return fill(s, vars);
    }
    let tr = DICT.get(s).and_then(|v| v.as_str()).unwrap_or(s);
    fill(tr, vars)
}

/// `T!("metin")` ya da `T!("{n} adet", n = 3)`
#[macro_export]
macro_rules! T {
    ($s:expr) => { $crate::i18n::t($s, &[]) };
    ($s:expr, $($k:ident = $v:expr),+ $(,)?) => {{
        let vals: Vec<(&str, String)> = vec![$((stringify!($k), ($v).to_string())),+];
        let refs: Vec<(&str, &str)> = vals.iter().map(|(k, v)| (*k, v.as_str())).collect();
        $crate::i18n::t($s, &refs)
    }};
}

/// Bundle given to the UI (`tq.i18n` in the preload)
pub fn bundle() -> Value {
    let l = lang();
    let dict = if l == "tr" { Map::new() } else { DICT.clone() };
    serde_json::json!({ "lang": l, "dict": dict })
}
/// The whole English dictionary (regardless of the language)
pub fn en_dict() -> Value {
    Value::Object(DICT.clone())
}
pub fn locale() -> &'static str {
    if *LANG.read() == "tr" {
        "tr-TR"
    } else {
        "en-US"
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fills() {
        assert_eq!(fill("{n} görev {x}", &[("n", "3")]), "3 görev {x}");
        assert_eq!(fill("a {b", &[("b", "1")]), "a {b");
    }
}
