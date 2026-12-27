# A project through four changes

Imagine you're making a short video about a classroom experiment. The folder includes a Word report, a project brief, a budget and a storyboard. You want yesterday's numbers and today's edits in the same project.

These screenshots come from the Windows app using generated test files. The Word exercise is fictional.

## 1. Save the starting point

Right-click the folder and choose **Versions → Save version…**. Call it **First version**. Make your edits, save them in their usual apps and press **Ctrl+S** in Checkpoint to create **Evening edit**.

![The Versions flyout on a Windows 11 folder](images/explorer.png)

Select **Evening edit → What changed**. In this example the brief and report changed, the storyboard disappeared and the launch notes were added. Switch to **All files** if you also want to see the unchanged budget.

![The change list with two changed files, a deleted storyboard and new launch notes](images/history.png)

## 2. Check the measurement in the original report

Choose **Compare** beside the Word file. The first draft says **12 cm**. The reviewed draft says **15 cm**. Use the arrows to step through changes. Choose **Save a copy** under the original if you want to open both reports in Word.

![Side-by-side Word text showing the original measurement of 12 cm and the revised measurement of 15 cm](images/word.png)

The preview compares extracted text. A formatting change alone can look identical here. A recovered DOCX contains the full saved file, including its formatting and embedded images.

## 3. Find a file after deleting it

Suppose the Word report goes missing later. Press **Ctrl+F**, check **Missing files only**, and search for part of its name. The result still has two drafts. Select the one you need, then choose **Save a copy** for a separate file or **Restore to folder** to put it back.

![The recovery search finds the missing report with two available drafts](images/recover.png)

## 4. Decide whether to roll everything back

Here is the proposed restore from **Evening edit** to **First version**. It would remove the launch notes, replace the brief and Word report, and bring back the storyboard. If the storyboard is all you need, cancel this dialog and use **Recover file** on the deleted row instead.

![Restore preview listing one removal, two replacements and one file to bring back](images/restore-plan.png)

## Try an alternate cut

Select a saved version and choose **More → Create branch**. Name it **Short cut**. Browsing the new branch leaves your working files alone. Close the editor, choose **Switch to branch**, review the plan and confirm. Save your shorter edit there. To continue the original project, browse **Main** and switch back.

Keep linked media, samples and project files under the tracked folder if you need to restore them together. Checkpoint cannot include external assets just because an editor references them.

[Back to Checkpoint](../README.md) · [Windows guide](WINDOWS.md) · [How recovery works](ARCHITECTURE.md#recovery-boundaries)
