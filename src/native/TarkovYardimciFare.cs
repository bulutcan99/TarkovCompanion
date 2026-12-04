// Tarkov Yardımcı — Shift+Click dinleyicisi.
// RatScanner (açık kaynak) ile aynı yöntem: Windows'un düşük seviye fare kancası (WH_MOUSE_LL).
//
// NE YAPAR: Shift + sol tık olduğunda, öndeki pencere Escape from Tarkov'a aitse
//           standart çıktıya "SC x y" yazar. Hepsi bu.
// NE YAPMAZ: Tıklamayı engellemez ya da değiştirmez (CallNextHookEx ile aynen iletir),
//           hiçbir girdi göndermez, oyun işlemini açmaz, belleğini okumaz.
//           Oyunu sadece öndeki pencerenin işlem kimliğini, adı "EscapeFromTarkov" olan işlemlerle
//           karşılaştırarak tanır (RatScanner'ın IsTarkovForeground'u gibi).
// Başka programların gönderdiği sahte (enjekte) tıklamaları yok sayar.
// Ana uygulama kapanınca (stdin kapanır) bu da kapanır.
//
// Derleme (uygulama ilk açılışta kendisi yapar): csc /target:exe /out:TarkovYardimciFare.exe TarkovYardimciFare.cs
// Deneme: TarkovYardimciFare.exe --any  (oyun önde olmasa da her Shift+Click'i yazar)
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

public static class TarkovYardimciFare {
  delegate IntPtr Proc(int n, IntPtr w, IntPtr l);
  [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetWindowsHookEx(int id, Proc fn, IntPtr mod, uint tid);
  [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr h, int n, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int k);
  [DllImport("user32.dll")] static extern int GetMessage(out MSG m, IntPtr h, uint a, uint b);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandle(string n);
  [StructLayout(LayoutKind.Sequential)] public struct MSG { public IntPtr hwnd; public uint message; public IntPtr w; public IntPtr l; public uint time; public int x; public int y; }
  [StructLayout(LayoutKind.Sequential)] struct MS { public int x; public int y; public uint data; public uint flags; public uint time; public IntPtr extra; }

  static Proc keep;
  static IntPtr hook;
  static bool any;
  static readonly object outLock = new object();

  static bool Down(int k) { return (GetAsyncKeyState(k) & 0x8000) != 0; }

  static void Say(string s) { lock (outLock) { Console.Out.WriteLine(s); Console.Out.Flush(); } }

  // Öndeki pencere Tarkov'un mu? (RatScanner'daki IsTarkovForeground ile aynı mantık)
  static bool TarkovForeground() {
    IntPtr fg = GetForegroundWindow();
    if (fg == IntPtr.Zero) return false;
    uint pid;
    if (GetWindowThreadProcessId(fg, out pid) == 0 || pid == 0) return false;
    Process[] list = Process.GetProcessesByName("EscapeFromTarkov");
    try {
      foreach (Process p in list) if (p.Id == pid) return true;
      return false;
    } finally {
      foreach (Process p in list) p.Dispose();
    }
  }

  static IntPtr Cb(int n, IntPtr w, IntPtr l) {
    // 0x0201 = WM_LBUTTONDOWN; Shift basılı, Ctrl/Alt değil
    if (n >= 0 && (long)w == 0x0201 && Down(0x10) && !Down(0x11) && !Down(0x12)) {
      MS s = (MS)Marshal.PtrToStructure(l, typeof(MS));
      if ((s.flags & 1) == 0) { // LLMHF_INJECTED değil
        int x = s.x, y = s.y;
        // kancayı bekletmemek için kontrol ayrı iş parçacığında
        ThreadPool.QueueUserWorkItem(delegate {
          if (any || TarkovForeground()) Say("SC " + x + " " + y);
        });
      }
    }
    return CallNextHookEx(hook, n, w, l);
  }

  public static void Run(bool anyWindow) {
    any = anyWindow;
    Thread watch = new Thread(delegate () {
      try { while (Console.In.Read() >= 0) { } } catch { }
      Environment.Exit(0);
    });
    watch.IsBackground = true;
    watch.Start();
    keep = Cb;
    hook = SetWindowsHookEx(14, keep, GetModuleHandle(null), 0);
    if (hook == IntPtr.Zero) hook = SetWindowsHookEx(14, keep, GetModuleHandle("user32.dll"), 0);
    if (hook == IntPtr.Zero) { Say("ERR " + Marshal.GetLastWin32Error()); return; }
    Say("READY");
    MSG m;
    while (GetMessage(out m, IntPtr.Zero, 0, 0) > 0) { }
  }

  public static void Main(string[] args) {
    Run(Array.IndexOf(args, "--any") >= 0);
  }
}
