//! Small helpers that mimic JavaScript semantics exactly (ToNumber, ToString, truthy, Math.round,
//! Date.parse, String.prototype.trim, UTF-16 slice). Needed because the JS code's behaviour shows up in the JSON output.
use chrono::{DateTime, Local, TimeZone};
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{Map, Value};

/// Contents of the JS `\s` class (WhiteSpace + LineTerminator). Differs from Rust `\s`: U+FEFF is included, U+0085 is not.
pub(crate) const WS: &str = r"\t\n\x0B\x0C\r \xA0\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}";
/// JS `.` (no s flag): everything except line terminators
pub(crate) const DOT: &str = r"[^\n\r\x{2028}\x{2029}]";

fn is_js_ws(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\x0B' | '\x0C' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200A}' | '\u{2028}' | '\u{2029}' | '\u{202F}' | '\u{205F}' | '\u{3000}' | '\u{FEFF}'
    )
}

/// String.prototype.trim
pub(crate) fn trim(s: &str) -> &str {
    s.trim_matches(is_js_ws)
}

/// `text.split(/\r?\n/)`
pub(crate) fn split_lines(text: &str) -> impl Iterator<Item = &str> {
    text.split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l))
}

/// f64 -> JSON number; like JSON.stringify: NaN/Infinity -> null, integers without decimals, -0 -> 0.
pub(crate) fn num(x: f64) -> Value {
    if !x.is_finite() {
        Value::Null
    } else if x.fract() == 0.0 && x.abs() < 9_007_199_254_740_992.0 {
        Value::from(x as i64)
    } else {
        Value::from(x)
    }
}

/// JS truthiness (undefined = None)
pub(crate) fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|x| x != 0.0 && !x.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// StringToNumber (`Number("…")`)
pub(crate) fn str_to_number(s: &str) -> f64 {
    static DEC: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$").unwrap());
    let s = trim(s);
    if s.is_empty() {
        return 0.0;
    }
    match s {
        "Infinity" | "+Infinity" => return f64::INFINITY,
        "-Infinity" => return f64::NEG_INFINITY,
        _ => {}
    }
    let radix = |p: &str, r: u32| -> f64 {
        if p.is_empty() || !p.chars().all(|c| c.is_digit(r)) {
            return f64::NAN;
        }
        p.chars().fold(0.0, |acc, c| acc * r as f64 + c.to_digit(r).unwrap() as f64)
    };
    let lower = s.get(..2).map(|p| p.to_ascii_lowercase());
    match lower.as_deref() {
        Some("0x") => return radix(&s[2..], 16),
        Some("0o") => return radix(&s[2..], 8),
        Some("0b") => return radix(&s[2..], 2),
        _ => {}
    }
    if DEC.is_match(s) {
        s.parse::<f64>().unwrap_or(f64::NAN)
    } else {
        f64::NAN
    }
}

/// ToNumber (`Number(v)`); None = undefined -> NaN
pub(crate) fn to_number(v: Option<&Value>) -> f64 {
    match v {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(b)) => f64::from(u8::from(*b)),
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) => str_to_number(s),
        Some(a @ Value::Array(_)) => str_to_number(&to_string(a)),
        Some(Value::Object(_)) => f64::NAN,
    }
}

/// Number.prototype.toString()
pub(crate) fn num_to_string(x: f64) -> String {
    if x.is_nan() {
        return "NaN".into();
    }
    if x.is_infinite() {
        return if x > 0.0 { "Infinity".into() } else { "-Infinity".into() };
    }
    if x == 0.0 {
        return "0".into();
    }
    let a = x.abs();
    if a >= 1e21 || a < 1e-6 {
        let s = format!("{x:e}");
        // JS: "1e+21", Rust: "1e21"
        match s.find('e') {
            Some(i) if !s[i + 1..].starts_with('-') => format!("{}e+{}", &s[..i], &s[i + 1..]),
            _ => s,
        }
    } else {
        format!("{x}")
    }
}

