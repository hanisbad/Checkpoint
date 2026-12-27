# Only remove the per-user application and its Explorer commands. Keep history intact.
$ErrorActionPreference = 'Stop'
$destination = Join-Path $env:LOCALAPPDATA 'Programs\Checkpoint'
$exe = Join-Path $destination 'Checkpoint.exe'
$shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) 'Checkpoint.lnk'
if (!(Test-Path -LiteralPath $exe)) { throw 'Checkpoint is not installed here.' }
if (Get-Process -Name Checkpoint -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe }) {
    throw 'Quit Checkpoint from its tray menu first.'
}
$proc = Start-Process -FilePath $exe -ArgumentList '--unregister' -WindowStyle Hidden -Wait -PassThru
if ($proc.ExitCode -ne 0) {throw 'Explorer settings belong to another installation or could not be removed.'}
if (Test-Path -LiteralPath (Join-Path $destination 'CheckpointIdentity.msix')) {
    Get-AppxPackage -Name 'Checkpoint.Versions.Explorer' | Where-Object {
        $_.Publisher -eq 'CN=Checkpoint Local'
    } | ForEach-Object { Remove-AppxPackage -Package $_.PackageFullName }
}
Remove-ItemProperty -Path 'HKCU:\Software\Checkpoint\Versions' -Name 'Modern' -ErrorAction SilentlyContinue
if (Test-Path -LiteralPath $shortcut) {
    $existing = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut)
    if ($existing.TargetPath -eq $exe) { Remove-Item -LiteralPath $shortcut }
}
foreach ($name in 'CheckpointShell.dll','CheckpointIdentity.msix','Checkpoint.exe','WebView2Loader.dll','uninstall.ps1') {
    $file = Join-Path $destination $name
    if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
}
$legacy = Join-Path $destination 'Identity'
if (Test-Path -LiteralPath (Join-Path $legacy 'AppxManifest.xml')) {
    $manifest = [xml](Get-Content -LiteralPath (Join-Path $legacy 'AppxManifest.xml') -Raw)
    if ($manifest.Package.Identity.Name -eq 'Checkpoint.Versions.Explorer' -and $manifest.Package.Identity.Publisher -eq 'CN=Checkpoint Local') {
        foreach ($name in 'StoreLogo.png','Square44x44Logo.png','Square150x150Logo.png','AppxManifest.xml') {
            $file = Join-Path $legacy $name
            if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
        }
        if (!(Get-ChildItem -Force -LiteralPath $legacy)) { Remove-Item -LiteralPath $legacy }
    }
}
if (!(Get-ChildItem -Force -LiteralPath $destination)) { Remove-Item -LiteralPath $destination }
Write-Output 'Removed Checkpoint. Local versions are still saved under %LOCALAPPDATA%\app.checkpoint.versions.'
