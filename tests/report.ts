import { expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

// All mutations are confined to the disposable fixture created by desktop.spec.
export async function exerciseReport(
  page: Page,
  source: string,
  root: string,
  explorer: (index?: number) => string,
) {
  const variants =
    process.env.CHECKPOINT_WORD_VARIANTS || join(dirname(root), "variants");
  const name = "Karya Tulis – Revisi.docx";
  const report = join(root, name);
  const original = readFileSync(source);
  const helper = (action: string, input: string, output: string) =>
    console.log(
      execFileSync(
        "python",
        ["-X", "utf8", resolve("tests/document.py"), action, input, output],
        {
          env: {
            ...process.env,
            PYTHONPATH: resolve("src-tauri/target/word-test-libs"),
          },
          windowsHide: true,
          encoding: "utf8",
        },
      ).trim(),
    );
  if (!process.env.CHECKPOINT_WORD_VARIANTS) {
    mkdirSync(variants);
    helper("prepare", source, variants);
  }
  const review = join(variants, "review.docx");
  const format = join(variants, "format.docx");
  writeFileSync(report, original);
  const dialog = page.getByRole("dialog");
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  const confirm = (name: string) =>
    dialog.getByRole("button", { name, exact: true }).click();
  const save = async (title: string) => {
    await page.keyboard.press("Control+s");
    await dialog.getByRole("textbox").fill(title);
    await confirm("Save version");
    await expect(
      page.getByRole("heading", { name: title, exact: true }),
    ).toBeVisible();
  };
  const replace = (data: Buffer) => {
    const tmp = join(root, "Office-save.tmp");
    writeFileSync(tmp, data);
    renameSync(tmp, report);
  };
  const compare = () => click("Compare " + name);
  const confirmRecovered = async (expected: string) => {
    await confirm("Restore to folder");
    await confirm("Restore file");
    await expect(dialog).toHaveCount(0);
    helper("verify", expected, report);
  };
  explorer(0);
  await expect(page.getByText(root, { exact: true })).toBeVisible();
  await page.getByRole("switch", { name: "Automatic saves" }).click();
  await click("Save first version");
  await expect(page.getByText(name, { exact: true })).toBeVisible();
  const storage = () =>
    statSync(
      join(
        process.env.LOCALAPPDATA!,
        "app.checkpoint.versions",
        "history.sqlite3",
      ),
    ).size;
  const initial = storage();
  console.log("Initial database size", initial, "bytes");
  replace(readFileSync(review));
  await save("Text and table");
  await compare();
  const panes = dialog.getByRole("region");
  await expect(panes).toHaveCount(2);
  for (const marker of [
    "REVIEW-MIDDLE",
    "REVIEW-END",
    "REVIEW-CELL",
    "CHECKPOINT-APPENDIX",
  ]) {
    await expect(
      panes.last().getByText(marker, { exact: false }).first(),
    ).toBeAttached();
    expect((await panes.first().textContent())?.includes(marker)).toBe(false);
  }
  const added = panes.last().locator(".insert");
  expect(await added.count()).toBeGreaterThan(1);
  const firstInView = await added.first().evaluate((el) => {
    const box = el.getBoundingClientRect(),
      pane = el.closest(".preview")!.getBoundingClientRect();
    return box.bottom > pane.top && box.top < pane.bottom;
  });
  console.log("First marked change visible on open:", firstInView);
  expect(firstInView).toBe(true);
  const nav = dialog.getByRole("group", { name: "Text changes" });
  const next = nav.getByRole("button", { name: "Next change" });
  const previous = nav.getByRole("button", { name: "Previous change" });
  await expect(previous).toBeDisabled();
  const groups = await panes.last().locator("[data-change]").count();
  expect(groups).toBeGreaterThanOrEqual(3);
  for (let n = 0; n < groups; n++) {
    if (n) await next.click();
    await expect(
      nav.getByText("Change " + (n + 1) + " of " + groups),
    ).toBeVisible();
    for (const pane of [panes.first(), panes.last()]) {
      const visible = await pane
        .locator('[data-change="' + n + '"]')
        .evaluate((el) => {
          const box = el.getBoundingClientRect(),
            parent = el.closest(".preview")!.getBoundingClientRect();
          return box.bottom >= parent.top && box.top <= parent.bottom;
        });
      expect(visible).toBe(true);
    }
  }
  await expect(next).toBeDisabled();
  await previous.click();
  await expect(
    nav.getByText("Change " + (groups - 1) + " of " + groups),
  ).toBeVisible();
  console.log("Verified navigation across", groups, "groups on both sides.");
  await confirm("Close");
  const afterEditing = storage();
  console.log(
    "Storage increase after editing",
    afterEditing - initial,
    "bytes",
  );
  replace(readFileSync(format));
  await save("Italics only");
  await compare();
  await expect(dialog.locator(".paper")).toHaveCount(2);
  expect(
    (await panes.first().textContent()) === (await panes.last().textContent()),
  ).toBe(true);
  await expect(dialog.getByText(/text matches/i)).toBeVisible();
  await expect(nav).toHaveCount(0);
  console.log("Text-identical differences explained.");
  await confirm("Close");
  console.log(
    "Storage increase after formatting",
    storage() - afterEditing,
    "bytes",
  );
  // A damaged ZIP should give a safe fallback and never poison earlier drafts.
  replace(original.subarray(0, 2048));
  await save("Interrupted write");
  await compare();
  await expect(panes.last().getByText("Preview unavailable")).toBeVisible();
  await confirm("Close");
  unlinkSync(report);
  await save("File deleted");
  await click("Recover a file");
  await dialog.getByLabel("Search all versions").fill("karya");
  await dialog.getByRole("checkbox").check();
  await expect(dialog.getByText("4 drafts")).toBeVisible();
  await dialog.getByText(name, { exact: true }).click();
  await expect(dialog.getByText("Preview unavailable")).toBeVisible();
  await dialog.getByLabel("Saved copy").selectOption("1");
  await expect(
    dialog.getByText("CHECKPOINT-APPENDIX", { exact: false }).first(),
  ).toBeAttached();
  await confirmRecovered(format);
  await click("Recover a file");
  await dialog.getByText(name, { exact: true }).click();
  const selector = dialog.getByLabel("Saved copy");
  const id = await selector
    .locator("option")
    .filter({ hasText: "First version" })
    .last()
    .getAttribute("value");
  await selector.selectOption(id!);
  await expect(dialog.locator(".paper")).toBeVisible();
  await confirmRecovered(source);
  expect(readFileSync(source).equals(original)).toBe(true);
  expect(readFileSync(report).equals(original)).toBe(true);
  await click("Settings");
  await confirm("Verify");
  await expect(dialog.getByText(/No damage found/)).toBeVisible();
  await confirm("Done");
  console.log(
    "Verified earlier drafts survived a truncated save, deletion and two recoveries. Source unchanged.",
  );
}
