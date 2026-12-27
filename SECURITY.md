# Reporting security and data-loss problems

If a bug can expose private files, write outside a selected folder or cause data loss, please contact [hanisbad](https://github.com/hanisbad) privately. Use **Security → Report a vulnerability** on the project repository when available. If no private channel is listed, open a public issue asking for a contact method without posting the sensitive details.

Include the Checkpoint version, Windows build, what you expected and the smallest steps that reproduce the problem with disposable files. Mention whether the operation started in Explorer or the app and whether auto-save was enabled.

Keep your history database, signing material, documents, WebView profile, full file paths and unredacted screenshots out of reports. Checkpoint stores file contents locally without application-level encryption. Anyone who can read the database may be able to recover old files.

## If recovery stops midway

1. Pause edits, quit Checkpoint from its tray menu and leave the affected folder in place.
2. Preserve a separate copy of the working folder, any sibling `.checkpoint-restore-*` staging folder and the entire `%LOCALAPPDATA%\app.checkpoint.versions` directory while Checkpoint is closed. Treat these copies as private.
3. Avoid deleting history or retrying a restore over the same files. Prefer exporting a saved version to a separate location and checking the result first.

The project is in beta. Please keep an independent backup of important work.
