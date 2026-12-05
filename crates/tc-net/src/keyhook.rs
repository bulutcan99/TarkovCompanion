//! In-game hotkeys. Windows hotkeys (RegisterHotKey) do not reach us while the game is in front, so the same keys are
//! also read with a low-level keyboard hook (WH_KEYBOARD_LL), the same kind of hook as the mouse one in clickhook.rs.
//!
//! LISTEN ONLY: every key is passed on unchanged via CallNextHookEx (never blocked or altered), no input is sent, the
//! game process is not opened and its memory is not read. A key only counts while the game's window is in front
//! (`clickhook::tarkov_foreground`), and fake (injected) keys sent by other programs are ignored.
use parking_lot::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

/// One hotkey: Windows virtual-key code, the exact modifiers, and the action name it runs.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct KeyBind {
    pub vk: u16,
    pub ctrl: bool,
    pub shift: bool,
    pub alt: bool,
    pub action: String,
}

static BINDS: Mutex<Vec<KeyBind>> = Mutex::new(Vec::new());
static RUNNING: AtomicBool = AtomicBool::new(false);
static STARTED: AtomicBool = AtomicBool::new(false);

/// Accelerator as the settings store it ("F10", "CommandOrControl+Shift+L", "Alt+num5", "Ctrl+Up") → bind.
pub fn parse_accel(accel: &str, action: &str) -> Option<KeyBind> {
    let mut b = KeyBind { vk: 0, ctrl: false, shift: false, alt: false, action: action.to_string() };
    for part in accel.split('+').map(str::trim).filter(|p| !p.is_empty()) {
        let p = part.to_ascii_lowercase();
        match p.as_str() {
            "commandorcontrol" | "cmdorctrl" | "control" | "ctrl" => b.ctrl = true,
            "shift" => b.shift = true,
            "alt" | "option" => b.alt = true,
            _ => {
                if b.vk != 0 {
                    return None;
                }
                b.vk = key_vk(&p)?;
            }
        }
    }
    (b.vk != 0).then_some(b)
}

fn key_vk(k: &str) -> Option<u16> {
    let named = match k {
        "up" => 0x26,
        "down" => 0x28,
        "left" => 0x25,
        "right" => 0x27,
        "insert" => 0x2D,
        "home" => 0x24,
        "end" => 0x23,
        "pageup" => 0x21,
        "pagedown" => 0x22,
        "pause" => 0x13,
        "scrolllock" => 0x91,
        _ => 0,
    };
    if named != 0 {
        return Some(named);
    }
    if let Some(n) = k.strip_prefix('f').and_then(|n| n.parse::<u16>().ok()) {
        return (1..=24).contains(&n).then_some(0x70 + n - 1);
    }
    if let Some(n) = k.strip_prefix("num").and_then(|n| n.parse::<u16>().ok()) {
        return (n <= 9).then_some(0x60 + n);
    }
    let b = k.as_bytes();
    if b.len() == 1 {
        let c = b[0].to_ascii_uppercase();
        if c.is_ascii_uppercase() || c.is_ascii_digit() {
            return Some(c as u16);
        }
    }
    None
}

/// Replaces the key table the hook matches against.
pub fn set_binds(binds: Vec<KeyBind>) {
    *BINDS.lock() = binds;
}

/// Is the hook installed and listening?
pub fn running() -> bool {
    RUNNING.load(Ordering::SeqCst)
}

/// Installs the hook once (it stays for the life of the process). `on_key(action)` runs on a separate thread, only while
/// the game is in front. Returns the error text if Windows refused the hook.
pub fn start(on_key: impl Fn(String) + Send + Sync + 'static) -> Result<(), String> {
    if STARTED.swap(true, Ordering::SeqCst) {
        return Ok(());
    }
    let r = imp::start(Box::new(on_key));
    if r.is_err() {
        STARTED.store(false, Ordering::SeqCst);
    }
    r
}

fn find(vk: u16, ctrl: bool, shift: bool, alt: bool) -> Option<String> {
    BINDS.lock().iter().find(|b| b.vk == vk && b.ctrl == ctrl && b.shift == shift && b.alt == alt).map(|b| b.action.clone())
}

