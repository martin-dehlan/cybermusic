import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { sessionCookie, sessionHeaders, setAdmin } from "./auth";

// Own rate-limit bucket (keyed by client IP, see the note in link-wallet.spec.ts and #6). At most
// 5 notices per hour come from it: this file sends 2.
test.use({ extraHTTPHeaders: { "x-forwarded-for": "203.0.113.144" } });
test.describe.configure({ timeout: 120_000 });

const json = { "content-type": "application/json" };

test("a notice from outside, the takedown, the statement and the answer", async ({ page, browser, request, baseURL }) => {
  const ownerId = randomUUID();
  const owner = await sessionHeaders(ownerId, json);
  const name = `Night drive ${ownerId.slice(0, 8)}`;
  const created = await request.post("/api/songs", { headers: owner, data: { name, duration: 30, bpm: 120 } });
  const { id: songId } = (await created.json()) as { id: number };

  // Whoever is an admin when the notice comes is told about it.
  const adminId = randomUUID();
  setAdmin(adminId);

  // Signed out: from the song's report dialog to the form.
  await page.goto(`/song/${songId}`);
  await page.getByRole("button", { name: "Report", exact: true }).first().click({ timeout: 30_000 });
  await page.getByRole("link", { name: "Send a legal notice" }).click();
  await expect(page.getByRole("heading", { name: "Report illegal content" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel("Link to the content")).toHaveValue(`${baseURL}/song/${songId}`);
  await expect(page.getByRole("main").getByRole("link", { name: "cyb4rmusicclub@gmail.com" })).toBeVisible();

  const send = page.getByRole("button", { name: "Send notice" });
  await send.click(); // the browser asks for what is missing
  await expect(page.getByRole("heading", { name: "Report illegal content" })).toBeVisible();
  await page.getByLabel("Sexual abuse of a child").check();
  await expect(page.getByLabel("Your name or organisation (optional)")).toBeVisible();
  await page.getByLabel("Copyright or related rights").check();
  const explanation = `<img src=x onerror="document.title='hacked'"> My recording ${ownerId}`;
  await page.getByLabel("Why is it illegal?").fill(explanation);
  await page.getByLabel("Your name or organisation").fill("Dee Example");
  await page.getByLabel("Your email address").fill("dee@example.com");
  await page.getByLabel(/^I believe in good faith/).check();
  await send.click();
  await expect(page.getByRole("heading", { name: "We received your notice" })).toBeFocused();
  const reference = (await page.getByText(/^N-[0-9A-Z]{10}$/).textContent())!;
  expect((await request.get(`/api/songs/${songId}`)).status()).toBe(200); // nothing happens by itself

  // The admin.
  const adminContext = await browser.newContext({ baseURL });
  await adminContext.addCookies([await sessionCookie(adminId, baseURL!)]);
  const admin = await adminContext.newPage();
  await admin.goto("/admin");
  const fromBell = async () => {
    await admin.getByRole("button", { name: "Notifications" }).click({ timeout: 30_000 });
    await admin.getByRole("link", { name: "New legal notices are waiting for an answer." }).click();
    await expect(admin.getByRole("button", { name: "Legal notices" })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  };
  await fromBell();
  await admin.getByRole("button", { name: "Open reports" }).click();
  await expect(admin.getByRole("button", { name: "Open reports" })).toHaveAttribute("aria-pressed", "true");
  await fromBell(); // the same notification works again
  const item = admin.getByRole("listitem").filter({ hasText: reference });
  await expect(item.getByText(explanation)).toBeVisible(); // as text
  await expect(item.locator("img[src=x]")).toHaveCount(0);
  await item.getByRole("button", { name: "Answer and close" }).click();
  const early = admin.getByRole("dialog", { name: `Close notice ${reference}` });
  await early.getByLabel(/^We took the content down/).check();
  await expect(early.getByText("is still up")).toBeVisible();
  await early.getByLabel(/^The content is no longer on/).check();
  await expect(early.getByText("is still up")).toBeVisible();
  await early.getByLabel(/^It is spam/).check(); // no answer to write, nothing to tick
  await expect(early.getByLabel(/^Why/)).toHaveCount(0);
  await expect(early.getByRole("button", { name: "Close notice" })).toBeEnabled();
  await early.getByRole("button", { name: "Cancel" }).click();
  await item.getByRole("button", { name: "Take down" }).click();
  const takedown = admin.getByRole("dialog", { name: "Take down" });
  await expect(takedown.getByLabel("It is illegal")).toBeChecked();
  await expect(takedown.getByLabel("Someone reported it")).toBeChecked();
  await takedown.getByLabel("Which law or rule").fill("Copyright Act, section 16");
  await takedown.getByLabel(/^Why/).fill("The recording is by someone else.");
  await takedown.getByRole("button", { name: "Take down" }).click();
  await expect(item.getByText("This is taken down now.")).toBeVisible();

  await item.getByRole("button", { name: "Answer and close" }).click();
  const closing = admin.getByRole("dialog", { name: `Close notice ${reference}` });
  await expect(closing.getByLabel(/^We took the content down/)).toBeChecked();
  await closing.getByLabel(/^Why/).fill("It is your recording.");
  const mail = await closing.getByRole("link", { name: "Write to dee@example.com" }).getAttribute("href");
  expect(mail).toContain(`mailto:dee@example.com?subject=Your%20notice%20${reference}`);
  expect(decodeURIComponent(mail!)).not.toContain("onerror"); // nothing the sender typed
  await expect(closing.getByRole("button", { name: "Close notice" })).toBeDisabled();
  await closing.getByLabel("I sent the answer").check();
  await closing.getByLabel(/^Why/).fill("It is your own recording.");
  await expect(closing.getByLabel("I sent the answer")).not.toBeChecked(); // another answer now
  await closing.getByLabel("I sent the answer").check();
  await closing.getByRole("button", { name: "Close notice" }).click();
  await expect(item).toHaveCount(0);
  await admin.getByRole("button", { name: "Closed notices" }).click();
  await expect(item.getByText("Answer: It is your own recording.")).toBeVisible();
  await adminContext.close();

  // The uploader: from the bell to the reasons.
  const ownerContext = await browser.newContext({ baseURL });
  await ownerContext.addCookies([await sessionCookie(ownerId, baseURL!)]);
  const uploader = await ownerContext.newPage();
  await uploader.goto("/");
  await uploader.getByRole("button", { name: "Notifications" }).click({ timeout: 30_000 });
  await uploader.getByRole("link", { name: /was taken down/ }).click();
  const statement = uploader.getByRole("listitem").filter({ hasText: `Your song "${name}" was taken down` });
  for (const text of ["Copyright Act, section 16", "The recording is by someone else.", "someone reported it", "in any country", "go to court"])
    await expect(statement.getByText(text)).toBeVisible({ timeout: 30_000 });
  await expect(uploader.getByText("Dee Example")).toHaveCount(0); // never who reported it
  await uploader.setViewportSize({ width: 360, height: 780 });
  expect(await uploader.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await ownerContext.close();
});

test("notice page: a refused notice keeps the text and names the mail address, 360 px wide", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  let status = 429;
  await page.route("**/api/notices", (r) => r.fulfill({ status, json: { error: "Too many notices" } }));
  await page.goto("/notice?about=javascript:alert(1)");
  const link = page.getByLabel("Link to the content");
  await expect(link).toHaveValue("javascript:alert(1)", { timeout: 30_000 }); // text in a field, no link
  await link.fill("https://example.com/song/1");
  await page.getByLabel("Fraud or scam").check();
  await page.getByLabel("Why is it illegal?").fill("It promises money that never comes.");
  await page.getByLabel("Your name or organisation").fill("Dee Example");
  await page.getByLabel("Your email address").fill("dee@example.com");
  await page.getByLabel(/^I believe in good faith/).check();
  await page.getByRole("button", { name: "Send notice" }).click();
  const alert = page.getByRole("main").getByRole("alert");
  await expect(alert).toContainText("Try again in an hour");
  await expect(alert.getByRole("link", { name: "cyb4rmusicclub@gmail.com" })).toBeVisible();
  status = 503;
  await page.getByRole("button", { name: "Send notice" }).click();
  await expect(alert).toContainText("can't take more notices today");
  await expect(page.getByLabel("Why is it illegal?")).toHaveValue("It promises money that never comes.");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
});

test("statements page: signed out, empty, and an error with a retry", async ({ page, context, baseURL }) => {
  await page.goto("/statements");
  await expect(page.getByText("Sign in to see decisions about your content.")).toBeVisible({ timeout: 30_000 });
  await context.addCookies([await sessionCookie(randomUUID(), baseURL!)]);
  await page.route("**/api/statements", (r) => r.fulfill({ status: 500, json: {} }));
  await page.reload();
  const retry = page.getByRole("button", { name: "Try again" });
  await expect(retry).toBeVisible({ timeout: 30_000 });
  await page.unroute("**/api/statements");
  await retry.click();
  await expect(page.getByText("There are no decisions about your content here.")).toBeVisible();
});