/// ToString (`String(v)`, template string). Objects give "[object Object]".
pub(crate) fn to_string(v: &Value) -> String {
    match v {
        Value::Null => "null".into(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => match (n.as_i64(), n.as_u64()) {
            (Some(i), _) => i.to_string(),
            (_, Some(u)) => num_to_string(u as f64),
            _ => num_to_string(n.as_f64().unwrap_or(f64::NAN)),
        },
        Value::String(s) => s.clone(),
        Value::Array(a) => a.iter().map(|e| if e.is_null() { String::new() } else { to_string(e) }).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}

/// `${v}`: undefined -> "undefined"
pub(crate) fn template(v: Option<&Value>) -> String {
    v.map(to_string).unwrap_or_else(|| "undefined".into())
}

/// Math.round (halves round toward +infinity)
pub(crate) fn round(x: f64) -> f64 {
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

/// Math.max(a, b)
pub(crate) fn max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.max(b)
    }
}

/// `str.slice(0, n)` (counts UTF-16 code units; a dangling half of a surrogate pair is dropped)
pub(crate) fn slice_utf16(s: &str, n: usize) -> String {
    let mut used = 0;
    let mut out = String::new();
    for c in s.chars() {
        used += c.len_utf16();
        if used > n {
            break;
        }
        out.push(c);
    }
    out
}

pub(crate) fn len_utf16(s: &str) -> usize {
    s.chars().map(char::len_utf16).sum()
}

/// `{ k: v }` (if v is undefined, JSON.stringify omits the key)
pub(crate) fn put(m: &mut Map<String, Value>, k: &str, v: Option<&Value>) {
    match v {
        Some(v) => {
            m.insert(k.into(), v.clone());
        }
        None => {
            m.remove(k);
        }
    }
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// `new Date(s).getTime()` (V8's ISO format; date-time is local time, date-only is UTC). NaN if invalid.
/// V8's non-ISO "legacy" formats are not supported (never used in this code).
pub(crate) fn date_parse(s: &str) -> f64 {
    static ISO: Lazy<Regex> = Lazy::new(|| {
        Regex::new(r"^([+-][0-9]{6}|[0-9]{4})(?:-([0-9]{2})(?:-([0-9]{2}))?)?(?:T([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\.([0-9]+))?)?(Z|[+-][0-9]{2}:[0-9]{2})?)?$").unwrap()
    });
    let Some(c) = ISO.captures(s) else { return f64::NAN };
    let g = |i: usize| c.get(i).map(|m| m.as_str());
    let n = |i: usize, d: i64| g(i).map_or(d, |v| v.parse::<i64>().unwrap_or(0));
    let ys = g(1).unwrap_or("");
    if ys == "-000000" {
        return f64::NAN;
    }
    let year = ys.parse::<i64>().unwrap_or(0);
    let (month, day) = (n(2, 1), n(3, 1));
    let (h, mi, sec) = (n(4, 0), n(5, 0), n(6, 0));
    let ms = g(7).map_or(0, |f| {
        let mut t: String = f.chars().take(3).collect();
        while t.len() < 3 {
            t.push('0');
        }
        t.parse::<i64>().unwrap_or(0)
    });
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) || h > 24 || mi > 59 || sec > 59 {
        return f64::NAN;
    }
    if h == 24 && (mi != 0 || sec != 0 || ms != 0) {
        return f64::NAN;
    }
    let days = days_from_civil(year, month, 1) + day - 1;
    let mut t = days * 86_400_000 + h * 3_600_000 + mi * 60_000 + sec * 1000 + ms;
    let has_time = g(4).is_some();
    match g(8) {
        Some("Z") => {}
        Some(off) => {
            let sign = if off.starts_with('-') { -1 } else { 1 };
            let oh: i64 = off[1..3].parse().unwrap_or(0);
            let om: i64 = off[4..6].parse().unwrap_or(0);
            if oh > 23 || om > 59 {
                return f64::NAN;
            }
            t -= sign * (oh * 3_600_000 + om * 60_000);
        }
        None if has_time => {
            let Some(naive) = DateTime::from_timestamp_millis(t).map(|d| d.naive_utc()) else { return f64::NAN };
            t = match Local.from_local_datetime(&naive).earliest() {
                Some(d) => d.timestamp_millis(),
                None => {
                    // DST gap: the offset from before the transition is used (ECMAScript)
                    let before = naive - chrono::Duration::days(1);
                    let off = Local.offset_from_utc_datetime(&before).local_minus_utc() as i64;
                    t - off * 1000
                }
            };
        }
        None => {}
    }
    if t.abs() > 8_640_000_000_000_000 {
        return f64::NAN;
    }
    t as f64
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn helpers() {
        assert_eq!(str_to_number(" 10.33 "), 10.33);
        assert_eq!(str_to_number(""), 0.0);
        assert!(str_to_number("1.2.3").is_nan());
        assert!(str_to_number("inf").is_nan());
        assert_eq!(str_to_number("0x10"), 16.0);
        assert_eq!(str_to_number("5."), 5.0);
        assert_eq!(round(-2.5), -2.0);
        assert_eq!(round(2.5), 3.0);
        assert_eq!(round(0.49999999999999994), 0.0);
        assert_eq!(num_to_string(1e21), "1e+21");
        assert_eq!(num_to_string(1.5e-7), "1.5e-7");
        assert_eq!(num_to_string(10.33), "10.33");
        assert_eq!(to_string(&json!([1, null, "a"])), "1,,a");
        assert_eq!(num(-0.0), json!(0));
        assert_eq!(num(f64::NAN), Value::Null);
        assert_eq!(slice_utf16("ab😀c", 3), "ab");
        assert_eq!(date_parse("2026-12-03"), 1_796_256_000_000.0);
        assert_eq!(date_parse("2026-12-03T10:00:00.5Z"), 1_796_292_000_500.0);
        assert!(date_parse("2026-13-03T10:00").is_nan());
        assert!(date_parse("nope").is_nan());
        let local = date_parse("2026-12-03T19:52:47.323");
        let expect = Local.with_ymd_and_hms(2026, 12, 3, 19, 52, 47).unwrap().timestamp_millis() + 323;
        assert_eq!(local, expect as f64);
    }
}
