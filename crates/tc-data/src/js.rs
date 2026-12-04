//! Small helpers that mimic JavaScript semantics exactly (truthiness, `||`, `??`, `Object.values`,
//! `Number()`, `String()`, `Math.round`, number formatting). Used to produce the same JSON as the JS output.
use serde_json::{Map, Number, Value};
use std::cmp::Ordering;

/// JS truthiness (`undefined` = None)
pub fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}
/// `a || b`
pub fn or<'a>(a: Option<&'a Value>, b: Option<&'a Value>) -> Option<&'a Value> {
    if truthy(a) {
        a
    } else {
        b
    }
}
/// `a ?? b`
pub fn nullish<'a>(a: Option<&'a Value>, b: Option<&'a Value>) -> Option<&'a Value> {
    match a {
        None | Some(Value::Null) => b,
        _ => a,
    }
}
/// `undefined` -> `null` (JSON.stringify writes an undefined inside an array as null)
pub fn or_null(v: Option<&Value>) -> Value {
    v.cloned().unwrap_or(Value::Null)
}

/// Converts a JS number to a JSON value: integers as integers, NaN/infinity as `null` (like JSON.stringify)
pub fn num(f: f64) -> Value {
    if !f.is_finite() {
        return Value::Null;
    }
    if f.fract() == 0.0 && f.abs() < 9_007_199_254_740_992.0 {
        return Value::from(f as i64); // -0 also becomes 0
    }
    Number::from_f64(f).map(Value::Number).unwrap_or(Value::Null)
}

/// `Number.prototype.toString()`
pub fn fmt_num(f: f64) -> String {
    if f.is_nan() {
        return "NaN".into();
    }
    if f.is_infinite() {
        return if f > 0.0 { "Infinity".into() } else { "-Infinity".into() };
    }
    if f == 0.0 {
        return "0".into();
    }
    let a = f.abs();
    if a >= 1e21 || a < 1e-6 {
        let s = format!("{:e}", f);
        if let Some(pos) = s.find('e') {
            let (m, e) = s.split_at(pos);
            let e = &e[1..];
            return if e.starts_with('-') { format!("{m}e{e}") } else { format!("{m}e+{e}") };
        }
        return s;
    }
    format!("{}", f)
}

/// `String(v)` / template string `${v}`; also the object property key conversion
pub fn to_str(v: Option<&Value>) -> String {
    match v {
        None => "undefined".into(),
        Some(Value::Null) => "null".into(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Number(n)) => {
            if let Some(i) = n.as_i64() {
                i.to_string()
            } else if let Some(u) = n.as_u64() {
                u.to_string()
            } else {
                fmt_num(n.as_f64().unwrap_or(f64::NAN))
            }
        }
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(a)) => a
            .iter()
            .map(|x| match x {
                Value::Null => String::new(),
                _ => to_str(Some(x)),
            })
            .collect::<Vec<_>>()
            .join(","),
        Some(Value::Object(_)) => "[object Object]".into(),
    }
}

/// `Number(v)` / `+v`
pub fn to_num(v: Option<&Value>) -> f64 {
    match v {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(b)) => {
            if *b {
                1.0
            } else {
                0.0
            }
        }
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) => str_to_num(s),
        Some(Value::Array(a)) => match a.len() {
            0 => 0.0,
            1 => str_to_num(&to_str(Some(&a[0]))),
            _ => f64::NAN,
        },
        Some(Value::Object(_)) => f64::NAN,
    }
}
fn str_to_num(s: &str) -> f64 {
    let t = s.trim();
    if t.is_empty() {
        return 0.0;
    }
    match t {
        "Infinity" | "+Infinity" => return f64::INFINITY,
        "-Infinity" => return f64::NEG_INFINITY,
        _ => {}
    }
    for (p, radix) in [("0x", 16), ("0X", 16), ("0o", 8), ("0O", 8), ("0b", 2), ("0B", 2)] {
        if let Some(rest) = t.strip_prefix(p) {
            return u64::from_str_radix(rest, radix).map(|x| x as f64).unwrap_or(f64::NAN);
        }
    }
    if t.bytes().any(|b| b.is_ascii_alphabetic() && b != b'e' && b != b'E') {
        return f64::NAN;
    }
    t.parse::<f64>().unwrap_or(f64::NAN)
}

/// `Math.round` (halves round toward +infinity)
pub fn round(x: f64) -> f64 {
    if !x.is_finite() {
        return x;
    }
    let f = x.floor();
    if x - f >= 0.5 {
        f + 1.0
    } else {
        f
    }
}

