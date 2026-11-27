$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
public static class ExamKeyboardGuard {
  delegate IntPtr Hook(int code, IntPtr message, IntPtr data);
  static Hook callback = OnKey;
  static IntPtr handle;
  [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr hwnd; public uint message; public UIntPtr wParam; public IntPtr lParam; public uint time; public int x; public int y; }
  [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int id, Hook proc, IntPtr module, uint thread);
  [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr hook);
  [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr message, IntPtr data);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
  [DllImport("user32.dll")] static extern int GetMessage(out MSG msg, IntPtr hwnd, uint min, uint max);
  [DllImport("kernel32.dll", CharSet=CharSet.Auto)] static extern IntPtr GetModuleHandle(string name);
  static IntPtr OnKey(int code, IntPtr message, IntPtr data) {
    if (code >= 0 && (message.ToInt32() == 0x100 || message.ToInt32() == 0x104)) {
      int key = Marshal.ReadInt32(data);
      bool alt = (Marshal.ReadInt32(data, 8) & 0x20) != 0;
      bool ctrl = (GetAsyncKeyState(0x11) & 0x8000) != 0;
      bool shift = (GetAsyncKeyState(0x10) & 0x8000) != 0;
      string reason = null;
      if (key == 0x5B || key == 0x5C) reason = "windows_key";
      else if (alt && (key == 9 || key == 27 || key == 0x73)) reason = "forbidden_shortcut";
      else if (ctrl && key == 27) reason = "forbidden_shortcut";
      else if (ctrl && shift && key == 0x4F) reason = "forbidden_shortcut";
      if (reason != null) { Console.WriteLine(reason); Console.Out.Flush(); }
    }
    return CallNextHookEx(handle, code, message, data);
  }
  public static void Run() {
    var lifetime = new System.Threading.Thread(() => { while (Console.Read() != -1) {} Environment.Exit(0); });
    lifetime.IsBackground = true; lifetime.Start();
    handle = SetWindowsHookEx(13, callback, GetModuleHandle(null), 0);
    if (handle == IntPtr.Zero) throw new Exception("Keyboard hook failed");
    Console.WriteLine("ready"); Console.Out.Flush();
    try { MSG msg; while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0) {} }
    finally { UnhookWindowsHookEx(handle); }
  }
}
'@
[ExamKeyboardGuard]::Run()
