//! Shift+Click item recognition — same method as RatScanner (open source): a Windows low-level mouse hook
//! (WH_MOUSE_LL). It used to be a separate C# program (src/native/TarkovYardimciFare.cs); it now runs inside this process,
//! on its own thread.
//!
//! LISTEN ONLY: it never blocks or alters a click (every event is passed on unchanged via CallNextHookEx),
//! sends no input, does NOT open the game process, and does not read its memory. It recognises the game by comparing the process id
//! of the foreground window against "EscapeFromTarkov.exe" in the process list (Toolhelp snapshot, no handle is opened),
//! or by window class/title (UnityWndClass + "EscapeFromTarkov").
//! Fake (injected) clicks sent by other programs are ignored.
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

const DEBOUNCE: Duration = Duration::from_millis(700);

/// Which click counts: Alt+Shift+left click (default) or Shift+left click. Read by the hook procedure.
static NEED_ALT: AtomicBool = AtomicBool::new(true);

/// `true`: Alt+Shift+click (default); `false`: Shift+click.
pub fn set_need_alt(on: bool) {
    NEED_ALT.store(on, Ordering::Relaxed);
}

struct St {
    running: bool,
    starting: bool,
    error: Option<String>,
    thread_id: u32,
    thread: Option<std::thread::JoinHandle<()>>,
}
struct Shared {
    is_enabled: Box<dyn Fn() -> bool + Send + Sync>,
    on_shift_click: Box<dyn Fn() + Send + Sync>,
    any_window: AtomicBool,
    last: Mutex<Option<Instant>>,
    st: Mutex<St>,
}
impl Shared {
    fn handle(&self) {
        if !(self.is_enabled)() {
            return;
        }
        {
            let mut last = self.last.lock();
            let now = Instant::now();
            if last.is_some_and(|l| now.duration_since(l) < DEBOUNCE) {
                return;
            }
            *last = Some(now);
        }
        (self.on_shift_click)();
    }
}

pub struct ClickHook {
    sh: Arc<Shared>,
}

/// clickhook.js `createClickHook({ isEnabled, onShiftClick })`. `on_shift_click` is not called on the hook's thread but on
/// a separate thread; repeated clicks within 700 ms are ignored.
pub fn create_click_hook(
    is_enabled: impl Fn() -> bool + Send + Sync + 'static,
    on_shift_click: impl Fn() + Send + Sync + 'static,
) -> ClickHook {
    ClickHook {
        sh: Arc::new(Shared {
            is_enabled: Box::new(is_enabled),
            on_shift_click: Box::new(on_shift_click),
            any_window: AtomicBool::new(false),
            last: Mutex::new(None),
            st: Mutex::new(St { running: false, starting: false, error: None, thread_id: 0, thread: None }),
        }),
    }
}

