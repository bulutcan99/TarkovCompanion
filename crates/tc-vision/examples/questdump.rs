//! Dev tool: runs the ocr:questShots logic on images.
//! cargo run -p tc-vision --example questdump -- <cands.json: {tasks:[{key,names}]}> <image>...   (QMODE=regular|pve|pvp-season skips other modes)
use std::path::PathBuf;
use tc_vision::{quest_shots, Candidate};

fn main() -> anyhow::Result<()> {
    let a: Vec<String> = std::env::args().collect();
    let c: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&a[1])?)?;
    let tasks: Vec<Candidate> = serde_json::from_value(c["tasks"].clone())?;
    let files: Vec<PathBuf> = a[2..].iter().map(PathBuf::from).collect();
    let t0 = std::time::Instant::now();
    let mode = std::env::var("QMODE").ok();
    let r = quest_shots(&files, &tasks, mode.as_deref(), |d, t| eprintln!("progress {d}/{t}"));
    eprintln!("ms={}", t0.elapsed().as_millis());
    println!("{}", serde_json::to_string_pretty(&r)?);
    Ok(())
}