fn is_index_key(k: &str) -> bool {
    if k == "0" {
        return true;
    }
    if k.is_empty() || k.starts_with('0') || !k.bytes().all(|b| b.is_ascii_digit()) || k.len() > 10 {
        return false;
    }
    k.parse::<u64>().is_ok_and(|n| n < 4_294_967_295)
}
/// JS property order: keys that look like array indices first (in numeric order), then insertion order
pub fn ordered_entries(m: &Map<String, Value>) -> Vec<(&String, &Value)> {
    let mut idx: Vec<(&String, &Value)> = Vec::new();
    let mut rest: Vec<(&String, &Value)> = Vec::new();
    for (k, v) in m {
        if is_index_key(k) {
            idx.push((k, v));
        } else {
            rest.push((k, v));
        }
    }
    idx.sort_by_key(|(k, _)| k.parse::<u64>().unwrap_or(0));
    idx.extend(rest);
    idx
}
/// `Array.isArray(o) ? o : Object.values(o || {})`
pub fn values(v: Option<&Value>) -> Vec<&Value> {
    match v {
        Some(Value::Array(a)) => a.iter().collect(),
        Some(Value::Object(m)) => ordered_entries(m).into_iter().map(|(_, v)| v).collect(),
        _ => Vec::new(),
    }
}
/// `Object.entries(o || {})`
pub fn entries(v: Option<&Value>) -> Vec<(String, &Value)> {
    match v {
        Some(Value::Array(a)) => a.iter().enumerate().map(|(i, v)| (i.to_string(), v)).collect(),
        Some(Value::Object(m)) => ordered_entries(m).into_iter().map(|(k, v)| (k.clone(), v)).collect(),
        _ => Vec::new(),
    }
}
/// `(o || [])` as an array (empty if not an array)
pub fn arr(v: Option<&Value>) -> &[Value] {
    match v {
        Some(Value::Array(a)) => a.as_slice(),
        _ => &[],
    }
}
/// Dictionary access like `x.data || {}`: `dict[key]`
pub fn get<'a>(dict: Option<&'a Value>, key: &str) -> Option<&'a Value> {
    dict.and_then(|d| d.as_object()).and_then(|m| m.get(key))
}
/// `v?.k`
pub fn at<'a>(v: Option<&'a Value>, k: &str) -> Option<&'a Value> {
    v.and_then(|x| x.as_object()).and_then(|m| m.get(k))
}
/// `j.data || {}`
pub fn data(v: &Value) -> Option<&Value> {
    let d = v.get("data");
    if truthy(d) {
        d
    } else {
        None
    }
}

/// JSON object builder; `opt` behaves like `undefined` in JS (the field is not written at all)
#[derive(Default)]
pub struct Obj(pub Map<String, Value>);
impl Obj {
    pub fn new() -> Self {
        Obj(Map::new())
    }
    pub fn set(mut self, k: &str, v: impl Into<Value>) -> Self {
        self.0.insert(k.to_string(), v.into());
        self
    }
    pub fn opt(mut self, k: &str, v: Option<&Value>) -> Self {
        if let Some(v) = v {
            self.0.insert(k.to_string(), v.clone());
        }
        self
    }
    pub fn opt_owned(mut self, k: &str, v: Option<Value>) -> Self {
        if let Some(v) = v {
            self.0.insert(k.to_string(), v);
        }
        self
    }
    pub fn build(self) -> Value {
        Value::Object(self.0)
    }
}

// ---------- approximation of String.prototype.localeCompare(b, 'en', { numeric: true }) ----------
// ICU root collation: space < punctuation/symbols < digits (by numeric value) < letters (case difference is secondary).
const PUNCT: &str = " _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$";

#[derive(PartialEq, Eq, PartialOrd, Ord, Debug)]
enum Ce {
    Var(usize),
    Digit(usize, String),
    Letter(String),
    Other(u32),
}
fn primary(s: &str) -> Vec<Ce> {
    let cs: Vec<char> = s.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < cs.len() {
        let c = cs[i];
        if c.is_ascii_digit() {
            let st = i;
            while i < cs.len() && cs[i].is_ascii_digit() {
                i += 1;
            }
            let digits: String = cs[st..i].iter().collect();
            let trimmed = digits.trim_start_matches('0');
            let t = if trimmed.is_empty() { "0" } else { trimmed };
            out.push(Ce::Digit(t.len(), t.to_string()));
            continue;
        }
        if c.is_whitespace() {
            out.push(Ce::Var(0));
        } else if let Some(p) = PUNCT.find(c) {
            out.push(Ce::Var(p + 1));
        } else if c.is_alphabetic() {
            out.push(Ce::Letter(c.to_lowercase().collect()));
        } else if c.is_ascii_punctuation() {
            out.push(Ce::Var(PUNCT.len() + 1));
        } else {
            out.push(Ce::Other(c as u32));
        }
        i += 1;
    }
    out
}
pub fn locale_compare(a: &str, b: &str) -> Ordering {
    match primary(a).cmp(&primary(b)) {
        Ordering::Equal => {}
        o => return o,
    }
    // tertiary: lowercase first
    for (x, y) in a.chars().zip(b.chars()) {
        if x != y {
            if x.is_lowercase() && y.is_uppercase() {
                return Ordering::Less;
            }
            if x.is_uppercase() && y.is_lowercase() {
                return Ordering::Greater;
            }
            return x.cmp(&y);
        }
    }
    a.len().cmp(&b.len())
}

