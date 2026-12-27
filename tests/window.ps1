# Read the actual Tauri window even while it is hidden in the tray.
param([Parameter(Mandatory)] [int] $AppProcessId)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class DesktopWindow {
    public struct Rect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out int id);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
    [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hwnd, out Rect rect);
    [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr ctx);
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr hwnd, uint msg, IntPtr w, IntPtr l);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out uint value, int size);
    public static uint Attribute(IntPtr hwnd, int attribute) {
        uint value;
        Marshal.ThrowExceptionForHR(DwmGetWindowAttribute(hwnd, attribute, out value, 4));
        return value;
    }
    public static IntPtr Find(int processId) {
        var h = IntPtr.Zero;
        while ((h = FindWindowEx(IntPtr.Zero, h, "Tauri Window", "Checkpoint")) != IntPtr.Zero) {
            int id;
            GetWindowThreadProcessId(h, out id);
            if (id == processId) return h;
        }
        throw new Exception("Checkpoint window missing");
    }
    public static int Hit(IntPtr h, int x, int y) {
        // WM_NCHITTEST uses signed screen coordinates, including on secondary displays.
        return (int)SendMessage(h, 0x84, IntPtr.Zero, (IntPtr)((y << 16) | (x & 0xffff)));
    }
}
'@
[void][DesktopWindow]::SetThreadDpiAwarenessContext([IntPtr](-4))
$hwnd = [DesktopWindow]::Find($AppProcessId)
$state = @{
    visible = [DesktopWindow]::IsWindowVisible($hwnd)
    minimized = [DesktopWindow]::IsIconic($hwnd)
    maximized = [DesktopWindow]::IsZoomed($hwnd)
}
if ($state.visible -and !$state.minimized -and !$state.maximized) {
    if ([Environment]::OSVersion.Version.Build -ge 22000) {
        if ([DesktopWindow]::Attribute($hwnd, 33) -ne 2) { throw 'Expected rounded Windows 11 corners' }
    }
    $outer = [DesktopWindow+Rect]::new()
    $inner = [DesktopWindow+Rect]::new()
    if (![DesktopWindow]::GetWindowRect($hwnd, [ref]$outer) -or
        ![DesktopWindow]::GetClientRect($hwnd, [ref]$inner)) { throw 'Could not read window size' }
    $state.frameWidth = $outer.Right - $outer.Left - $inner.Right
    $state.frameHeight = $outer.Bottom - $outer.Top - $inner.Bottom
    $x = ($outer.Left + $outer.Right) / 2
    $y = ($outer.Top + $outer.Bottom) / 2
    $state.edges = @(
        [DesktopWindow]::Hit($hwnd, $outer.Left + 1, $y)
        [DesktopWindow]::Hit($hwnd, $outer.Right - 2, $y)
        [DesktopWindow]::Hit($hwnd, $x, $outer.Top + 1)
        [DesktopWindow]::Hit($hwnd, $x, $outer.Bottom - 2)
    )
}
$state | ConvertTo-Json -Compress
