//! Interoperability test with the old Electron version:
//!   cargo run -p tc-net --example squad_interop -- host 18800
//!   cargo run -p tc-net --example squad_interop -- join TYS1-127.0.0.1-18800-<token>
use serde_json::json;
use std::time::Duration;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let squad =
        tc_net::create_squad(|| json!({ "name": "Rust", "map": "customs", "pos": { "x": 1.5, "y": 0, "z": 2 }, "yaw": 45 }), |_| {});
    match args.get(1).map(String::as_str) {
        Some("host") => {
            let st = squad.host(args.get(2).and_then(|p| p.parse().ok()).unwrap_or(18800));
            let token = st["codes"][0]["code"].as_str().unwrap_or("").rsplit('-').next().unwrap_or("").to_string();
            println!("CODE TYS1-127.0.0.1-{}-{}", st["port"], token);
        }
        Some("join") => {
            squad.join(args.get(2).map(String::as_str).unwrap_or(""));
        }
        _ => return eprintln!("host <port> | join <code>"),
    }
    let secs: u64 = args.get(3).and_then(|s| s.parse().ok()).unwrap_or(6);
    std::thread::sleep(Duration::from_secs(secs));
    let st = squad.state();
    let names: Vec<_> = st["members"].as_array().unwrap().iter().map(|m| m["name"].as_str().unwrap_or("").to_string()).collect();
    println!("MEMBERS {:?} connected={} error={}", names, st["connected"], st["error"]);
    println!("STATE {st}");
}
