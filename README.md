<p align="center">
  <img src="mark.svg" width="80" height="80" alt="">
</p>
<h1 align="center">Checkpoint</h1>
<p align="center"><strong>Version history for any local project folder in Windows File Explorer.</strong></p>
<p align="center">
  <a href="#try-checkpoint">Get started</a> ·
  <a href="docs/SHOWCASE.md">See it in action</a> ·
  <a href="docs/ARCHITECTURE.md">How it works</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

You rewrote your conclusion, deleted the reference you needed and saved over the original. Right-click the folder, open **Versions**, and pick a draft you saved with Checkpoint. Recover just that file and leave the rest of today's work alone.

Everything stays on your PC. You don't need a cloud account, a Git repository or a new editor.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/dark.png">
  <img src="docs/images/history.png" alt="Checkpoint comparing Evening edit with First version. The timeline shows both saves, and the file list shows two changes, a deleted storyboard and new launch notes.">
</picture>

## Start in File Explorer

Right-click a folder or the empty space inside it. **Save version…** captures the files on disk. **Open with Checkpoint** opens the full timeline. Once you've saved a version, the menu can show up to seven recent saves from the active branch. Choosing one opens a restore preview.

![The Windows 11 Versions submenu for a new folder, with Save version and Open with Checkpoint](docs/images/explorer.png)

The first Windows 11 menu requires the signed Explorer package. With a local source install, use **Show more options → Versions**. The desktop app works on its own.

## What would you save?

| Project | A moment worth keeping | What to do later |
| --- | --- | --- |
| School report | Before teacher feedback | Compare two Word drafts and save the earlier one as a separate copy. |
| Photoshop project | Before flattening layers | Recover the layered PSD while keeping today's exports. |
| Minecraft world | Before trying a mod | Close the game, save the world folder and switch to an experimental branch. |
| Video edit | Before the client's revisions | Open the day summary to find changed files and recover a deleted storyboard. |
| Music project | Before changing the mix | Save the session and its samples together, then compare the folder contents. |

[Walk through a Word edit, a deletion and a folder restore with screenshots →](docs/SHOWCASE.md)

## Try Checkpoint

**Windows x64 · Beta · MIT**  
This is the source edition. If you have a packaged Windows build, follow the [installation and recovery guide](docs/WINDOWS.md).

For a local build, use PowerShell with Node.js 24 or 26 and npm, [Rust via rustup](https://rustup.rs/), [64-bit MinGW-w64](https://www.mingw-w64.org/downloads/) and [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/). Use a 64-bit GCC toolchain with `gcc`, `g++` and `dlltool` on `PATH`. Run these commands in the directory containing `package.json`.

```powershell
rustup toolchain install stable-x86_64-pc-windows-gnu
npm ci
npm run build
cargo +stable-x86_64-pc-windows-gnu build --locked --manifest-path src-tauri/Cargo.toml
.\src-tauri\target\debug\checkpoint.exe
```

For a first run, use a disposable folder. If another Checkpoint instance is running, quit it from the tray first. Builds under the same Windows account share the same local history.

1. Put a text file in the folder. Drop the folder into Checkpoint and select **Save first version**.
2. Edit the file and save it in your editor. In Checkpoint press **Ctrl+S** and give the new version a name.
3. Select **What changed → Compare**. To keep both drafts, press **Ctrl+F**, pick the earlier draft and choose **Save a copy**.

To add the right-click menu, follow the [optional Explorer setup](CONTRIBUTING.md#install-the-classic-explorer-menu). Neither the desktop build nor the classic menu needs a signing certificate.

## How much space does it use?

Each version remembers an entire folder. Files are split into chunks, and versions share identical chunks. Checkpoint compresses a chunk when that makes it smaller. Renaming a large file or starting a branch can therefore cost very little.

In the [included storage test](src-tauri/src/tests.rs), saving an unchanged 16 MiB sample, creating a branch and adding a duplicate left the database at **16,896,000 bytes**. Inserting 14 bytes grew it by **396 KiB**. This is one reproducible example. Re-encoding a video or rewriting a compressed archive can require nearly another full copy. [Run the measurement yourself](docs/ARCHITECTURE.md#why-a-second-save-can-be-small).

## Before you rely on it

- **Save in your editor first.** Checkpoint can recover only content captured in a saved version. Auto-save usually runs after 20 seconds of quiet while Checkpoint is running.
- **Keep important milestones.** Named versions stay until removed. Each branch keeps the latest 20 automatic saves plus one per day for the past week.
- **Review before replacing files.** A full restore can remove newer files. Checkpoint shows the plan, preserves the current state and verifies saved content before replacing files. Use **Save a copy** if you're unsure.
- **Keep an independent backup.** History lives in `%LOCALAPPDATA%\app.checkpoint.versions\history.sqlite3` without app-level encryption. Losing the drive can also cost you your history.
- **Use ordinary local folders.** Close games and other multi-file writers before saving a milestone. Links, reparse points and locked files may block a save. See [storage and recovery limits](docs/WINDOWS.md#what-stays-on-your-pc).

## Built with

Rust and Tauri run the desktop app. React and TypeScript render the timeline. A C++ Explorer extension provides the folder menu. SQLite stores versions and file chunks, with FastCDC, BLAKE3 and Zstandard handling chunking, identification and compression.

## Contributors

Created and maintained by **[hanisbad](https://github.com/hanisbad)** with development, testing and documentation assistance from **[OpenAI Codex](https://openai.com/codex/)**.

[Contributor credits](CONTRIBUTORS.md) · [Contributing and tests](CONTRIBUTING.md) · [Report a security or data-loss issue](SECURITY.md) · [MIT license](LICENSE)
