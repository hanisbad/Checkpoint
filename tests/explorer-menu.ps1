# Run on an interactive Windows 11 desktop. Only operate on a newly opened
# Explorer window and its empty test folder. Do not invoke a restore.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class CheckpointMenuTest {
    [StructLayout(LayoutKind.Sequential)] public struct Point { public int x,y; }
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr window, uint flags);
    [DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, int flags, UIntPtr extra);
    [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
}
'@
$parent = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../src-tauri/target')).Path
$test = Join-Path $parent ("menu-test-" + [Guid]::NewGuid().ToString('N'))
$name = 'Checkpoint menu test'
$item = Join-Path $test $name
$shell = New-Object -ComObject Shell.Application
$existing = @($shell.Windows() | ForEach-Object { $_.HWND })
$tree = [System.Windows.Automation.TreeScope]::Descendants
function Find-CheckpointControl($root, $label) {
    $condition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, $label)
    $type = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::ListItem)
    return $root.FindFirst($tree, [System.Windows.Automation.AndCondition]::new($condition, $type))
}
function Get-CheckpointMenuItems($root) {
    $typeMatch = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::MenuItem)
    $request = [System.Windows.Automation.CacheRequest]::new()
    $request.Add([System.Windows.Automation.AutomationElement]::NameProperty)
    $request.Add([System.Windows.Automation.AutomationElement]::IsOffscreenProperty)
    $request.Push()
    try {
        foreach ($control in $root.FindAll($tree, $typeMatch)) {
            if (!$control.Cached.IsOffscreen) { $control }
        }
    } finally { $request.Pop() }
}
try {
    New-Item -ItemType Directory -Path $item | Out-Null
    $oldContext = [CheckpointMenuTest]::SetThreadDpiAwarenessContext([IntPtr](-4))
    $shell.Explore($test)
    for ($i=0; $i -lt 40 -and !$window; $i++) {
        Start-Sleep -Milliseconds 200
        $window = $shell.Windows() | Where-Object { $_.HWND -notin $existing -and $_.Document.Folder.Self.Path -eq $test } | Select-Object -First 1
    }
    if (!$window) {throw 'No new window for the test folder.'}
    $hwnd = [IntPtr]$window.HWND
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
    for ($i=0; $i -lt 16; $i++) {
        Start-Sleep -Milliseconds 120
        if (!$root.Current.IsOffscreen -and [CheckpointMenuTest]::GetForegroundWindow() -eq $hwnd) { break }
    }
    if ($root.Current.IsOffscreen -or [CheckpointMenuTest]::GetForegroundWindow() -ne $hwnd) { throw 'No foreground test window.' }
    for ($i=0; $i -lt 20 -and !$folder; $i++) {
        Start-Sleep -Milliseconds 180
        $folder = Find-CheckpointControl $root $name
    }
    $window.Document.SelectItem($window.Document.Folder.ParseName($name),29)
    Start-Sleep -Milliseconds 75
    if (!$folder -or $window.Document.SelectedItems().Item(0).Path -ne $item -or [CheckpointMenuTest]::GetForegroundWindow() -ne $hwnd) {throw 'The disposable folder was not selected.'}
    if ($folder.Current.IsKeyboardFocusable) { $folder.SetFocus() }
    $point = $folder.GetClickablePoint()
    $pt = [CheckpointMenuTest+Point]::new()
    $pt.x = [int]$point.X
    $pt.y = [int]$point.Y
    $client = [CheckpointMenuTest]::WindowFromPoint($pt)
    if ([CheckpointMenuTest]::GetAncestor($client,2) -ne $hwnd -or [CheckpointMenuTest]::GetForegroundWindow() -ne $hwnd) {
        throw 'Test window is not in front. Skipping input.'
    }
    [CheckpointMenuTest]::keybd_event(0x5d,0,1,[UIntPtr]::Zero)
    [CheckpointMenuTest]::keybd_event(0x5d,0,3,[UIntPtr]::Zero)
    for ($attempt=0; $attempt -lt 20; $attempt++) {
        Start-Sleep -Milliseconds 60
        $focus=[System.Windows.Automation.AutomationElement]::FocusedElement
        if ($focus.Current.ControlType -eq [System.Windows.Automation.ControlType]::MenuItem) {break}
    }
    if($focus.Current.ProcessId -ne $root.Current.ProcessId -or $focus.Current.ControlType -ne [System.Windows.Automation.ControlType]::MenuItem){throw 'Folder menu did not receive focus.'}
    $panel = $focus
    $walk = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    for($i=0;$i -lt 6 -and $panel;$i++) {
        if ($panel.Current.ControlType -eq [System.Windows.Automation.ControlType]::Menu -or $panel.Current.ClassName -eq 'Popup') {break}
        $panel = $walk.GetParent($panel)
    }
    if (!$panel -or $panel.Current.ProcessId -ne $root.Current.ProcessId) { throw 'No focused Explorer menu.' }
    # Explorer can populate third-party commands after the first menu frame,
    # even when no "Loading..." placeholder was displayed.
    for ($i=0; $i -lt 20; $i++) {
        $top = @(Get-CheckpointMenuItems $panel)
        if (($top | Where-Object { $_.Cached.Name -eq 'Versions' }) -and
            ($top | Where-Object { $_.Cached.Name -eq 'Show more options' })) { break }
        Start-Sleep -Milliseconds 100
    }
    $versions = $top | Where-Object { $_.Cached.Name -eq 'Versions' } | Select-Object -First 1
    $modern = $top | Where-Object { $_.Cached.Name -eq 'Show more options' }
    Write-Output "Visible menu items: $($top.Count). Show more options: $([bool]$modern). Versions: $([bool]$versions)."
    if (!$versions -or !$modern) { throw 'The first Explorer menu could not be verified.' }
    # A collapsed flyout distinguishes a submenu from a one-click command.
    # Exercise its commands separately through IExplorerCommand in desktop.spec.ts.
    $pattern = $versions.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern)
    $state = $pattern.Current.ExpandCollapseState
    if ($state -eq [System.Windows.Automation.ExpandCollapseState]::LeafNode) {
        throw 'Versions is not a submenu.'
    }
    Write-Output "Confirmed the Windows 11 first menu exposes Versions as a submenu ($state)."
} finally {
    if ($window -and $window.Document.Folder.Self.Path -eq $test -and $window.HWND -notin $existing) {
        $window.Quit()
        Start-Sleep -Milliseconds 300
    }
    if ($oldContext) { [void][CheckpointMenuTest]::SetThreadDpiAwarenessContext($oldContext) }
    foreach ($path in $item,$test) {
        if ((Test-Path -LiteralPath $path) -and !(Get-ChildItem -LiteralPath $path -Force)) { Remove-Item -LiteralPath $path }
    }
}