#[cfg(windows)]
mod imp {
    use std::cell::RefCell;
    use std::sync::atomic::Ordering;
    use std::sync::mpsc::SyncSender;
    use std::time::Duration;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_CONTROL, VK_MENU, VK_SHIFT};
    use windows::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, GetMessageW, SetWindowsHookExW, KBDLLHOOKSTRUCT, LLKHF_INJECTED, MSG, WH_KEYBOARD_LL, WM_KEYDOWN, WM_KEYUP,
        WM_SYSKEYDOWN, WM_SYSKEYUP,
    };

    thread_local! {
        static EVENTS: RefCell<Option<SyncSender<String>>> = const { RefCell::new(None) };
        // keys currently held, so auto-repeat does not fire an action again
        static HELD: RefCell<[bool; 256]> = const { RefCell::new([false; 256]) };
    }

    fn down(k: u16) -> bool {
        (unsafe { GetAsyncKeyState(k as i32) } as u16 & 0x8000) != 0
    }

    unsafe extern "system" fn hook_proc(code: i32, w: WPARAM, l: LPARAM) -> LRESULT {
        if code >= 0 {
            let kb = &*(l.0 as *const KBDLLHOOKSTRUCT);
            let vk = (kb.vkCode & 0xFF) as usize;
            let msg = w.0 as u32;
            if msg == WM_KEYUP || msg == WM_SYSKEYUP {
                HELD.with(|h| h.borrow_mut()[vk] = false);
            } else if (msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN) && (kb.flags.0 & LLKHF_INJECTED.0) == 0 {
                let first = HELD.with(|h| !std::mem::replace(&mut h.borrow_mut()[vk], true));
                if first {
                    if let Some(a) = super::find(vk as u16, down(VK_CONTROL.0), down(VK_SHIFT.0), down(VK_MENU.0)) {
                        EVENTS.with(|e| {
                            if let Some(tx) = &*e.borrow() {
                                let _ = tx.try_send(a);
                            }
                        });
                    }
                }
            }
        }
        // The key is always passed on unchanged (never swallowed)
        CallNextHookEx(None, code, w, l)
    }

    pub(super) fn start(on_key: Box<dyn Fn(String) + Send + Sync>) -> Result<(), String> {
        let (tx, rx) = std::sync::mpsc::sync_channel::<String>(16);
        // Supervisor: the window check and the action run off the hook thread so the hook never holds up a key
        std::thread::Builder::new()
            .name("tc-keyhook-check".into())
            .spawn(move || {
                while let Ok(a) = rx.recv() {
                    if crate::clickhook::tarkov_foreground() {
                        on_key(a);
                    }
                }
            })
            .map_err(|e| e.to_string())?;
        let (ready_tx, ready_rx) = std::sync::mpsc::channel::<Result<(), String>>();
        std::thread::Builder::new()
            .name("tc-keyhook".into())
            .spawn(move || {
                EVENTS.with(|e| *e.borrow_mut() = Some(tx));
                unsafe {
                    let hmod = GetModuleHandleW(PCWSTR::null()).ok();
                    match SetWindowsHookExW(WH_KEYBOARD_LL, Some(hook_proc), hmod.map(|h| h.into()), 0) {
                        Ok(_) => {
                            super::RUNNING.store(true, Ordering::SeqCst);
                            let _ = ready_tx.send(Ok(()));
                        }
                        Err(e) => {
                            let _ = ready_tx.send(Err(format!("SetWindowsHookEx {}", e.code().0 as u32 & 0xFFFF)));
                            return;
                        }
                    }
                    let mut msg = MSG::default();
                    while GetMessageW(&mut msg, None, 0, 0).0 > 0 {}
                }
                super::RUNNING.store(false, Ordering::SeqCst);
            })
            .map_err(|e| e.to_string())?;
        ready_rx.recv_timeout(Duration::from_secs(3)).map_err(|e| e.to_string())?
    }
}

#[cfg(not(windows))]
mod imp {
    pub(super) fn start(_on_key: Box<dyn Fn(String) + Send + Sync>) -> Result<(), String> {
        Err("not supported".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accel() {
        let b = parse_accel("F10", "toggleMinimap").unwrap();
        assert_eq!((b.vk, b.ctrl, b.shift, b.alt), (0x79, false, false, false));
        let b = parse_accel("CommandOrControl+Shift+L", "lock").unwrap();
        assert_eq!((b.vk, b.ctrl, b.shift, b.alt), (0x4C, true, true, false));
        assert_eq!(parse_accel("Alt+num5", "x").unwrap().vk, 0x65);
        assert_eq!(parse_accel("Ctrl+Up", "x").unwrap().vk, 0x26);
        assert_eq!(parse_accel("Shift+7", "x").unwrap().vk, 0x37);
        assert_eq!(parse_accel("F3", "x").unwrap().vk, 0x72);
        assert_eq!(parse_accel("Scrolllock", "x").unwrap().vk, 0x91);
        assert!(parse_accel("", "x").is_none());
        assert!(parse_accel("Shift", "x").is_none());
        assert!(parse_accel("F25", "x").is_none());
        set_binds(vec![parse_accel("F9", "toggleGps").unwrap()]);
        assert_eq!(find(0x78, false, false, false).as_deref(), Some("toggleGps"));
        assert_eq!(find(0x78, true, false, false), None);
    }
}
