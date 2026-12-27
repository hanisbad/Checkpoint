# Run in a 64-bit MinGW environment. Keep the test helper out of the end-user package.
param([string]$Output = (Join-Path $PSScriptRoot '../src-tauri/target/release'))
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Path $Output -Force | Out-Null
$shell = Join-Path $PSScriptRoot '../shell'
& dlltool -d (Join-Path $shell 'winsqlite.def') -l (Join-Path $Output 'libwinsqlite3.a')
if ($LASTEXITCODE -ne 0) { throw 'Failed to create the Windows SQLite import library.' }
$common = @('-std=c++20', '-Os', '-s', '-static', '-municode', '-Wall', '-Wextra')
$libs = @('-lole32','-luuid','-lshell32','-lshlwapi','-ladvapi32')
& g++ @common -shared (Join-Path $shell 'versions.cpp') -o (Join-Path $Output 'CheckpointShell.dll') "-L$Output" -lwinsqlite3 @libs
if ($LASTEXITCODE -ne 0) { throw 'Failed to build the Explorer extension.' }
& g++ @common (Join-Path $shell 'probe.cpp') -o (Join-Path $Output 'probe.exe') @libs
if ($LASTEXITCODE -ne 0) { throw 'Failed to build the Explorer test helper.' }
