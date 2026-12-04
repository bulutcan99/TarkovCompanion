//! Geliştirme aracı: kits:layout çıktısını JSON yazdırır (JS çıktısıyla karşılaştırmak için).
//! cargo run -p tc-vision --example layoutdump -- <resim> <cands.json: {list:[{key,names}], all:[...]}>
use tc_vision::{layout_image, Candidate};

fn main() -> anyhow::Result<()> {
    let a: Vec<String> = std::env::args().collect();
    let img = image::open(&a[1])?.to_rgba8();
    let c: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&a[2])?)?;
    let list: Vec<Candidate> = serde_json::from_value(c["list"].clone())?;
    let all: Vec<Candidate> = serde_json::from_value(c["all"].clone())?;
    let t0 = std::time::Instant::now();
    let lay = layout_image(&img, "x.png", &list, &all)?;
    eprintln!("ms={}", t0.elapsed().as_millis());
    println!("{}", serde_json::to_string_pretty(&lay)?);
    Ok(())
}
