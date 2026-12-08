//! The app's own log file, for bug reports: `<user dir>\logs\app.log`, kept small (about 1 MB, then renamed to
//! app.1.log, app.2.log; older ones are dropped). Only the app's own errors go here: no settings, paths of the
//! user's files are kept out where we can, and nothing is sent anywhere. The user attaches it to a report if they want.
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use std::io::Write;
use std::path::PathBuf;

const MAX_BYTES: u64 = 1024 * 1024;
const KEEP: usize = 2;
static LOCK: Lazy<Mutex<()>> = Lazy::new(|| Mutex::new(()));

pub fn dir() -> PathBuf {
    crate::user_dir().join("logs")
}
pub fn file() -> PathBuf {
    dir().join("app.log")
}

fn rotate(path: &std::path::Path) {
    if std::fs::metadata(path).map(|m| m.len() < MAX_BYTES).unwrap_or(true) {
        return;
    }
    for i in (1..KEEP).rev() {
        let _ = std::fs::rename(dir().join(format!("app.{i}.log")), dir().join(format!("app.{}.log", i + 1)));
    }
    let _ = std::fs::rename(path, dir().join("app.1.log"));
}

/// One line: `2026-12-08T12:00:00Z ERROR [where] message`. Also printed to the console in debug builds.
pub fn write(level: &str, area: &str, msg: &str) {
    let line = format!("{} {level} [{area}] {}\n", chrono::Utc::now().format("%Y-%m-%dT%H:%M:%SZ"), msg.replace('\n', " | "));
    if cfg!(debug_assertions) {
        eprint!("{line}");
    }
    let _g = LOCK.lock();
    let path = file();
    let _ = std::fs::create_dir_all(dir());
    rotate(&path);
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        let _ = f.write_all(line.as_bytes());
    }
}
pub fn error(area: &str, msg: impl AsRef<str>) {
    write("ERROR", area, msg.as_ref());
}
pub fn info(area: &str, msg: impl AsRef<str>) {
    write("INFO", area, msg.as_ref());
}

/// The last `n` lines of the current log (for "copy diagnostics")
pub fn tail(n: usize) -> Vec<String> {
    let text = std::fs::read_to_string(file()).unwrap_or_default();
    let lines: Vec<&str> = text.lines().collect();
    lines[lines.len().saturating_sub(n)..].iter().map(|s| s.to_string()).collect()
}

/// Panics go to the log too (release builds have no console)
pub fn install_panic_hook() {
    let prev = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let loc = info.location().map(|l| format!("{}:{}", l.file(), l.line())).unwrap_or_default();
        let msg = info
            .payload()
            .downcast_ref::<&str>()
            .map(|s| s.to_string())
            .or_else(|| info.payload().downcast_ref::<String>().cloned())
            .unwrap_or_default();
        write("PANIC", &loc, &msg);
        prev(info);
    }));
}
