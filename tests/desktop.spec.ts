import { test, expect, chromium } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";
import { spawn, execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  readFileSync,
  existsSync,
  unlinkSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { exerciseReport } from "./report";

async function getPort() {
  const server = createServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  if (!addr || typeof addr === "string")
    throw new Error("Could not get an app test port");
  await new Promise<void>((r) => server.close(() => r()));
  return addr.port;
}

// Launch only the installed app and drive its own WebView2. The isolated fixture
// is removed from history through Settings at the end of the test.
test("Explorer, saves, comparison, branch switch, recovery and automatic saves", async ({}, info) => {
  test.setTimeout(240000);
  const exe = join(
    process.env.LOCALAPPDATA!,
    "Programs",
    "Checkpoint",
    "Checkpoint.exe",
  );
  expect(existsSync(exe)).toBeTruthy();
  const running = execFileSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-Command",
      "(Get-Process Checkpoint -ErrorAction SilentlyContinue).Count",
    ],
    { encoding: "utf8", windowsHide: true },
  );
  expect(running.trim(), "Quit Checkpoint before testing").toBe("0");
  const dir = info.outputPath("fixtures");
  mkdirSync(dir, { recursive: true });
  const root = mkdtempSync(join(dir, "Studio & café 雪 "));
  const note = join(root, "Project brief.txt");
  const removed = join(root, "References", "Storyboard.md");
  mkdirSync(join(root, "References"));
  writeFileSync(note, "Morning light\nUse the wide lens\n");
  writeFileSync(removed, "First scene");
  writeFileSync(join(root, "Budget.csv"), "Name,Days\nEditing,3\n");
  const papers = resolve("src-tauri/target/papers");
  const env = {
    ...process.env,
    PYTHONPATH: resolve("src-tauri/target/word-test-libs"),
  };
  function paper(path: string) {
    return execFileSync(
      "python",
      ["-X", "utf8", resolve("tests/paper.py"), path],
      { env, windowsHide: true, encoding: "utf8" },
    );
  }
  paper(papers);
  const original = readFileSync(join(papers, "First submission.docx"));
  const edited = readFileSync(join(papers, "Reviewed draft.docx"));
  const doc = join(root, "References", "Kartul – tanaman.docx");
  writeFileSync(doc, original);
  const explorer = (index?: number) =>
    execFileSync(
      resolve("src-tauri/target/release/probe.exe"),
      [root, "normal", ...(index === undefined ? [] : [String(index)])],
      { windowsHide: true, encoding: "utf8" },
    );
  const port = await getPort();
  const proc = spawn(exe, [], {
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=" + port,
      WEBVIEW2_USER_DATA_FOLDER: info.outputPath("webview"),
    },
    windowsHide: true,
    stdio: "ignore",
  });
  proc.unref();
  let cleanup: undefined | (() => Promise<void>);
  try {
    const endpoint = "http://127.0.0.1:" + port;
    await expect
      .poll(
        async () => {
          try {
            return (await fetch(endpoint + "/json/version")).ok;
          } catch {
            return false;
          }
        },
        { timeout: 30000, message: "WebView2 started" },
      )
      .toBeTruthy();
    const browser = await chromium.connectOverCDP(endpoint);
    const context = browser.contexts()[0];
    const page = context.pages()[0] || (await context.waitForEvent("page"));
    page.setDefaultTimeout(12000);
    page.on("pageerror", (e) => console.error("WebView error:", e.message));
    page.on("console", (m) => {
      if (m.type() === "error") console.error("WebView console:", m.text());
    });
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const modal = page.getByRole("dialog");
    const confirm = (name: string) =>
      modal.getByRole("button", { name, exact: true }).click();
    const shot = async (name: string) => {
      await page.evaluate(() => document.fonts.ready.then(() => {}));
      await page.screenshot({
        path: info.outputPath(name + ".png"),
        animations: "disabled",
      });
    };
    const axeIssues: string[] = [];
    async function audit(name: string) {
      const audit = await new AxeBuilder({ page })
        .setLegacyMode(true)
        .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
        .analyze();
      const issues = audit.violations.map(
        (v) =>
          v.id +
          " " +
          v.nodes
            .map((n) => n.target.join(" ") + " " + n.failureSummary)
            .join(" | "),
      );
      if (issues.length) axeIssues.push(name + " " + issues.join("\n"));
      console.log(
        name +
          " — " +
          audit.passes.length +
          " accessibility checks passed, " +
          issues.length +
          " violations",
      );
      await shot(name);
    }
    const noOverflow = async () =>
      expect(
        await page.evaluate(() =>
          [
            ...document.querySelectorAll(
              "body,header,.app,.tabs,.files,dialog,.results,.detail-head,.day-picker span,.find-action,.side-title, .point.chosen small",
            ),
          ]
            .filter((el) => el.scrollWidth > el.clientWidth + 2)
            .map((el) => el.className || el.tagName),
        ),
      ).toEqual([]);
    cleanup = async () => {
      await page
        .locator("dialog.busy")
        .waitFor({ state: "detached", timeout: 15000 })
        .catch(() => {});
      if (!process.env.CHECKPOINT_TEST_DOCX) await shot("last");
      // Never touch the user's actual folders or history.
      if (
        (await page
          .locator(".footer-path")
          .getAttribute("title", { timeout: 500 })
          .catch(() => "")) === root
      ) {
        await page.keyboard.press("Escape");
        await button("Settings").click({ timeout: 2000 });
        await confirm("Remove folder history");
        await expect(modal.getByText(root, { exact: true })).toBeVisible();
        await confirm("Remove history");
        await expect(page.locator(".welcome")).toBeVisible();
      }
      await browser.close();
    };
    await expect(button("Settings")).toBeVisible({ timeout: 20000 });
    // A failed earlier test may have left its disposable history behind.
    const oldPath = await page
      .locator(".footer-path")
      .evaluateAll((nodes) => nodes[0]?.getAttribute("title"));
    if (
      oldPath &&
      dirname(oldPath) === dir &&
      oldPath.startsWith(join(dir, "Studio & café 雪 "))
    ) {
      await button("Settings").click();
      await confirm("Remove folder history");
      await expect(modal.getByText(oldPath, { exact: true })).toBeVisible();
      await confirm("Remove history");
      await expect(page.locator(".welcome")).toBeVisible();
    }
    if (process.env.CHECKPOINT_TEST_DOCX) {
      // Use a separate temporary --output directory for private test inputs.
      await exerciseReport(
        page,
        process.env.CHECKPOINT_TEST_DOCX,
        root,
        explorer,
      );
      return;
    }
    if (await button("Choose a folder").isVisible()) await shot("welcome");
    expect(explorer(0)).toContain("Open with Checkpoint");
    await expect(page.getByText(root, { exact: true })).toBeVisible({
      timeout: 18000,
    });
    await audit("enable");
    await button("Save first version").click();
    await expect(
      page.getByRole("heading", { name: "First version" }),
    ).toBeVisible();
    await expect(
      page.getByText("Storyboard.md", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Files in this version" }),
    ).toBeVisible();
    await expect(
      page.getByRole("group", { name: "Files to show" }),
    ).toHaveCount(0);
    await audit("first-save");
    const autosave = page.getByRole("switch", { name: "Automatic saves" });
    const windowState = () =>
      JSON.parse(
        execFileSync(
          "powershell.exe",
          [
            "-NoProfile",
            "-File",
            resolve("tests/window.ps1"),
            String(proc.pid),
          ],
          { windowsHide: true, encoding: "utf8" },
        ),
      );
    const normal = {
      visible: true,
      minimized: false,
      maximized: false,
      frameWidth: 0,
      frameHeight: 0,
      edges: [10, 11, 12, 15], // HTLEFT, HTRIGHT, HTTOP, HTBOTTOM
    };
    expect(windowState()).toEqual(normal);
    await button("Maximize window").click();
    await expect(button("Restore window")).toBeVisible();
    expect(windowState().maximized).toBe(true);
    await button("Restore window").click();
    await expect(button("Maximize window")).toBeVisible();
    expect(windowState()).toEqual(normal);
    // The second press of a double-click is handled by Tauri's native drag region.
    await page
      .locator("header .grow")
      .dispatchEvent("mousedown", { button: 0, detail: 2 });
    await expect(button("Restore window")).toBeVisible();
    await button("Restore window").press("Enter");
    await expect(button("Maximize window")).toBeVisible();
    await button("Minimize window").click();
    expect(windowState().minimized).toBe(true);
    explorer(1);
    await expect.poll(windowState).toEqual(normal);
    await expect(autosave).toBeChecked();
    await button("Close window").click();
    expect(windowState().visible).toBe(false);
    explorer(1);
    await expect.poll(windowState).toEqual(normal);
    await expect(autosave).toBeChecked();
    console.log(
      "Verified the borderless frame, all four resize edges, window controls and tray reopen.",
    );
    // Check the persisted setting and the toolbar after reopening this folder.
    await autosave.click();
    await expect(autosave).not.toBeChecked();
    await page.getByLabel("Find in this version").fill("Budget");
    explorer(1);
    await expect(page.getByLabel("Find in this version")).toHaveValue("");
    await expect(autosave).not.toBeChecked();
    await autosave.click();
    await expect(autosave).toBeChecked();
    writeFileSync(doc, edited);
    writeFileSync(note, "Evening light\nUse the wide lens\n");
    writeFileSync(join(root, "Launch notes.md"), "Ready to review");
    unlinkSync(removed);
    await page.keyboard.press("Control+s");
    await expect(modal.getByRole("textbox")).toBeFocused();
    await modal.getByRole("textbox").fill("Evening edit");
    await confirm("Save version");
    await expect(page.getByText("Deleted", { exact: true })).toBeVisible();
    await expect(page.getByText("Changed", { exact: true })).toBeVisible();
    await expect(page.getByText("New files", { exact: true })).toBeVisible();
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    await noOverflow();
    await audit("history");
    await page.emulateMedia({ colorScheme: "dark" });
    await audit("dark");
    await page.setViewportSize({ width: 740, height: 510 });
    await noOverflow();
    await audit("narrow");
    await page.setViewportSize({ width: 540, height: 510 });
    await noOverflow();
    await shot("zoom");
    await page.setViewportSize({ width: 740, height: 510 });
    await page.emulateMedia({ forcedColors: "active" });
    await shot("contrast");
    await page.emulateMedia({ forcedColors: "none", colorScheme: "light" });
    await page.setViewportSize({ width: 1100, height: 740 });
    const filter = page.getByLabel("Find in this version");
    await filter.fill("Budget");
    await button("Show in All files").click();
    await expect(page.getByText("Budget.csv", { exact: true })).toBeVisible();
    await expect(page.locator(".file-row")).toHaveCount(1);
    await filter.clear();
    await page.getByRole("button", { name: /What changed/ }).click();
    await button("Preview Launch notes.md").click();
    await expect(modal.getByRole("region")).toHaveCount(1);
    await expect(modal.getByText("Ready to review")).toBeVisible();
    await confirm("Close");
    await button("Compare References/Kartul – tanaman.docx").click();
    await expect(
      modal.getByText("First submission", { exact: false }),
    ).toBeVisible();
    await expect(
      modal.getByText("Reviewed draft", { exact: false }),
    ).toBeVisible();
    await expect(modal.getByText("12 cm", { exact: false })).toBeVisible();
    await audit("word");
    await page.keyboard.press("Escape");
    const early = execFileSync(
      resolve("src-tauri/target/release/probe.exe"),
      [root, "early"],
      { windowsHide: true, encoding: "utf8" },
    );
    const menu = explorer(3);
    expect(early).toEqual(menu);
    expect(menu).toContain("3 First version");
    expect(menu).toContain("2 Evening edit");
    await expect(
      modal.getByText("First version", { exact: true }),
    ).toBeVisible();
    await expect(modal.getByText("Remove 1 file")).toBeVisible();
    await expect(modal.getByText("Replace 2 files")).toBeVisible();
    await expect(modal.getByText("Bring back 1 file")).toBeVisible();
    await audit("restore-plan");
    await confirm("Cancel");
    expect(readFileSync(doc).equals(edited)).toBe(true);
    explorer(1);
    await expect(
      page.getByRole("heading", { name: "Evening edit" }),
    ).toBeVisible();
    await page.getByText("Project brief.txt", { exact: true }).click();
    await expect(
      modal.getByText("Morning light", { exact: false }),
    ).toBeVisible();
    await expect(
      modal.getByText("Evening light", { exact: false }),
    ).toBeVisible();
    await shot("compare");
    await confirm("Close");
    await button("Recover file References/Storyboard.md").click();
    await confirm("Restore file");
    await expect(
      page.getByRole("heading", { name: "Restored file" }),
    ).toBeVisible();
    expect(readFileSync(removed, "utf8")).toBe("First scene");
    expect(readFileSync(note, "utf8")).toContain("Evening");
    unlinkSync(doc);
    explorer(0);
    await expect(modal.getByRole("textbox")).toBeFocused();
    await modal.getByRole("textbox").fill("After deletion");
    await confirm("Save version");
    await expect(
      page.getByRole("heading", { name: "After deletion" }),
    ).toBeVisible();
    await page.keyboard.press("Control+f");
    const search = modal.getByLabel("Search all versions");
    await expect(search).toBeFocused();
    await search.fill("kartul");
    await modal.getByRole("checkbox").check();
    await expect(modal.getByText("Missing", { exact: true })).toBeVisible();
    await audit("recover");
    await modal.getByText("Kartul – tanaman.docx", { exact: true }).click();
    await expect(modal.locator("pre")).toContainText("Reviewed draft");
    await modal.getByLabel("Saved copy").selectOption("1");
    await expect(modal.locator("pre")).toContainText("First submission");
    await expect(modal.locator("pre")).toContainText("12 cm");
    const preview = modal.getByRole("region", { name: "Saved file preview" });
    await modal.getByLabel("Saved copy").focus();
    await page.keyboard.press("Tab");
    await expect(preview).toBeFocused();
    await page.keyboard.press("End");
    await expect
      .poll(() => preview.evaluate((node) => node.scrollTop))
      .toBeGreaterThan(0);
    await audit("drafts");
    await confirm("Restore to folder");
    await confirm("Cancel");
    await expect(modal.getByLabel("Saved copy")).toHaveValue("1");
    await expect(modal.locator("pre")).toContainText("First submission");
    await confirm("Restore to folder");
    await confirm("Restore file");
    await expect(modal).toHaveCount(0);
    expect(readFileSync(doc).equals(original)).toBe(true);
    console.log(paper(doc));
    expect(readFileSync(note, "utf8")).toContain("Evening");
    const menuRows = explorer().trim().split("\n");
    const deleteIndex = Number(
      menuRows.find((line) => line.includes("Delete version"))!.split(" ")[0],
    );
    explorer(deleteIndex);
    await modal.getByText("After deletion", { exact: true }).click();
    await confirm("Delete version");
    await expect(modal).toHaveCount(0);
    expect(explorer()).not.toContain("After deletion");
    expect(readFileSync(doc).equals(original)).toBe(true);
    await page.locator(".point").first().focus();
    await page.keyboard.press("End");
    await expect(
      page.getByRole("heading", { name: "First version" }),
    ).toBeVisible();
    await page.getByLabel("More version actions").click();
    await button("Create branch").click();
    await modal.getByRole("textbox").fill("Alternate");
    await confirm("Create branch");
    await button("Recover a file").click();
    await expect(modal.getByLabel("Branch to search")).toHaveValue("Alternate");
    await expect(modal.getByText("4 files found")).toBeVisible();
    await modal.getByLabel("Branch to search").selectOption("Main");
    await expect(modal.getByText("5 files found")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+f");
    await expect(modal.getByLabel("Branch to search")).toHaveValue("Alternate");
    await page.keyboard.press("Escape");
    await button("Switch to branch").click();
    await confirm("Switch branch");
    await expect(modal).toHaveCount(0);
    await expect(page.locator(".branch-notice")).toHaveCount(0);
    await expect(page.locator(".branch strong")).toHaveText("Alternate");
    expect(readFileSync(note, "utf8")).toContain("Morning");
    expect(existsSync(join(root, "Launch notes.md"))).toBe(false);
    writeFileSync(note, "Alternate draft\n");
    const automatic = page.locator(".point.auto").first();
    await expect(automatic).toContainText("Automatic save", {
      timeout: 46000,
    });
    await automatic.click();
    await button("Compare Project brief.txt").click();
    await expect(modal.locator(".preview").last()).toContainText(
      "Alternate draft",
    );
    await confirm("Close");
    console.log("Opened the automatic save and read the edited text.");
    await page.getByLabel("Browse branch").selectOption("Main");
    await button("Switch to branch").click();
    await confirm("Switch branch");
    await expect(modal).toHaveCount(0);
    await expect(page.locator(".branch-notice")).toHaveCount(0);
    await expect(page.locator(".branch strong")).toHaveText("Main");
    await expect(button("Switch to branch")).toHaveCount(0);
    expect(readFileSync(note, "utf8")).toContain("Evening");
    await page
      .getByLabel("Filter history by day")
      .selectOption({ label: "Today" });
    await expect(
      page.getByRole("heading", { name: /Day summary/ }),
    ).toBeVisible();
    await page.getByLabel("Find in this version").fill("Storyboard");
    await expect(page.locator(".file-row")).toHaveCount(1);
    await page
      .getByLabel("Filter history by day")
      .selectOption({ label: "All days" });
    await page.locator(".point").last().click();
    await button("Restore this version").click();
    await expect(modal.getByText("Remove 1 file")).toBeVisible();
    const extra = join(root, "Unsaved notes.txt");
    writeFileSync(extra, "A new paragraph");
    await confirm("Restore this version");
    await expect(modal.getByRole("alert")).toContainText("Files changed");
    expect(readFileSync(extra, "utf8")).toBe("A new paragraph");
    await confirm("Check files again");
    await expect(modal.getByText("Remove 2 files")).toBeVisible();
    await confirm("Restore this version");
    await expect(modal).toHaveCount(0);
    expect(readFileSync(note, "utf8")).toContain("Morning");
    expect(existsSync(extra)).toBe(false);
    await page
      .locator(".point")
      .filter({ hasText: "Before restore" })
      .first()
      .click();
    await button("Restore this version").click();
    await confirm("Restore this version");
    await expect(modal).toHaveCount(0);
    expect(readFileSync(note, "utf8")).toContain("Evening");
    expect(readFileSync(extra, "utf8")).toBe("A new paragraph");
    expect(readFileSync(doc).equals(original)).toBe(true);
    await page.getByLabel("Browse branch").selectOption("Alternate");
    await button("Delete branch").click();
    await confirm("Delete branch");
    await expect(page.getByLabel("Browse branch")).toHaveCount(0);
    expect(readFileSync(extra, "utf8")).toBe("A new paragraph");
    await button("Settings").click();
    await confirm("Verify");
    await expect(modal.getByText(/No damage found/)).toBeVisible();
    await audit("settings");
    await page.setViewportSize({ width: 740, height: 510 });
    await noOverflow();
    await shot("settings-small");
    await page.setViewportSize({ width: 1100, height: 740 });
    await confirm("Remove folder history");
    await expect(modal.getByText(root, { exact: true })).toBeVisible();
    await confirm("Remove history");
    await expect(page.locator(".welcome")).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    expect(readFileSync(note, "utf8")).toContain("Evening");
    await delay(250);
    await audit("welcome");
    expect(axeIssues).toEqual([]);
  } finally {
    if (cleanup) await cleanup().catch(() => {});
    if (proc.pid && proc.exitCode === null) proc.kill();
  }
});
