import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

const fixture = (relative: string): string => fileURLToPath(new URL(`../fixtures/${relative}`, import.meta.url));

async function gotoWorkbench(page: Page): Promise<void> {
  await page.goto("./");
  await expect(page.locator(".dz-title")).toBeVisible();
}

async function readDownload(download: import("@playwright/test").Download): Promise<Buffer> {
  const path = await download.path();
  expect(path).not.toBeNull();
  return readFileSync(path!);
}

test("sample ICS: inspect, components, diagnostics, convert and restore", async ({ page }) => {
  await gotoWorkbench(page);
  await page.getByRole("button", { name: "Sample ICS" }).click();

  await expect(page.locator("#workspace")).toBeVisible();
  await expect(page.locator("#file-name")).toHaveText("sample-weekly.ics");
  const overview = page.locator("#panel-overview");
  await expect(overview).toContainText("iCalendar (ICS)");
  await expect(overview).toContainText("America/New_York");
  await expect(overview).toContainText("VEVENT × 2");

  await page.getByRole("tab", { name: "Components" }).click();
  const components = page.locator("#panel-events");
  await expect(components).toContainText("Sample weekly sync");
  await expect(components).toContainText("Sample all-day event");
  await expect(components).toContainText("instance(s) previewed");

  await page.getByRole("tab", { name: "Diagnostics" }).click();
  await expect(page.locator("#panel-diagnostics")).toContainText("No diagnostics were reported.");

  await page.getByRole("tab", { name: "Convert" }).click();
  await page.getByRole("button", { name: "Convert", exact: true }).click();
  const convert = page.locator("#panel-convert");
  await expect(convert).toContainText("NORMALIZED");
  await expect(convert).toContainText("structurally equivalent");

  const [jcalDownload] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download jCal" }).click()]);
  expect(jcalDownload.suggestedFilename()).toBe("sample-weekly.jcal.json");
  const jcal = JSON.parse((await readDownload(jcalDownload)).toString("utf8"));
  expect(Array.isArray(jcal)).toBe(true);
  expect(Array.isArray(jcal[0])).toBe(true);
  expect(jcal[0][0]).toBe("vcalendar");
  expect(jcal[0]).toHaveLength(3);
  expect(Array.isArray(jcal[0][2])).toBe(true);
  expect(jcal[0][2].filter((component: unknown) => Array.isArray(component) && component[0] === "vevent")).toHaveLength(2);

  const [reportDownload] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Report", exact: true }).click()]);
  expect(reportDownload.suggestedFilename()).toBe("sample-weekly.inspection-report.json");
  const report = JSON.parse((await readDownload(reportDownload)).toString("utf8"));
  expect(report.engine.name).toBe("zakruor");
  expect(report.events).toHaveLength(2);
  expect(report.input.sha256).toMatch(/^[0-9a-f]{64}$/);

  const [originalDownload] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Original" }).click()]);
  expect(originalDownload.suggestedFilename()).toBe("sample-weekly.ics");
  const original = (await readDownload(originalDownload)).toString("utf8");
  expect(original).toContain("BEGIN:VCALENDAR");
  expect(original).toContain("SUMMARY:Sample weekly sync");
  expect(original).toContain("RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6");
});

test("Purqiek bundle: import, evidence overview and guarded ICS export", async ({ page }) => {
  await gotoWorkbench(page);
  await page.getByRole("button", { name: "Sample bundle" }).click();

  await expect(page.locator("#file-name")).toHaveText("sample-bundle.json");
  await expect(page.locator("#file-detail")).toContainText("Purqiek Discovery Bundle");
  const overview = page.locator("#panel-overview");
  await expect(overview).toContainText("Bundle status");
  await expect(overview).toContainText("purqiek-discovery/1");
  await expect(overview).toContainText("sensitive URL withheld");
  await expect(overview).toContainText("Event candidates");

  await page.getByRole("tab", { name: "Convert" }).click();
  await expect(page.locator("#download-bundle-ics")).toHaveCount(0);
  await page.locator("#authorize-loss").click();
  const [icsDownload] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download generated ICS" }).click()]);
  expect(icsDownload.suggestedFilename()).toBe("sample-bundle.imported.ics");
  const ics = (await readDownload(icsDownload)).toString("utf8");
  expect(ics).toContain("BEGIN:VCALENDAR");
  expect(ics).toContain("X-PURQIEK-BUNDLE:purqiek-discovery/1");
  expect(ics).not.toContain("webcal://");
  expect(ics).not.toContain("token=");
  expect(ics).not.toContain("https://");
});

