//! Geliştirme aracı: bir resmi OCR'dan geçirip satırları yazdırır.
//! cargo run -p tc-vision --example ocrdump -- <resim> [ölçek] [psm] [eşik|-] [x y w h]
use tc_vision::ocr::*;

fn main() -> anyhow::Result<()> {
    let a: Vec<String> = std::env::args().collect();
    let mut img = image::open(&a[1])?.to_rgba8();
    let scale: f64 = a.get(2).and_then(|s| s.parse().ok()).unwrap_or(1.5);
    let psm = Psm::from_code(a.get(3).map(|s| s.as_str()).unwrap_or("11"));
    let threshold = a.get(4).and_then(|s| s.parse().ok());
    let (mut ox, mut oy) = (0.0, 0.0);
    if a.len() >= 9 {
        let n: Vec<u32> = a[5..9].iter().map(|s| s.parse().unwrap()).collect();
        img = image::imageops::crop_imm(&img, n[0], n[1], n[2], n[3]).to_image();
        ox = n[0] as f64;
        oy = n[1] as f64;
    }
    let t0 = std::time::Instant::now();
    let g = prepare(&img, PrepareOpts { scale, threshold });
    let t1 = t0.elapsed();
    let r = recognize_gray(&g, RecognizeOpts { psm, words: true })?;
    eprintln!("lang={} prepare={:?} total={:?} lines={} words={}", ocr_language()?, t1, t0.elapsed(), r.lines.len(), r.words.len());
    for l in &r.lines {
        let b = l.bbox.scaled(1.0 / scale);
        println!("{:5.0} {:5.0} {:5.0} {:5.0}  {}", b.x0 + ox, b.y0 + oy, b.x1 + ox, b.y1 + oy, l.text);
    }
    Ok(())
}
