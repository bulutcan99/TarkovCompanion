//! A few window operations Tauri doesn't provide (only for OUR OWN windows):
//! showing without stealing focus, transparency, not taking focus, window screenshot (self-test).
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

/// Hide. Done directly: the window library doesn't know show_inactive showed the window, so its own hide does nothing.
pub fn hide(w: &WebviewWindow) {
    #[cfg(windows)]
    if let Some(h) = hwnd(w) {
        unsafe {
            let _ = ShowWindow(h, SW_HIDE);
        }
        return;
    }
    let _ = w.hide();
}

/// Show but don't take focus (don't steal focus from the game)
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

/// Overall window opacity (0..1); Electron's setOpacity
pub fn set_opacity(w: &WebviewWindow, opacity: f64) {
    #[cfg(windows)]
    if let Some(h) = hwnd(w) {
        unsafe {
            let ex = GetWindowLongW(h, GWL_EXSTYLE);
            if opacity >= 0.999 {
                // don't remove the layered style: so the background doesn't break on transparent windows (GPS, info box)
                let _ = SetLayeredWindowAttributes(h, COLORREF(0), 255, LWA_ALPHA);
            } else {
                SetWindowLongW(h, GWL_EXSTYLE, ex | WS_EX_LAYERED.0 as i32);
                let _ = SetLayeredWindowAttributes(h, COLORREF(0), (opacity.clamp(0.1, 1.0) * 255.0) as u8, LWA_ALPHA);
            }
        }
    }
}

/// Don't take focus when clicked (locked overlay, info box)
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

/// Moves files to the Recycle Bin (never deletes them for good); true if Windows reports success.
/// Used only by the optional "position screenshots to the Recycle Bin after the raid" setting.
pub fn recycle(paths: &[std::path::PathBuf]) -> bool {
    if paths.is_empty() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows::core::PCWSTR;
        use windows::Win32::UI::Shell::{
            SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FO_DELETE, SHFILEOPSTRUCTW,
        };
        // pFrom: full paths separated by NUL, ending with two NULs
        let mut from: Vec<u16> = Vec::new();
        for p in paths {
            from.extend(p.as_os_str().encode_wide());
            from.push(0);
        }
        from.push(0);
        let mut op = SHFILEOPSTRUCTW {
            wFunc: FO_DELETE,
            pFrom: PCWSTR(from.as_ptr()),
            fFlags: (FOF_ALLOWUNDO.0 | FOF_NOCONFIRMATION.0 | FOF_SILENT.0 | FOF_NOERRORUI.0) as u16,
            ..Default::default()
        };
        let r = unsafe { SHFileOperationW(&mut op) };
        return r == 0 && !op.fAnyOperationsAborted.as_bool();
    }
    #[allow(unreachable_code)]
    false
}

/// Capture our own window's content as PNG (for self-test only)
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
        // PW_CLIENTONLY | PW_RENDERFULLCONTENT: also draws WebView2 content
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