test("file picker and drag/drop both load a local calendar", async ({ page }) => {
  await gotoWorkbench(page);
  await page.locator("#file-input").setInputFiles(fixture("ics/basic.ics"));
  await expect(page.locator("#file-name")).toHaveText("basic.ics");
  await page.getByRole("tab", { name: "Components" }).click();
  await expect(page.locator("#panel-events")).toContainText("Planning meeting");
  await expect(page.locator("#panel-events")).toContainText("America/New_York");

  const content = readFileSync(fixture("ics/basic.ics")).toString("utf8");
  await page.evaluate((icsText) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([icsText], "dropped-basic.ics", { type: "text/calendar" }));
    const zone = document.querySelector("#dropzone");
    zone?.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
  }, content);
  await expect(page.locator("#file-name")).toHaveText("dropped-basic.ics");
  await page.getByRole("tab", { name: "Components" }).click();
  await expect(page.locator("#panel-events")).toContainText("Planning meeting");
});

test("damaged input surfaces diagnostics and blocks lossy conversion", async ({ page }) => {
  await gotoWorkbench(page);
  await page.locator("#file-input").setInputFiles(fixture("ics/damaged.ics"));
  await expect(page.locator("#file-name")).toHaveText("damaged.ics");

  await page.getByRole("tab", { name: "Diagnostics" }).click();
  await expect(page.locator("#panel-diagnostics")).toContainText("PARSE_INVALID_LINE");

  await page.getByRole("tab", { name: "Convert" }).click();
  await page.getByRole("button", { name: "Convert", exact: true }).click();
  const convert = page.locator("#panel-convert");
  await expect(convert).toContainText("BLOCKED");
  await expect(convert).toContainText("Conversion was blocked");
  await expect(page.getByRole("button", { name: "Download jCal" })).toHaveCount(0);
});

test("jCal input is inspected via a verified ICS rendering and restores original bytes", async ({ page }) => {
  await gotoWorkbench(page);
  const jcalPath = fixture("jcal/basic.json");
  await page.locator("#file-input").setInputFiles(jcalPath);
  await expect(page.locator("#file-name")).toHaveText("basic.json");
  await expect(page.locator("#panel-overview")).toContainText("jCal input is inspected through a verified ICS rendering");
  await page.getByRole("tab", { name: "Components" }).click();
  await expect(page.locator("#panel-events")).toContainText("Planning meeting");

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Original" }).click()]);
  expect(download.suggestedFilename()).toBe("basic.json");
  const downloaded = await readDownload(download);
  expect(downloaded.equals(readFileSync(jcalPath))).toBe(true);
});

test("info dialog states version, scope and privacy", async ({ page }) => {
  await gotoWorkbench(page);
  await page.getByRole("button", { name: "About zakruor" }).click();
  const dialog = page.locator("#info-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("v1.0.0 · Stable");
  await expect(dialog).toContainText("files are processed in this tab only");
  await expect(dialog).toContainText("no backend");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toBeHidden();
});

test("workbench makes no cross-origin network requests", async ({ page }) => {
  const baseURL = test.info().project.use.baseURL ?? "";
  const origin = new URL(baseURL).origin;
  const blocked: string[] = [];
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    if (url.startsWith(origin) || url.startsWith("blob:") || url.startsWith("data:")) {
      await route.continue();
      return;
    }
    blocked.push(url);
    await route.abort();
  });

  await gotoWorkbench(page);
  await page.getByRole("button", { name: "Sample ICS" }).click();
  await page.getByRole("tab", { name: "Convert" }).click();
  await page.getByRole("button", { name: "Convert", exact: true }).click();
  await expect(page.locator("#panel-convert")).toContainText("structurally equivalent");
  await page.getByRole("button", { name: "Sample bundle" }).click();
  await expect(page.locator("#panel-overview")).toContainText("Bundle status");

  expect(blocked).toEqual([]);
});

test("keyboard sample and local event search", async ({ page }) => {
  await gotoWorkbench(page);
  await page.locator("#sample-ics").press("Enter");
  await page.locator('[data-tab="events"]').click();
  const search = page.getByRole("searchbox");
  await search.fill("no-such-event");
  await expect(page.locator("#match-count")).toHaveText("0 of 0 events");
  await search.clear();
  await expect(page.locator(".event-card")).toHaveCount(2);
});
