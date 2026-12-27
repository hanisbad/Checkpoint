# Install for this Windows user. Never change the machine's certificate stores.
$ErrorActionPreference = 'Stop'
$source = $PSScriptRoot
$packaged = Test-Path -LiteralPath (Join-Path $source 'Checkpoint.exe')
if (!$packaged) {
    $source = Join-Path $PSScriptRoot '../src-tauri/target/release'
}
$files = @('Checkpoint.exe', 'CheckpointShell.dll', 'WebView2Loader.dll')
if ($packaged) {
    $files += 'CheckpointIdentity.msix'
    $signer = (Get-AuthenticodeSignature -LiteralPath $PSCommandPath).SignerCertificate
    foreach ($name in $files + 'uninstall.ps1') {
        $sig = Get-AuthenticodeSignature -LiteralPath (Join-Path $source $name)
        if ($sig.Status -ne 'Valid') {
            throw "Windows could not verify $name ($($sig.Status)). Use a build signed by a publisher this PC trusts."
        }
        if ($name -ne 'WebView2Loader.dll' -and $sig.SignerCertificate.Thumbprint -ne $signer.Thumbprint) {
            throw "The publisher of $name does not match this installer."
        }
    }
} else {
    $files = $files | Where-Object { Test-Path -LiteralPath (Join-Path $source $_) }
    if ($files -notcontains 'Checkpoint.exe') { throw 'Build the desktop app first.' }
}
$destination = Join-Path $env:LOCALAPPDATA 'Programs\Checkpoint'
$exe = Join-Path $destination 'Checkpoint.exe'
$shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) 'Checkpoint.lnk'
if (Get-Process -Name Checkpoint -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe }) {
    throw 'Quit Checkpoint from its tray menu before updating.'
}
if (Test-Path -LiteralPath $shortcut) {
    $existing = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut)
    if ($existing.TargetPath -ne $exe) { throw 'An unrelated Checkpoint shortcut already exists.' }
}
if ((Test-Path -LiteralPath $exe) -and !(Test-Path -LiteralPath (Join-Path $destination 'uninstall.ps1'))) {
    throw 'This folder already contains another Checkpoint application.'
}
New-Item -ItemType Directory -Path $destination -Force | Out-Null
foreach ($name in $files) {
    $file = Join-Path $source $name
    $target = Join-Path $destination $name
    # Explorer can keep a loaded shell extension open during desktop updates.
    if ((Test-Path -LiteralPath $target) -and (Get-FileHash -LiteralPath $file).Hash -eq (Get-FileHash -LiteralPath $target).Hash) { continue }
    Copy-Item -LiteralPath $file -Destination $target -Force
}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'uninstall.ps1') -Destination $destination -Force
$proc = Start-Process -FilePath $exe -ArgumentList '--register' -WindowStyle Hidden -Wait -PassThru
if ($proc.ExitCode -ne 0) { throw "Explorer registration failed (exit $($proc.ExitCode)). Check for a different installation." }
$link = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut)
$link.TargetPath = $exe
$link.WorkingDirectory = $destination
$link.IconLocation = "$exe,0"
$link.Description = 'Save and restore local folder versions'
$link.Save()
$modern = $false
if ([Environment]::OSVersion.Version.Build -ge 22000) {
    try {
        if ($packaged) {
            Add-AppxPackage -Path (Join-Path $destination 'CheckpointIdentity.msix') -ExternalLocation $destination -ErrorAction Stop
        }
    } catch {
        Write-Warning "Could not update the Windows 11 menu. $($_.Exception.Message)"
    }
    $modern = [bool](Get-AppxPackage -Name 'Checkpoint.Versions.Explorer' | Where-Object {
        $_.Publisher -eq 'CN=Checkpoint Local' -and $_.Status -eq 'Ok'
    })
}
New-ItemProperty -Path 'HKCU:\Software\Checkpoint\Versions' -Name 'Modern' -PropertyType DWord -Value ([int]$modern) -Force | Out-Null
Write-Output "Installed $exe"
if ($modern) {
    Write-Output 'Right-click a folder and choose Versions > Save version.'
} else {
    Write-Output 'Right-click a folder and select Versions. On Windows 11 choose Show more options first.'
}
