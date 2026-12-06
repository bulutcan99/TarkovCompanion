//! In-game hotkeys. Windows hotkeys (RegisterHotKey) do not reach us while the game is in front, so the same keys are
//! also watched by a small thread that looks at the key state (GetAsyncKeyState) about 60 times a second.
//!
//! No hook: a low-level keyboard hook would put this app in the way of every key the game gets. This only READS key
//! state: nothing is blocked or altered, no input is sent, the game process is not opened and its memory is not read.
//! A key only counts while the game's window is in front ([`tarkov_foreground`]): the game is recognised by comparing
//! the process id of the foreground window against "EscapeFromTarkov.exe" in the process list (Toolhelp snapshot, no
//! handle is opened), or by window class/title (UnityWndClass + "EscapeFromTarkov").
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

/// Is the game's window in front? (window/process check only; the game process is not opened)
pub fn tarkov_foreground() -> bool {
    #[cfg(windows)]
    {
        imp::tarkov_foreground()
    }
    #[cfg(not(windows))]
    {
        false
    }
}

fn find(vk: u16, ctrl: bool, shift: bool, alt: bool) -> Option<String> {
    BINDS.lock().iter().find(|b| b.vk == vk && b.ctrl == ctrl && b.shift == shift && b.alt == alt).map(|b| b.action.clone())
}

#[cfg(windows)]
mod imp {
    use std::sync::atomic::Ordering;
    use std::time::Duration;
    use windows::Win32::Foundation::{CloseHandle, HWND};
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_CONTROL, VK_MENU, VK_SHIFT};
    use windows::Win32::UI::WindowsAndMessaging::{GetClassNameW, GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId};

    /// How often the key state is looked at (Windows rounds a sleep up to its ~16 ms tick, so ~60 times a second;
    /// a key press lasts longer than that).
    const POLL: Duration = Duration::from_millis(8);

    /// (held now, pressed since the previous look). The second is only a hint (Windows shares it between programs).
    fn key_state(k: u16) -> (bool, bool) {
        let s = unsafe { GetAsyncKeyState(k as i32) } as u16;
        (s & 0x8000 != 0, s & 1 != 0)
    }
    fn down(k: u16) -> bool {
        key_state(k).0
    }

    fn wide_to_string(b: &[u16], n: i32) -> String {
        String::from_utf16_lossy(&b[..n.max(0) as usize])
    }

    /// Is the foreground window Tarkov's? (the game process is not opened)
    pub(super) fn tarkov_foreground() -> bool {
        unsafe {
            let fg: HWND = GetForegroundWindow();
            if fg.0.is_null() {
                return false;
            }
            let mut pid = 0u32;
            if GetWindowThreadProcessId(fg, Some(&mut pid)) == 0 || pid == 0 {
                return false;
            }
            if process_name_is(pid, "escapefromtarkov.exe") {
                return true;
            }
            let mut cls = [0u16; 128];
            let n = GetClassNameW(fg, &mut cls);
            let mut title = [0u16; 256];
            let t = GetWindowTextW(fg, &mut title);
            wide_to_string(&cls, n) == "UnityWndClass" && wide_to_string(&title, t) == "EscapeFromTarkov"
        }
    }

    /// Exe name of the pid in the process list (snapshot). No handle is opened on the process.
    fn process_name_is(pid: u32, exe_lower: &str) -> bool {
        unsafe {
            let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return false };
            let mut e = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
            let mut found = false;
            let mut ok = Process32FirstW(snap, &mut e).is_ok();
            while ok {
                if e.th32ProcessID == pid {
                    let len = e.szExeFile.iter().position(|c| *c == 0).unwrap_or(e.szExeFile.len());
                    found = String::from_utf16_lossy(&e.szExeFile[..len]).to_lowercase() == exe_lower;
                    break;
                }
                ok = Process32NextW(snap, &mut e).is_ok();
            }
            let _ = CloseHandle(snap);
            found
        }
    }

    pub(super) fn start(on_key: Box<dyn Fn(String) + Send + Sync>) -> Result<(), String> {
        std::thread::Builder::new()
            .name("tc-keys".into())
            .spawn(move || {
                super::RUNNING.store(true, Ordering::SeqCst);
                let mut held = [true; 256]; // keys already down when it starts don't count
                loop {
                    std::thread::sleep(POLL);
                    let mut vks: Vec<u16> = super::BINDS.lock().iter().map(|b| b.vk & 0xFF).collect();
                    vks.sort_unstable();
                    vks.dedup();
                    let mut fire = None;
                    for vk in vks {
                        let (now, since) = key_state(vk);
                        let pressed = !held[vk as usize] && (now || since);
                        held[vk as usize] = now;
                        if pressed && fire.is_none() {
                            fire = super::find(vk, down(VK_CONTROL.0), down(VK_SHIFT.0), down(VK_MENU.0));
                        }
                    }
                    if let Some(a) = fire {
                        if tarkov_foreground() {
                            on_key(a);
                        }
                    }
                }
            })
            .map(|_| ())
            .map_err(|e| e.to_string())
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
        let _ = tarkov_foreground(); // must run without crashing
    }
}
