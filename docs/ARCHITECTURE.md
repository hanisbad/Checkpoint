# How Checkpoint saves a folder

The desktop process owns the history database. Explorer reads a short list of names and opens the desktop app to perform actions. A saved version describes a complete folder even when most of its data is shared.

## From right-click to saved version

1. [The Explorer extension](../shell/versions.cpp) implements `IExplorerCommand` in C++. It accepts one folder or the current folder background. It opens SQLite read-only, requests up to seven recent labels on the active branch and omits shortcuts if the database is busy or unavailable.
2. [The Tauri entry point](../src-tauri/src/main.rs) receives a path and action. A second launch forwards the request to the running instance. The [React interface](../src/main.tsx) displays the save or restore dialog. Selecting an Explorer shortcut opens a review step.
3. [History](../src-tauri/src/history.rs) associates the canonical folder path with a branch and a list of versions. A save writes content and version metadata in one SQLite transaction. A failed transaction rolls back.
4. [The watcher](../src-tauri/src/watch.rs) collects filesystem events for opted-in folders. It normally waits 20 seconds after the last edit and attempts a save after five minutes of continuous changes. It schedules a scan on startup to pick up changes made while the app was closed. It cannot reconstruct intermediate edits made while it was off.

## Why a second save can be small

[The store](../src-tauri/src/store.rs) uses FastCDC to split files at content-dependent boundaries. Chunks range from 64 KiB to 1 MiB with a 256 KiB target. BLAKE3 identifies each object. Zstandard compression is used only when it reduces the stored size.

A file entry holds its size and ordered chunk identifiers. A directory references file entries and child directories. A version references the root directory. Branching starts by pointing a new version at an existing root. Removing a version releases references. Data still needed by another version stays in the database.

A small insertion can leave most following chunks reusable. A video editor that rewrites its entire output can produce entirely new chunks. The storage counter measures the database for **all folders** and includes metadata.

Run the storage regression test after building the frontend. It prints database sizes for a deterministic 16 MiB file, an unchanged save and branch, a duplicate file and an insertion. It then restores and checks the content.

```powershell
cargo +stable-x86_64-pc-windows-gnu test --locked --manifest-path src-tauri/Cargo.toml inserted_bytes_reuse -- --nocapture
```

## Recovery boundaries

[Restore](../src-tauri/src/restore.rs) calculates the proposed changes and a fingerprint of the working folder. Before a full restore or branch switch it saves the current state if needed, rejects a stale preview, verifies data and stages the replacement files next to the working folder. It moves old files aside before installing replacements and attempts to undo completed steps on a handled error.

The database transaction and Windows filesystem operations have different boundaries. Power loss during a multi-file restore can leave work to recover. If rollback fails, preserve the staging directory named in the error. See [recovery guidance](../SECURITY.md#if-recovery-stops-midway).

## Preview limits

Preview limits apply to viewing or comparing a saved file. A file without a preview can still be copied or restored.

| Content | Preview |
| --- | --- |
| UTF-8 text without NUL characters | Up to 128 KiB |
| PNG, JPEG, GIF and WebP | Up to 8 MiB |
| DOCX | Up to 24 MiB, with up to 4 MiB of document XML and 256 KiB of extracted text |
| Other formats | File name, size and change status |

[Word previews](../src-tauri/src/document.rs) extract document text. Styling, embedded media and layout changes can be invisible in the comparison. A restore uses the saved bytes of the complete document.
