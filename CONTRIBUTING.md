# Contributing to Checkpoint

The most useful bug reports show how a saved version differs from the file you got back. You can also help by testing keyboard navigation, high contrast, long paths, non-English filenames and the wording of restore prompts.

For possible data loss or unintended file access, follow the [private reporting guide](SECURITY.md). For a normal issue, include your Windows build, Checkpoint version, whether you used Explorer or the app, and steps using made-up files. Remove names and paths from screenshots.

## Set up a local build

Follow the [README build steps](README.md#try-checkpoint) from the folder containing `package.json`. Use Windows x64 with rustup, the Windows GNU Rust toolchain and x64 MinGW-w64. Verify `gcc -dumpmachine` prints `x86_64-w64-mingw32`. Use the same MinGW toolchain for `gcc`, `g++` and `dlltool`.

After changing the UI, run `npm run build` before Cargo so Tauri embeds the current frontend. `npm run dev` alone only serves the frontend. Folder actions require the native Tauri process.

| Area | Start here |
| --- | --- |
| Timeline, navigation and recovery dialogs | [src/main.tsx](src/main.tsx), [src/history.tsx](src/history.tsx), [src/recovery.tsx](src/recovery.tsx) |
| IPC commands and app lifecycle | [src-tauri/src/main.rs](src-tauri/src/main.rs), [src/data.ts](src/data.ts) |
| Snapshots, retention, verification and restoration | [Storage and recovery design](docs/ARCHITECTURE.md) |
| Explorer commands and registration | [shell/versions.cpp](shell/versions.cpp), [src-tauri/src/explorer.rs](src-tauri/src/explorer.rs) |
| Tests | [Rust scenarios](src-tauri/src/tests.rs), [desktop workflow](tests/desktop.spec.ts) |

## Check your changes

The following checks use disposable test folders. Run them without installing Checkpoint or registering Explorer commands.

```powershell
rustup component add --toolchain stable-x86_64-pc-windows-gnu rustfmt clippy
npm ci
npm run build
npx tsc --noEmit --strict --target ES2022 --module ESNext --moduleResolution Bundler --skipLibCheck --types node tests/desktop.spec.ts tests/report.ts
cargo +stable-x86_64-pc-windows-gnu fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo +stable-x86_64-pc-windows-gnu test --locked --manifest-path src-tauri/Cargo.toml
cargo +stable-x86_64-pc-windows-gnu clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
.\scripts\build-shell.ps1
```

For storage or restore changes, add a regression test that reopens the database, checks the recovered bytes and covers an interrupted or rejected operation. Preserve compatibility with existing histories. For UI changes, include a before-and-after screenshot using sample data and test the keyboard path.

## Install the classic Explorer menu

This step changes the current user's Start menu and Explorer registration. It can replace a previous Checkpoint installation. Prefer a separate Windows test account when working on restore behavior or testing an unfamiliar change. Quit Checkpoint from the tray before installing.

```powershell
npm run build
cargo +stable-x86_64-pc-windows-gnu build --release --locked --manifest-path src-tauri/Cargo.toml
.\scripts\build-shell.ps1
.\scripts\install.ps1
```

Right-click a test folder. On Windows 11 choose **Show more options → Versions**. Use the [practice recovery exercise](docs/WINDOWS.md#try-recovery-without-risking-your-work). The source installer uses local build artifacts and requires no signing key. [Uninstall instructions](docs/WINDOWS.md#uninstall) explain which data remains.

## Test the installed desktop app

Requires the installed build, the Explorer extension enabled, Python with pip, and an interactive Windows desktop. Quit Checkpoint first. The suite launches the installed EXE, drives WebView2, and calls the registered Explorer commands using `probe.exe`. It exercises a temporary project in the current account's history. Prefer a clean test account, since existing folders may appear in screenshots and existing automatic saves continue while the app runs.

```powershell
python -m pip install --target src-tauri/target/word-test-libs python-docx==1.2.0
npm test -- --workers=1
```

Check `test-results` locally. Do not publish the directory or WebView profile. The optional `.\tests\explorer-menu.ps1` check targets the **signed first menu** on an English Windows 11 desktop and uses an empty folder. Keep the temporary Explorer window in front during the check.

### Optional long-document test

Use an editable, synthetic DOCX with at least 50 paragraphs, meaningful text in the middle and near the end, and a table. Set `CHECKPOINT_TEST_DOCX` to its absolute path. The test works on copies, checks formatting-only changes, saves a damaged draft, deletes the working copy and compares two restored drafts with the originals.

```powershell
$scratch = Join-Path $env:TEMP ("Checkpoint-report-" + [guid]::NewGuid().ToString("N"))
$env:CHECKPOINT_TEST_DOCX = (Resolve-Path .\sample-report.docx).Path
try {
    npm test -- --workers=1 "--output=$scratch"
} finally {
    Remove-Item Env:CHECKPOINT_TEST_DOCX
}
```

By default, Python creates the revisions. To test native Word saves, first create an empty directory outside the test output, set `$env:CHECKPOINT_WORD_VARIANTS` to its path and run `.\tests\word-edit.ps1 -Source $env:CHECKPOINT_TEST_DOCX -Directory $env:CHECKPOINT_WORD_VARIANTS` before `npm test`. This variant requires desktop Word. Clear both variables afterward. The temporary directories contain complete documents.

## Send a change

1. Fork the repository and make a focused change on a branch. Explain the user-visible problem and how you reproduced it.
2. Run the relevant checks above and list what you could not test. Include before-and-after measurements for changes to storage or speed.
3. Review the diff for private paths, files, local configuration and generated artifacts. Commit the appropriate lockfile when changing dependencies.
4. Open a pull request. By contributing, you agree that your contribution may be distributed under the [MIT license](LICENSE).

## Maintainer notes

[The Windows workflow](.github/workflows/windows.yml) checks the source build and tests without installing Explorer integration. Keep signing credentials out of pull requests, build logs and artifacts.

To regenerate platform icons, run `npx tauri icon mark.svg` and review the Windows assets. Bump the identity version in [AppxManifest.xml](shell/AppxManifest.xml) when changing the signed identity package. The app version is separate and appears in `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` and `src-tauri/tauri.conf.json`.

For a **local signed build**, compile the release EXE and shell DLL as above. Use `.\scripts\package.ps1 -CertificateThumbprint $thumbprint -SdkBin $sdkBin` with an existing trusted **Checkpoint Local** code-signing certificate and the Windows SDK x64 directory containing MakeAppx and SignTool. This packages an identity for machines that already trust that signer. A public binary release needs its own distribution and signing plan, matching publisher checks in the manifest and scripts, and a review of dependency notices. The source archive requires no certificate.
