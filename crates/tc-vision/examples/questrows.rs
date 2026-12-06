//! Dev tool: prints every OCR line of Tasks-screen screenshots with the row's median background colour and the state
//! `row_status` reads from it.
//! cargo run -p tc-vision --example questrows -- <image>...
use tc_vision::quest::{quest_lines, row_color, row_status};

fn main() -> anyhow::Result<()> {
    for f in std::env::args().skip(1) {
        let img = image::open(&f)?.to_rgba8();
        println!("== {f}");
        for (t, b) in quest_lines(&img)? {
            if b.x0 > img.width() as f64 * 0.3 {
                continue;
            }
            println!("{:>4} {:<40} {:?} {:?}", b.y0 as i32, t, row_color(&img, &b), row_status(&img, &b));
        }
    }
    Ok(())
}