impl ClickHook {
    /// For testing: report every Shift+Click even when the game is not in front (`--any` in the C# version).
    pub fn set_any_window(&self, any: bool) {
        self.sh.any_window.store(any, Ordering::Relaxed);
    }
    /// Installs the hook (waits at most ~3 s for it to be installed or to fail). If already running, only returns the state.
    pub fn start(&self) -> Value {
        {
            let mut st = self.sh.st.lock();
            if st.running || st.starting {
                drop(st);
                return self.state();
            }
            st.error = None;
            st.starting = true;
        }
        let (tx, rx) = std::sync::mpsc::channel::<Result<u32, String>>();
        let sh = self.sh.clone();
        let spawned = std::thread::Builder::new().name("tc-clickhook".into()).spawn(move || imp::run(sh, tx));
        let mut st = self.sh.st.lock();
        match spawned {
            Err(e) => {
                st.starting = false;
                st.error = Some(tc_core::T!("Fare dinleyicisi başlatılamadı: {err}. F3 her durumda çalışır.", err = e));
            }
            Ok(h) => {
                st.thread = Some(h);
                drop(st);
                let r = rx.recv_timeout(Duration::from_secs(3));
                let mut st = self.sh.st.lock();
                st.starting = false;
                match r {
                    Ok(Ok(tid)) => {
                        st.thread_id = tid;
                        st.running = true;
                    }
                    Ok(Err(e)) => {
                        st.error = Some(e);
                        st.thread.take();
                    }
                    Err(_) => st.error = Some(tc_core::T!("Fare dinleyicisi başlatılamadı. F3 her durumda çalışır.")),
                }
            }
        }
        self.state()
    }
    /// Removes the hook and ends the thread.
    pub fn stop(&self) {
        let (tid, th) = {
            let mut st = self.sh.st.lock();
            st.running = false;
            st.starting = false;
            (std::mem::take(&mut st.thread_id), st.thread.take())
        };
        if tid != 0 {
            imp::quit(tid);
        }
        if let Some(h) = th {
            let _ = h.join();
        }
    }
    /// `{running, starting, error, method}` (method: "native" or null)
    pub fn state(&self) -> Value {
        let st = self.sh.st.lock();
        json!({ "running": st.running, "starting": st.starting, "error": st.error, "method": if st.running { Value::from("native") } else { Value::Null } })
    }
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

impl Drop for ClickHook {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(windows)]
mod imp {
    use super::Shared;
    use std::cell::RefCell;
    use std::sync::atomic::Ordering;
    use std::sync::mpsc::{Sender, SyncSender};
    use std::sync::Arc;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_CONTROL, VK_MENU, VK_SHIFT};
    use windows::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, GetClassNameW, GetForegroundWindow, GetMessageW, GetWindowTextW, GetWindowThreadProcessId, PeekMessageW,
        PostThreadMessageW, SetWindowsHookExW, UnhookWindowsHookEx, LLMHF_INJECTED, MSG, MSLLHOOKSTRUCT, PM_NOREMOVE, WH_MOUSE_LL,
        WM_LBUTTONDOWN, WM_QUIT,
    };

    thread_local! {
        // The hook procedure runs on the thread that installed it; it forwards the event to the supervisor thread.
        static EVENTS: RefCell<Option<SyncSender<()>>> = const { RefCell::new(None) };
    }

    fn down(k: u16) -> bool {
        (unsafe { GetAsyncKeyState(k as i32) } as u16 & 0x8000) != 0
    }

    unsafe extern "system" fn hook_proc(code: i32, w: WPARAM, l: LPARAM) -> LRESULT {
        // Shift held (plus Alt when that's the setting, never without it), no Ctrl; not an injected click. Only reads information.
        if code >= 0
            && w.0 as u32 == WM_LBUTTONDOWN
            && down(VK_SHIFT.0)
            && !down(VK_CONTROL.0)
            && down(VK_MENU.0) == super::NEED_ALT.load(Ordering::Relaxed)
        {
            let ms = &*(l.0 as *const MSLLHOOKSTRUCT);
            if ms.flags & LLMHF_INJECTED == 0 {
                EVENTS.with(|e| {
                    if let Some(tx) = &*e.borrow() {
                        let _ = tx.try_send(());
                    }
                });
            }
        }
        // The event is always passed on unchanged (never swallowed)
        CallNextHookEx(None, code, w, l)
    }

    fn wide_to_string(b: &[u16], n: i32) -> String {
        String::from_utf16_lossy(&b[..n.max(0) as usize])
    }

    /// Is the foreground window Tarkov's? (IsTarkovForeground logic from RatScanner; the game process is not opened)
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

    pub(super) fn run(sh: Arc<Shared>, ready: Sender<Result<u32, String>>) {
        // Supervisor: a separate thread so the window check does not hold up the hook
        let (tx, rx) = std::sync::mpsc::sync_channel::<()>(16);
        let sh2 = sh.clone();
        let checker = std::thread::Builder::new().name("tc-clickhook-check".into()).spawn(move || {
            while rx.recv().is_ok() {
                if sh2.any_window.load(Ordering::Relaxed) || tarkov_foreground() {
                    sh2.handle();
                }
            }
        });
        if let Err(e) = checker {
            let _ = ready.send(Err(tc_core::T!("Fare dinleyicisi başlatılamadı: {err}. F3 her durumda çalışır.", err = e)));
            return;
        }
        EVENTS.with(|e| *e.borrow_mut() = Some(tx));
        unsafe {
            let tid = GetCurrentThreadId();
            let mut msg = MSG::default();
            // Create the message queue so that PostThreadMessage works
            let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
            let hmod = GetModuleHandleW(PCWSTR::null()).ok();
            let hook = SetWindowsHookExW(WH_MOUSE_LL, Some(hook_proc), hmod.map(|h| h.into()), 0);
            let hook = match hook {
                Ok(h) => h,
                Err(e) => {
                    EVENTS.with(|e| *e.borrow_mut() = None);
                    let code = (e.code().0 as u32 & 0xFFFF).to_string();
                    let _ =
                        ready.send(Err(tc_core::T!("Windows fare kancasını açmadı (kod {code}). F3 her durumda çalışır.", code = code)));
                    return;
                }
            };
            let _ = ready.send(Ok(tid));
            while GetMessageW(&mut msg, None, 0, 0).0 > 0 {}
            let _ = UnhookWindowsHookEx(hook);
        }
        EVENTS.with(|e| *e.borrow_mut() = None); // the supervisor ends
        let mut st = sh.st.lock();
        st.running = false;
    }

    pub(super) fn quit(tid: u32) {
        unsafe {
            let _ = PostThreadMessageW(tid, WM_QUIT, WPARAM(0), LPARAM(0));
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::Shared;
    use std::sync::mpsc::Sender;
    use std::sync::Arc;
    pub(super) fn run(_sh: Arc<Shared>, ready: Sender<Result<u32, String>>) {
        let _ = ready.send(Err(tc_core::T!("Fare dinleyicisi başlatılamadı. F3 her durumda çalışır.")));
    }
    pub(super) fn quit(_tid: u32) {}
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    #[test]
    fn debounce() {
        let n = Arc::new(AtomicUsize::new(0));
        let n2 = n.clone();
        let h = create_click_hook(
            || true,
            move || {
                n2.fetch_add(1, Ordering::SeqCst);
            },
        );
        h.sh.handle();
        h.sh.handle();
        assert_eq!(n.load(Ordering::SeqCst), 1);
        let off = create_click_hook(|| false, || panic!("must not be called while disabled"));
        off.sh.handle();
    }

    #[cfg(windows)]
    #[test]
    fn install_uninstall() {
        let h = create_click_hook(|| true, || {});
        let st = h.start();
        assert_eq!(st["running"], true, "{st}");
        assert_eq!(h.start()["running"], true); // second start: same hook
        let _ = imp::tarkov_foreground(); // must run without crashing
        h.stop();
        let st = h.state();
        assert_eq!(st["running"], false);
        assert_eq!(st["starting"], false);
        // can be reinstalled
        assert_eq!(h.start()["running"], true);
        h.stop();
    }
}
