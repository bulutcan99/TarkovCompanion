//! Keep out of the game's way: the app runs at below-normal priority, and Windows may run it slowly on efficiency
//! cores (EcoQoS). Only OUR OWN process is changed; the game's is never opened or touched.
//!
//! Below-normal priority is set before any window exists, so the WebView processes that draw the pages start with it
//! too (a child process takes the priority of a below-normal parent). For a moment after F3 / Alt+Shift+Click the
//! slow-down is lifted so recognition stays quick. The WebView sets its page and GPU processes to normal / above-normal
//! priority itself, so those (our own child processes, found by parent id) are put back to below normal now and then.
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

static GEN: AtomicU64 = AtomicU64::new(0);

/// At start: below-normal priority + EcoQoS for this process.
pub fn lower() {
    #[cfg(windows)]
    unsafe {
        use windows::Win32::System::Threading::{GetCurrentProcess, SetPriorityClass, BELOW_NORMAL_PRIORITY_CLASS};
        let _ = SetPriorityClass(GetCurrentProcess(), BELOW_NORMAL_PRIORITY_CLASS);
    }
    eco(true);
    std::thread::spawn(|| {
        for wait in [3u64, 10, 30] {
            std::thread::sleep(Duration::from_secs(wait));
            lower_children();
        }
        loop {
            std::thread::sleep(Duration::from_secs(60));
            lower_children();
        }
    });
}

/// Below-normal priority for this app's own WebView processes. Other processes are not opened: only msedgewebview2.exe
/// processes whose parent chain leads to this process.
fn lower_children() {
    #[cfg(windows)]
    unsafe {
        use std::collections::{HashMap, HashSet};
        use windows::Win32::Foundation::CloseHandle;
        use windows::Win32::System::Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
        };
        use windows::Win32::System::Threading::{
            GetCurrentProcessId, GetPriorityClass, OpenProcess, SetPriorityClass, BELOW_NORMAL_PRIORITY_CLASS,
            PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SET_INFORMATION,
        };
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return };
        let mut parent: HashMap<u32, u32> = HashMap::new();
        let mut webview: HashSet<u32> = HashSet::new();
        let mut e = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut ok = Process32FirstW(snap, &mut e).is_ok();
        while ok {
            parent.insert(e.th32ProcessID, e.th32ParentProcessID);
            let len = e.szExeFile.iter().position(|c| *c == 0).unwrap_or(e.szExeFile.len());
            if String::from_utf16_lossy(&e.szExeFile[..len]).eq_ignore_ascii_case("msedgewebview2.exe") {
                webview.insert(e.th32ProcessID);
            }
            ok = Process32NextW(snap, &mut e).is_ok();
        }
        let _ = CloseHandle(snap);
        let me = GetCurrentProcessId();
        let mut ours: HashSet<u32> = HashSet::from([me]);
        // a few rounds reach grandchildren (WebView main process -> its page / GPU processes)
        for _ in 0..4 {
            for (&pid, &pp) in &parent {
                if pid != 0 && ours.contains(&pp) {
                    ours.insert(pid);
                }
            }
        }
        // only the WebView's own processes (msedgewebview2.exe), never anything else
        ours.retain(|p| webview.contains(p));
        for pid in ours {
            if let Ok(h) = OpenProcess(PROCESS_SET_INFORMATION | PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
                if GetPriorityClass(h) != BELOW_NORMAL_PRIORITY_CLASS.0 {
                    let _ = SetPriorityClass(h, BELOW_NORMAL_PRIORITY_CLASS);
                }
                let _ = CloseHandle(h);
            }
        }
    }
}

/// Recognition is starting: run at full speed for a couple of seconds, then slow down again.
pub fn boost() {
    let gen = GEN.fetch_add(1, Ordering::SeqCst) + 1;
    eco(false);
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(2500));
        if GEN.load(Ordering::SeqCst) == gen {
            eco(true);
        }
    });
}

/// EcoQoS on/off (Windows 11; older versions ignore it).
fn eco(on: bool) {
    #[cfg(windows)]
    unsafe {
        use windows::Win32::System::Threading::{
            GetCurrentProcess, ProcessPowerThrottling, SetProcessInformation, PROCESS_POWER_THROTTLING_CURRENT_VERSION,
            PROCESS_POWER_THROTTLING_EXECUTION_SPEED, PROCESS_POWER_THROTTLING_STATE,
        };
        let st = PROCESS_POWER_THROTTLING_STATE {
            Version: PROCESS_POWER_THROTTLING_CURRENT_VERSION,
            ControlMask: PROCESS_POWER_THROTTLING_EXECUTION_SPEED,
            StateMask: if on { PROCESS_POWER_THROTTLING_EXECUTION_SPEED } else { 0 },
        };
        let _ = SetProcessInformation(
            GetCurrentProcess(),
            ProcessPowerThrottling,
            &st as *const _ as *const std::ffi::c_void,
            std::mem::size_of::<PROCESS_POWER_THROTTLING_STATE>() as u32,
        );
    }
    #[cfg(not(windows))]
    let _ = on;
}
