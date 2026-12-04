//! Text recognition: Windows' built-in OCR engine (Windows.Media.Ocr). Free, runs entirely on this computer,
//! downloads or sends nothing. Images are processed in memory only.
//! Tesseract's psm modes don't exist here; the important ones are emulated (see [`Psm`]).
use anyhow::{anyhow, Result};
use image::{imageops, GrayImage, Luma, RgbaImage};
use serde::{Deserialize, Serialize};

/// Page segmentation mode (counterpart of tesseract psm)
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Psm {
    /// '7': single line. All words are joined left to right on one line (large gap = two spaces).
    SingleLine,
    /// '6': block. Windows OCR's own lines.
    #[default]
    Block,
    /// '11': sparse text. Windows lines are split into separate lines at large horizontal gaps.
    Sparse,
}
impl Psm {
    /// "7" / "6" / "11" (unknown → Block)
    pub fn from_code(s: &str) -> Psm {
        match s.trim() {
            "7" | "8" | "13" => Psm::SingleLine,
            "11" | "12" => Psm::Sparse,
            _ => Psm::Block,
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct BBox {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
}
impl BBox {
    fn union(&self, o: &BBox) -> BBox {
        BBox { x0: self.x0.min(o.x0), y0: self.y0.min(o.y0), x1: self.x1.max(o.x1), y1: self.y1.max(o.y1) }
    }
    pub fn h(&self) -> f64 {
        self.y1 - self.y0
    }
    pub fn scaled(&self, k: f64) -> BBox {
        BBox { x0: self.x0 * k, y0: self.y0 * k, x1: self.x1 * k, y1: self.y1 * k }
    }
}

/// A line or a word. `conf`: Windows OCR gives no confidence score → always `null`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct OcrText {
    pub text: String,
    pub conf: Option<f64>,
    pub bbox: BBox,
}

/// ocr.js `recognize` result: `{text, lines:[{text,conf,bbox}], words:[...]}`
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct OcrResult {
    pub text: String,
    pub lines: Vec<OcrText>,
    pub words: Vec<OcrText>,
}

#[derive(Debug, Clone, Copy, Default)]
pub struct RecognizeOpts {
    pub psm: Psm,
    /// whether word boxes are returned too (`words` is empty if false)
    pub words: bool,
}

#[derive(Debug, Clone, Copy)]
pub struct PrepareOpts {
    pub scale: f64,
    /// if given: inverted gray value < threshold → 0, otherwise 255
    pub threshold: Option<u8>,
}
impl Default for PrepareOpts {
    fn default() -> Self {
        PrepareOpts { scale: 2.0, threshold: None }
    }
}

/// Image prepared for OCR: gray, inverted (dark text on light background), enlarged, optional threshold.
pub fn prepare(img: &RgbaImage, o: PrepareOpts) -> GrayImage {
    let (w, h) = img.dimensions();
    let src = img.as_raw();
    let mut buf = vec![0u8; (w * h) as usize];
    for (o_px, p) in buf.iter_mut().zip(src.as_chunks::<4>().0) {
        let v = 255.0 - (0.114 * p[2] as f32 + 0.587 * p[1] as f32 + 0.299 * p[0] as f32);
        *o_px = match o.threshold {
            Some(t) => {
                if v < t as f32 {
                    0
                } else {
                    255
                }
            }
            None => (v + 0.5).clamp(0.0, 255.0) as u8,
        };
    }
    let mut g = GrayImage::from_raw(w, h, buf).expect("size");
    if (o.scale - 1.0).abs() > 1e-9 {
        let nw = ((w as f64 * o.scale).round() as u32).max(1);
        let nh = ((h as f64 * o.scale).round() as u32).max(1);
        g = imageops::resize(&g, nw, nh, imageops::FilterType::CatmullRom);
    }
    g
}

/// prepare + PNG encoding (`prepare` in JS returned a PNG)
pub fn prepare_png(img: &RgbaImage, o: PrepareOpts) -> Result<Vec<u8>> {
    let g = prepare(img, o);
    let mut out = std::io::Cursor::new(Vec::new());
    g.write_to(&mut out, image::ImageFormat::Png)?;
    Ok(out.into_inner())
}

/// Recognize PNG/JPEG/BMP bytes (ocr.js `recognize(png, {psm, words})`)
pub fn recognize(bytes: &[u8], o: RecognizeOpts) -> Result<OcrResult> {
    let img = image::load_from_memory(bytes)?.to_luma8();
    recognize_gray(&img, o)
}

/// Recognize a gray image. The psm emulation is applied to Windows OCR's lines.
pub fn recognize_gray(img: &GrayImage, o: RecognizeOpts) -> Result<OcrResult> {
    Ok(assemble(raw_lines(img)?, o))
}

/// Several psm views from a single recognition pass (e.g. both sparse and block for the quest screen)
pub fn recognize_gray_multi(img: &GrayImage, opts: &[RecognizeOpts]) -> Result<Vec<OcrResult>> {
    let raw = raw_lines(img)?;
    Ok(opts.iter().map(|o| assemble(raw.clone(), *o)).collect())
}

fn raw_lines(img: &GrayImage) -> Result<Vec<Vec<OcrText>>> {
    if img.width() == 0 || img.height() == 0 {
        return Ok(vec![]);
    }
    // Windows OCR can miss text touching the edge: add some padding using the edge color
    let pad = 16u32;
    let padded = pad_image(img, pad);
    let raw = engine::recognize_lines(&padded)?;
    let off = pad as f64;
    Ok(raw
        .into_iter()
        .map(|ws| {
            ws.into_iter()
                .map(|w| OcrText {
                    text: w.text,
                    conf: None,
                    bbox: BBox { x0: w.bbox.x0 - off, y0: w.bbox.y0 - off, x1: w.bbox.x1 - off, y1: w.bbox.y1 - off },
                })
                .collect()
        })
        .collect())
}

fn pad_image(img: &GrayImage, pad: u32) -> GrayImage {
    let (w, h) = img.dimensions();
    // median of the edge pixels
    let mut edge: Vec<u8> = Vec::new();
    for x in 0..w {
        edge.push(img.get_pixel(x, 0).0[0]);
        edge.push(img.get_pixel(x, h - 1).0[0]);
    }
    for y in 0..h {
        edge.push(img.get_pixel(0, y).0[0]);
        edge.push(img.get_pixel(w - 1, y).0[0]);
    }
    edge.sort_unstable();
    let bg = edge.get(edge.len() / 2).copied().unwrap_or(255);
    let mut out = GrayImage::from_pixel(w + 2 * pad, h + 2 * pad, Luma([bg]));
    imageops::replace(&mut out, img, pad as i64, pad as i64);
    out
}

fn line_of(ws: &[OcrText], sep_gaps: bool) -> OcrText {
    let mut text = String::new();
    let mut bbox = ws[0].bbox;
    for (i, w) in ws.iter().enumerate() {
        if i > 0 {
            let prev = &ws[i - 1];
            let gap = w.bbox.x0 - prev.bbox.x1;
            let hgt = prev.bbox.h().max(w.bbox.h()).max(1.0);
            // like tesseract preserve_interword_spaces: a wide gap becomes multiple spaces
            text.push_str(if sep_gaps && gap > hgt * 1.2 { "   " } else { " " });
        }
        text.push_str(&w.text);
        bbox = bbox.union(&w.bbox);
    }
    OcrText { text: text.trim().to_string(), conf: None, bbox }
}

fn bbox_of(ws: &[OcrText]) -> BBox {
    ws.iter().skip(1).fold(ws[0].bbox, |b, w| b.union(&w.bbox))
}

/// Merge line fragments on the same horizontal alignment. `max_gap`: largest gap in units of line height (None: unlimited).
fn merge_rows(raw: Vec<Vec<OcrText>>, max_gap: Option<f64>) -> Vec<Vec<OcrText>> {
    let mut lines: Vec<Vec<OcrText>> = raw;
    for ws in lines.iter_mut() {
        ws.sort_by(|a, b| a.bbox.x0.partial_cmp(&b.bbox.x0).unwrap_or(std::cmp::Ordering::Equal));
    }
    lines.sort_by(|a, b| a[0].bbox.x0.partial_cmp(&b[0].bbox.x0).unwrap_or(std::cmp::Ordering::Equal));
    let mut out: Vec<(BBox, Vec<OcrText>)> = Vec::new();
    for ws in lines {
        let b = bbox_of(&ws);
        let target = out.iter_mut().find(|(t, _)| {
            let ov = t.y1.min(b.y1) - t.y0.max(b.y0);
            let h = t.h().min(b.h()).max(1.0);
            let gap = b.x0 - t.x1;
            ov >= 0.6 * h && gap >= -0.5 * h && max_gap.is_none_or(|m| gap <= m * t.h().max(b.h()))
        });
        match target {
            Some((t, tw)) => {
                *t = t.union(&b);
                tw.extend(ws);
            }
            None => out.push((b, ws)),
        }
    }
    // reading order: top to bottom, left to right
    out.sort_by(|a, b| a.0.y0.total_cmp(&b.0.y0).then(a.0.x0.total_cmp(&b.0.x0)));
    out.into_iter().map(|x| x.1).collect()
}

/// Lines per psm from Windows lines (each a list of words)
fn assemble(raw: Vec<Vec<OcrText>>, o: RecognizeOpts) -> OcrResult {
    let raw: Vec<Vec<OcrText>> = raw
        .into_iter()
        .map(|ws| {
            ws.into_iter()
                .map(|mut w| {
                    // In the game font the zero has a slash: Windows OCR reads it as "Ø"
                    w.text = w.text.trim().replace(['Ø', 'ø'], "0");
                    w
                })
                .filter(|w| !w.text.is_empty())
                .collect::<Vec<_>>()
        })
        .filter(|ws: &Vec<OcrText>| !ws.is_empty())
        .collect();
    let all_words: Vec<OcrText> = raw.iter().flatten().cloned().collect();
    // Windows OCR can split a line at places like a dash ("Sew it Good -" / "part 4"): fragments on the same
    // alignment are merged. In block mode the whole row (like tesseract psm 6), in sparse mode only nearby ones.
    let mut raw = merge_rows(raw, if o.psm == Psm::Block { None } else { Some(1.5) });
    let lines: Vec<OcrText> = match o.psm {
        Psm::Block => raw.iter().map(|ws| line_of(ws, true)).collect(),
        Psm::SingleLine => {
            let mut ws = all_words.clone();
            ws.sort_by(|a, b| a.bbox.x0.partial_cmp(&b.bbox.x0).unwrap_or(std::cmp::Ordering::Equal));
            if ws.is_empty() {
                vec![]
            } else {
                vec![line_of(&ws, true)]
            }
        }
        Psm::Sparse => {
            let mut out = Vec::new();
            for ws in raw.iter_mut() {
                ws.sort_by(|a, b| a.bbox.x0.partial_cmp(&b.bbox.x0).unwrap_or(std::cmp::Ordering::Equal));
                let mut start = 0;
                for i in 1..=ws.len() {
                    let split = i == ws.len() || {
                        let (p, w) = (&ws[i - 1], &ws[i]);
                        let hgt = p.bbox.h().max(w.bbox.h()).max(1.0);
                        w.bbox.x0 - p.bbox.x1 > hgt * 1.5
                    };
                    if split {
                        out.push(line_of(&ws[start..i], false));
                        start = i;
                    }
                }
            }
            out
        }
    };
    let lines: Vec<OcrText> = lines.into_iter().filter(|l| !l.text.is_empty()).collect();
    let text = lines.iter().map(|l| l.text.as_str()).collect::<Vec<_>>().join("\n");
    OcrResult { text: if text.is_empty() { text } else { text + "\n" }, lines, words: if o.words { all_words } else { vec![] } }
}

/// Selected recognition language (BCP-47), e.g. "en-US"
pub fn ocr_language() -> Result<String> {
    engine::language()
}

/// Available recognition languages
pub fn available_languages() -> Vec<String> {
    engine::available().unwrap_or_default()
}

#[cfg(windows)]
mod engine {
    use super::*;
    use once_cell::sync::OnceCell;
    use parking_lot::Mutex;
    use windows::core::HSTRING;
    use windows::Globalization::Language;
    use windows::Graphics::Imaging::{BitmapAlphaMode, BitmapPixelFormat, SoftwareBitmap};
    use windows::Media::Ocr::OcrEngine;
    use windows::Storage::Streams::DataWriter;

    struct Eng {
        e: OcrEngine,
        tag: String,
    }
    static ENGINE: OnceCell<Mutex<Eng>> = OnceCell::new();

    fn com() {
        static INIT: OnceCell<()> = OnceCell::new();
        INIT.get_or_init(|| unsafe {
            // Use an MTA within the process (no per-thread CoInitialize needed)
            let _ = windows::Win32::System::Com::CoIncrementMTAUsage();
        });
    }

    pub fn available() -> Result<Vec<String>> {
        com();
        let langs = OcrEngine::AvailableRecognizerLanguages()?;
        let mut out = Vec::new();
        for l in langs {
            out.push(l.LanguageTag()?.to_string());
        }
        Ok(out)
    }

    /// The game UI is English: en-US, else another en-*, else a Latin-script language (tr…), last the user profile.
    fn create() -> Result<Eng> {
        com();
        let langs = OcrEngine::AvailableRecognizerLanguages()?;
        let mut tags: Vec<(String, String)> = Vec::new();
        for l in langs {
            let script = l.Script().map(|s| s.to_string()).unwrap_or_default();
            tags.push((l.LanguageTag()?.to_string(), script));
        }
        let pick = tags
            .iter()
            .find(|(t, _)| t.eq_ignore_ascii_case("en-US"))
            .or_else(|| tags.iter().find(|(t, _)| t.to_ascii_lowercase().starts_with("en")))
            .or_else(|| tags.iter().find(|(t, _)| t.to_ascii_lowercase().starts_with("tr")))
            .or_else(|| tags.iter().find(|(_, s)| s == "Latn"));
        if let Some((tag, _)) = pick {
            let lang = Language::CreateLanguage(&HSTRING::from(tag.as_str()))?;
            if let Ok(e) = OcrEngine::TryCreateFromLanguage(&lang) {
                return Ok(Eng { e, tag: tag.clone() });
            }
        }
        let e = OcrEngine::TryCreateFromUserProfileLanguages().map_err(|_| {
            anyhow!(tc_core::T!("Windows yazı tanıma (OCR) dili yüklü değil. Ayarlar → Saat ve dil → Dil bölümünden İngilizce ekle."))
        })?;
        let tag = e.RecognizerLanguage().and_then(|l| l.LanguageTag()).map(|s| s.to_string()).unwrap_or_default();
        Ok(Eng { e, tag })
    }

    fn get() -> Result<&'static Mutex<Eng>> {
        ENGINE.get_or_try_init(|| create().map(Mutex::new))
    }

    pub fn language() -> Result<String> {
        Ok(get()?.lock().tag.clone())
    }

    pub fn recognize_lines(img: &GrayImage) -> Result<Vec<Vec<OcrText>>> {
        let (w, h) = img.dimensions();
        let max = OcrEngine::MaxImageDimension().unwrap_or(10000);
        if w > max || h > max {
            return Err(anyhow!("OCR: image too large ({w}x{h} > {max})"));
        }
        let mut bgra = Vec::with_capacity((w * h * 4) as usize);
        for p in img.pixels() {
            let v = p.0[0];
            bgra.extend_from_slice(&[v, v, v, 255]);
        }
        let eng = get()?.lock();
        let dw = DataWriter::new()?;
        dw.WriteBytes(&bgra)?;
        let buf = dw.DetachBuffer()?;
        let bmp = SoftwareBitmap::CreateCopyWithAlphaFromBuffer(
            &buf,
            BitmapPixelFormat::Bgra8,
            w as i32,
            h as i32,
            BitmapAlphaMode::Premultiplied,
        )?;
        let res = eng.e.RecognizeAsync(&bmp)?.get()?;
        let mut out = Vec::new();
        for line in res.Lines()? {
            let mut ws = Vec::new();
            for word in line.Words()? {
                let r = word.BoundingRect()?;
                ws.push(OcrText {
                    text: word.Text()?.to_string(),
                    conf: None,
                    bbox: BBox { x0: r.X as f64, y0: r.Y as f64, x1: (r.X + r.Width) as f64, y1: (r.Y + r.Height) as f64 },
                });
            }
            out.push(ws);
        }
        let _ = bmp.Close();
        Ok(out)
    }
}

#[cfg(not(windows))]
mod engine {
    use super::*;
    pub fn available() -> Result<Vec<String>> {
        Ok(vec![])
    }
    pub fn language() -> Result<String> {
        Err(anyhow!("OCR is only available on Windows"))
    }
    pub fn recognize_lines(_img: &GrayImage) -> Result<Vec<Vec<OcrText>>> {
        Err(anyhow!("OCR is only available on Windows"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn w(t: &str, x0: f64, x1: f64) -> OcrText {
        OcrText { text: t.into(), conf: None, bbox: BBox { x0, y0: 0.0, x1, y1: 10.0 } }
    }
    #[test]
    fn psm_emulation() {
        let raw = vec![vec![w("NAME", 0.0, 40.0), w("TRADER", 45.0, 90.0), w("Prapor", 200.0, 250.0)]];
        let s = assemble(raw.clone(), RecognizeOpts { psm: Psm::Sparse, words: true });
        assert_eq!(s.lines.iter().map(|l| l.text.as_str()).collect::<Vec<_>>(), ["NAME TRADER", "Prapor"]);
        assert_eq!(s.words.len(), 3);
        let b = assemble(raw.clone(), RecognizeOpts { psm: Psm::Block, words: false });
        assert_eq!(b.lines[0].text, "NAME TRADER   Prapor");
        assert!(b.words.is_empty());
        let two = vec![vec![w("b", 50.0, 60.0)], vec![w("a", 0.0, 10.0)]];
        let one = assemble(two, RecognizeOpts { psm: Psm::SingleLine, words: false });
        assert_eq!(one.lines.len(), 1);
        assert_eq!(one.lines[0].text, "a   b");
        assert_eq!(one.lines[0].bbox, BBox { x0: 0.0, y0: 0.0, x1: 60.0, y1: 10.0 });
        // A line Windows split at a dash gets merged; a distant column stays separate in sparse mode and is merged in block mode
        let split = vec![
            vec![w("Sew", 0.0, 30.0), w("Good", 35.0, 70.0), w("-", 75.0, 80.0)],
            vec![w("part", 88.0, 120.0), w("4", 125.0, 130.0)],
            vec![w("Shoreline", 400.0, 480.0)],
        ];
        let s = assemble(split.clone(), RecognizeOpts { psm: Psm::Sparse, words: false });
        assert_eq!(s.lines.iter().map(|l| l.text.as_str()).collect::<Vec<_>>(), ["Sew Good - part 4", "Shoreline"]);
        let b = assemble(split, RecognizeOpts { psm: Psm::Block, words: false });
        assert_eq!(b.lines.iter().map(|l| l.text.as_str()).collect::<Vec<_>>(), ["Sew Good - part 4   Shoreline"]);
    }
    #[test]
    fn prepare_inverts_and_scales() {
        let mut img = RgbaImage::from_pixel(4, 2, image::Rgba([255, 255, 255, 255]));
        img.put_pixel(0, 0, image::Rgba([0, 0, 0, 255]));
        let g = prepare(&img, PrepareOpts { scale: 1.0, threshold: None });
        assert_eq!(g.get_pixel(0, 0).0[0], 255);
        assert_eq!(g.get_pixel(1, 0).0[0], 0);
        let g = prepare(&img, PrepareOpts { scale: 2.0, threshold: Some(110) });
        assert_eq!(g.dimensions(), (8, 4));
    }
}