/// `Number(n).toLocaleString(locale)` (en-US / tr-TR; at most 3 decimals)
pub fn to_locale_string(f: f64, locale: &str) -> String {
    if f.is_nan() {
        return "NaN".into();
    }
    if f.is_infinite() {
        return if f > 0.0 { "∞".into() } else { "-∞".into() };
    }
    let (group, dec) = if locale.starts_with("tr") { ('.', ',') } else { (',', '.') };
    let s = format!("{:.3}", f.abs());
    let (int, frac) = s.split_once('.').unwrap_or((&s, ""));
    let frac = frac.trim_end_matches('0');
    let mut g = String::new();
    for (i, c) in int.chars().enumerate() {
        if i > 0 && (int.len() - i) % 3 == 0 {
            g.push(group);
        }
        g.push(c);
    }
    let mut out = String::new();
    if f < 0.0 && (int != "0" || !frac.is_empty()) {
        out.push('-');
    }
    out.push_str(&g);
    if !frac.is_empty() {
        out.push(dec);
        out.push_str(frac);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn basics() {
        assert_eq!(fmt_num(15.0), "15");
        assert_eq!(fmt_num(2.5), "2.5");
        assert_eq!(fmt_num(1e21), "1e+21");
        assert_eq!(fmt_num(1.5e-7), "1.5e-7");
        assert_eq!(round(-2.5), -2.0);
        assert_eq!(round(2.5), 3.0);
        assert_eq!(to_num(Some(&json!("1796259359000"))), 1796259359000.0);
        assert!(to_num(Some(&json!("abc"))).is_nan());
        assert_eq!(to_num(Some(&json!(""))), 0.0);
        assert_eq!(to_locale_string(25000.0, "en-US"), "25,000");
        assert_eq!(to_locale_string(1500.0, "tr-TR"), "1.500");
        assert_eq!(to_locale_string(12.5, "en-US"), "12.5");
        assert_eq!(num(3.0), json!(3));
        assert!(!truthy(Some(&json!(0))));
        assert!(truthy(Some(&json!([]))));
        let o = json!({"b": 1, "2": 2, "a": 3, "1": 4});
        let keys: Vec<String> = entries(Some(&o)).into_iter().map(|(k, _)| k).collect();
        assert_eq!(keys, ["1", "2", "b", "a"]);
    }
    #[test]
    fn collation() {
        // expected order is from the output of Node's localeCompare(…, 'en', { numeric: true })
        let mut v = vec![
            "9x19mm",
            "5.56x45mm",
            ".45 ACP",
            "12/70",
            "5.45x39mm",
            "12.7x55mm",
            "Ammo",
            "ammo",
            "20/70",
            "4.6x30mm",
            ".300 Blackout",
            ".338 Lapua Magnum",
            "7.62x51mm",
            "23x75mm",
            "26x75mm",
            "40x46mm",
            "5.7x28mm",
            ".50 BMG",
            "9x18mm",
            "9x39mm",
            "30x29mm",
            "366 TKM",
            "1.5x3",
            "1-5",
        ];
        v.sort_by(|a, b| locale_compare(a, b));
        assert_eq!(
            v,
            [
                ".45 ACP",
                ".50 BMG",
                ".300 Blackout",
                ".338 Lapua Magnum",
                "1-5",
                "1.5x3",
                "4.6x30mm",
                "5.7x28mm",
                "5.45x39mm",
                "5.56x45mm",
                "7.62x51mm",
                "9x18mm",
                "9x19mm",
                "9x39mm",
                "12.7x55mm",
                "12/70",
                "20/70",
                "23x75mm",
                "26x75mm",
                "30x29mm",
                "40x46mm",
                "366 TKM",
                "ammo",
                "Ammo"
            ]
        );
    }
}
