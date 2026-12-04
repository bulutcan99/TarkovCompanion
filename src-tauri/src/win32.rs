//! Tauri'nin vermediği birkaç pencere işlemi (yalnızca KENDİ pencerelerimiz için):
//! odak çalmadan gösterme, saydamlık, odak almama, pencerenin ekran görüntüsü (self-test).
use tauri::WebviewWindow;

#[cfg(windows)]
use windows::Win32::{
    Foundation::{COLORREF, HWND},
    Graphics::Gdi::*,
    Storage::Xps::{PrintWindow, PRINT_WINDOW_FLAGS},
    UI::WindowsAndMessaging::*,
};

#[cfg(windows)]
fn hwnd(w: &WebviewWindow) -> Option<HWND> {
    w.hwnd().ok().map(|h| HWND(h.0 as _))
}

/// Göster ama odağı alma (oyundan odağı çalmasın)
pub fn show_inactive(w: &WebviewWindow) {
    #[cfg(windows)]
    if let Some(h) = hwnd(w) {
        unsafe {
            let _ = ShowWindow(h, SW_SHOWNOACTIVATE);
            let _ = SetWindowPos(h, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        }
        return;
    }
    let _ = w.show();
}

/// Pencerenin genel saydamlığı (0..1); Electron'daki setOpacity
pub fn set_opacity(w: &WebviewWindow, opacity: f64) {
    #[cfg(windows)]
    if let Some(h) = hwnd(w) {
        unsafe {
            let ex = GetWindowLongW(h, GWL_EXSTYLE);
            if opacity >= 0.999 {
                // katmanlı stili kaldırma: saydam pencerelerde (GPS, bilgi kutusu) arka plan bozulmasın
                let _ = SetLayeredWindowAttributes(h, COLORREF(0), 255, LWA_ALPHA);
            } else {
                SetWindowLongW(h, GWL_EXSTYLE, ex | WS_EX_LAYERED.0 as i32);
                let _ = SetLayeredWindowAttributes(h, COLORREF(0), (opacity.clamp(0.1, 1.0) * 255.0) as u8, LWA_ALPHA);
            }
        }
    }
}

/// Tıklanınca odak almasın (kilitli overlay, bilgi kutusu)
pub fn set_no_activate(w: &WebviewWindow, on: bool) {
    #[cfg(windows)]
    if let Some(h) = hwnd(w) {
        unsafe {
            let ex = GetWindowLongW(h, GWL_EXSTYLE);
            let flag = WS_EX_NOACTIVATE.0 as i32;
            SetWindowLongW(h, GWL_EXSTYLE, if on { ex | flag } else { ex & !flag });
        }
    }
}

/// Kendi penceremizin içeriğini PNG olarak al (yalnızca self-test için)
pub fn capture_png(w: &WebviewWindow) -> Option<Vec<u8>> {
    #[cfg(windows)]
    unsafe {
        let h = hwnd(w)?;
        let mut rc = Default::default();
        GetClientRect(h, &mut rc).ok()?;
        let (width, height) = (rc.right - rc.left, rc.bottom - rc.top);
        if width <= 0 || height <= 0 {
            return None;
        }
        let hdc = GetDC(Some(h));
        let mem = CreateCompatibleDC(Some(hdc));
        let bmp = CreateCompatibleBitmap(hdc, width, height);
        let old = SelectObject(mem, bmp.into());
        // PW_CLIENTONLY | PW_RENDERFULLCONTENT: WebView2 içeriğini de çizer
        let ok = PrintWindow(h, mem, PRINT_WINDOW_FLAGS(1 | 2)).as_bool();
        let mut info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut buf = vec![0u8; (width * height * 4) as usize];
        let lines = GetDIBits(mem, bmp, 0, height as u32, Some(buf.as_mut_ptr() as _), &mut info, DIB_RGB_COLORS);
        SelectObject(mem, old);
        let _ = DeleteObject(bmp.into());
        let _ = DeleteDC(mem);
        ReleaseDC(Some(h), hdc);
        if !ok || lines == 0 {
            return None;
        }
        for px in buf.as_chunks_mut::<4>().0 {
            px.swap(0, 2); // BGRA → RGBA
            px[3] = 255;
        }
        let img = image::RgbaImage::from_raw(width as u32, height as u32, buf)?;
        let mut out = std::io::Cursor::new(Vec::new());
        img.write_to(&mut out, image::ImageFormat::Png).ok()?;
        return Some(out.into_inner());
    }
    #[allow(unreachable_code)]
    None
}
