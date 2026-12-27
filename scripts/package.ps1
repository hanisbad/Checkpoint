# Package a release build using an existing code signing certificate. Only the
# public certificate is exported. The caller controls the PC's trust settings.
param(
    [Parameter(Mandatory)][string]$CertificateThumbprint,
    [Parameter(Mandatory)][string]$SdkBin
)
$ErrorActionPreference = 'Stop'
$cert = Get-Item -LiteralPath "Cert:\CurrentUser\My\$CertificateThumbprint"
if (!$cert.HasPrivateKey -or $cert.Subject -ne 'CN=Checkpoint Local') { throw 'Expected the Checkpoint Local signing certificate.' }
$root = Split-Path $PSScriptRoot -Parent
$build = Join-Path $root 'src-tauri\target\release'
$stage = Join-Path $root 'release\Checkpoint-Windows-x64'
$identity = Join-Path $build 'identity'
New-Item -ItemType Directory -Force -Path $stage,$identity | Out-Null
$logos = 'StoreLogo.png','Square44x44Logo.png','Square150x150Logo.png'
foreach ($logo in $logos) {
    Copy-Item -LiteralPath (Join-Path $root "src-tauri\icons\$logo") -Destination $identity -Force
}
Copy-Item -LiteralPath (Join-Path $root 'shell\AppxManifest.xml') -Destination $identity -Force
$msix = Join-Path $stage 'CheckpointIdentity.msix'
# This identity package points at a separate installation directory. MakeAppx
# otherwise expects the executable and COM DLL inside the sparse package.
foreach ($name in 'Checkpoint.exe','CheckpointShell.dll','WebView2Loader.dll') {
    if (!(Test-Path -LiteralPath (Join-Path $build $name) -PathType Leaf)) { throw "Build $name first." }
}
& (Join-Path $SdkBin 'makeappx.exe') pack /o /nv /d $identity /p $msix
if ($LASTEXITCODE -ne 0) { throw 'Failed to pack the Explorer identity.' }
$programs = 'Checkpoint.exe','CheckpointShell.dll','WebView2Loader.dll'
foreach ($name in $programs) {
    Copy-Item -LiteralPath (Join-Path $build $name) -Destination (Join-Path $stage $name) -Force
}
foreach ($name in 'Checkpoint.exe','CheckpointShell.dll','CheckpointIdentity.msix') {
    $file = Join-Path $stage $name
    $sig = Get-AuthenticodeSignature -LiteralPath $file
    if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Thumbprint -ne $cert.Thumbprint) {
        & (Join-Path $SdkBin 'signtool.exe') sign /fd SHA256 /sha1 $cert.Thumbprint $file
        if ($LASTEXITCODE -ne 0) { throw "Failed to sign $name." }
    }
}
$scripts = 'install.ps1','uninstall.ps1'
foreach ($name in $scripts) {
    $file = Join-Path $stage $name
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination $file -Force
    Set-AuthenticodeSignature -LiteralPath $file -Certificate $cert -HashAlgorithm SHA256 | Out-Null
}
foreach ($name in $programs + $scripts + 'CheckpointIdentity.msix') {
    $sig = Get-AuthenticodeSignature -LiteralPath (Join-Path $stage $name)
    if ($sig.Status -ne 'Valid') { throw "Windows could not verify $name ($($sig.Status))." }
}
Export-Certificate -Cert $cert -FilePath (Join-Path $stage 'CheckpointLocal.cer') -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $root 'docs/WINDOWS.md') -Destination (Join-Path $stage 'README.md') -Force
Copy-Item -LiteralPath (Join-Path $root 'LICENSE') -Destination $stage -Force
$archive = Join-Path $root 'release\Checkpoint-Windows-x64.zip'
$files = $programs + $scripts + @('CheckpointLocal.cer','CheckpointIdentity.msix','README.md','LICENSE')
Compress-Archive -LiteralPath ($files | ForEach-Object { Join-Path $stage $_ }) -DestinationPath $archive -Force
Get-FileHash -LiteralPath $archive | Format-List Path,Hash
