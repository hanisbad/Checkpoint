# Checkpoint for Windows

Save a folder before you make changes. Later, recover one file, compare two drafts or return the whole folder to a saved version.

## Install a packaged build

These instructions apply to the **Windows x64 binary ZIP** with `Checkpoint.exe` and `install.ps1` together. For a source checkout, follow the build instructions in the repository README.

1. Extract the ZIP into its own folder. Check the publisher before running the installer. The local build uses a certificate named **Checkpoint Local** and is intended for machines that already trust its signer. If Windows cannot verify the signature, stop. You can build from source without installing a certificate.
2. If Checkpoint is running, choose **Quit Checkpoint** in the system tray. Closing the window can leave it running.
3. In PowerShell, open the extracted folder and run `.\install.ps1`. Launch **Checkpoint** from Start. The app requires the Microsoft Edge WebView2 runtime.
4. Right-click a local folder and open **Versions**. On Windows 11, check **Show more options** if it is missing from the first menu. You can also drag a folder into the desktop app.

The installer uses your Windows account. It neither installs a certificate nor changes the system trust store. The first Windows 11 context menu requires successful registration of the signed identity package.

## Try recovery without risking your work

1. Create a new folder called `Practice`. Put a text file containing `first draft` inside it.
2. Choose **Versions → Save version…** on the folder. Name it **Original** and choose **Save first version**.
3. Change the text to `second draft` and save it in your editor. Press **Ctrl+S** in Checkpoint to save a version called **Revision**.
4. Select **Revision → What changed**. Set **Compared with** to **Original** and choose **Compare** on the text file.
5. Press **Ctrl+F**, find the file, choose the earlier draft and select **Save a copy**. Pick a different folder and open the copy. The copy should say `first draft` and the working file should still say `second draft`.

## Choose the right action

| Goal | What to do |
| --- | --- |
| Find a deleted file | Choose **Recover a file**, check **Missing files only**, search by name and select a saved copy. |
| Keep both drafts | Use **Save a copy**. Checkpoint adds **(recovered)** to the file name and avoids overwriting an existing copy. |
| Put a file back | Close the file in your editor and confirm **Restore to folder**. This can replace the working file. |
| Inspect yesterday's edits | Select a day in the timeline for the net changes between the last save before that day and its final save. Select individual versions to see intermediate edits. |
| Try another direction | Select a version, choose **More → Create branch** and name it. Browse that branch and choose **Switch to branch** to change the files in your folder. |
| Restore an entire project | Save and close your files first. Choose **Restore this version** and review every addition, replacement and removal before confirming. |
| Recover a folder that has moved | Choose **More → Save a copy** on a saved version. Pick a destination outside every tracked folder. |
| Check stored content | Select the folder and choose **Settings → Verify**. This checks for damage. It cannot repair a missing chunk. |

If the folder changes after a restore preview, open a fresh preview. If recovery stops and shows a staging directory, keep it and the working folder intact. Export a separate copy before trying again.

## What stays on your PC

- Save changes in your editor first. Checkpoint can only capture files written to disk. A file must appear in a saved version before it can be recovered.
- Auto-save normally waits for 20 seconds without edits. With auto-save enabled, closing the window leaves Checkpoint running in the tray. Reopen it after quitting or restarting Windows.
- Each branch keeps the latest 20 automatic saves plus a daily save for the last week. Keep important milestones as named versions. **More → Delete version** removes an older version. The newest version on each branch is protected from individual deletion.
- **Settings → Remove folder history** removes all branches and saved versions for that folder. It leaves the working folder on disk.
- History lives in `%LOCALAPPDATA%\app.checkpoint.versions\history.sqlite3`. It is local and unencrypted. Store a separate backup on another drive. Allow free space for new content, safety copies and temporary restore files.
- Choose ordinary local folders. Links and reparse points can block a save. Windows permissions, alternate data streams and unsaved editor changes are outside the snapshot. Close games, databases and other apps that write related files together before taking a milestone.

## Uninstall

Quit Checkpoint from its tray icon, then run this in PowerShell.

```powershell
& "$env:LOCALAPPDATA\Programs\Checkpoint\uninstall.ps1"
```

Uninstalling leaves saved history and certificate settings intact. If Explorer is still using the shell extension, close its windows and retry after signing out and back in.
