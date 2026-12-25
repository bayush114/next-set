import { test, expect } from "@playwright/test";

// Synthetic gateway identities for the isolated, loopback-only Wrangler instance.
function identity(id) {
  return {
    "oai-authenticated-user-id": id,
    "oai-authenticated-user-email": id + "@example.test",
  };
}

async function history(page, count) {
  await page.getByRole("button", { name: "History", exact: true }).click();
  await expect(page.locator("article")).toHaveCount(count);
}
async function ready(page) {
  await page.goto("/");
  await expect(page.locator(".sync")).toContainText("Cloud up to date");
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByText(/Offline shell active/)).toBeVisible({
    timeout: 12000,
  });
  await page.getByRole("button", { name: "Workout", exact: true }).click();
}
async function saveSet(page) {
  await page.getByRole("button", { name: /Push ↗/ }).click();
  await page.getByLabel("Bench press set 1 weight").fill("105");
  await page
    .getByRole("button", { name: "Complete Bench press set 1" })
    .click();
  await page.getByRole("button", { name: /Finish workout/ }).click();
  await expect(page.locator("article")).toContainText("105 lb × 10");
}

test("portable build ignores untrusted identity headers", async ({
  request,
}) => {
  const r = await request.get("http://127.0.0.1:18742/api/account", {
    headers: identity("sample-a"),
  });
  expect(await r.json()).toEqual({ id: null });
});

test("offline save survives closing a tab, syncs once and stays isolated on a second device", async ({
  context,
  page,
  browser,
  baseURL,
}) => {
  const user = identity("sample-a");
  await context.setExtraHTTPHeaders(user);
  await ready(page);
  await context.setOffline(true);
  await saveSet(page);
  await expect(page.locator(".sync")).toContainText("1 pending");
  if (process.env.CAPTURE_DEMO)
    await page.screenshot({
      path: "docs/offline-history.jpg",
      quality: 90,
      fullPage: true,
    });
  await page.close();
  const reopened = await context.newPage();
  await reopened.goto("/");
  await history(reopened, 1);
  await expect(reopened.locator(".sync")).toContainText("1 pending");
  await context.setOffline(false);
  await expect(reopened.locator(".sync")).toContainText("Cloud up to date");
  const second = await browser.newContext({
    baseURL,
    extraHTTPHeaders: user,
    viewport: { width: 390, height: 844 },
  });
  try {
    const other = await second.newPage();
    await ready(other);
    await history(other, 1);
    await expect(other.locator("article")).toContainText("105 lb × 10");
    const result = await second.request.get("/api/sync", {
      headers: { "X-Next-Set-Owner": "sample-a" },
    });
    expect((await result.json()).records).toHaveLength(1);
    await second.setExtraHTTPHeaders(identity("sample-b"));
    await other.reload();
    await expect(other.locator(".sync")).toContainText("Cloud up to date");
    await history(other, 0);
    await expect(
      other.getByText(/completed sessions will appear/),
    ).toBeVisible();
    const urls = await other.evaluate(async () =>
      Promise.all(
        (await caches.keys()).map(async (name) =>
          (await (await caches.open(name)).keys()).map((r) => r.url),
        ),
      ),
    );
    expect(urls.flat().some((url) => url.includes("/api/"))).toBe(false);
  } finally {
    await second.close();
  }
});

test("lost response after commit keeps the outbox until an idempotent retry", async ({
  page,
  context,
}) => {
  await context.setExtraHTTPHeaders(identity("sample-retry"));
  await ready(page);
  await page.route(
    "**/api/sync",
    async (route) => {
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      await route.abort("failed");
    },
    { times: 1 },
  );
  await saveSet(page);
  await expect(page.locator(".sync")).toContainText("1 pending");
  await expect(page.locator(".sync")).not.toContainText("Syncing");
  await page.getByRole("button", { name: /Sync now/ }).click();
  await expect(page.locator(".sync")).toContainText("Cloud up to date");
  await history(page, 1);
  const r = await context.request.get("/api/sync", {
    headers: {
      ...identity("sample-retry"),
      "X-Next-Set-Owner": "sample-retry",
    },
  });
  expect((await r.json()).records).toHaveLength(1);
});

test("offline records stay queued if a different account reconnects", async ({
  page,
  context,
}) => {
  await context.setExtraHTTPHeaders(identity("sample-before"));
  await ready(page);
  await context.setOffline(true);
  await saveSet(page);
  await context.setExtraHTTPHeaders(identity("sample-after"));
  await context.setOffline(false);
  await expect(page.locator(".sync")).toContainText("Account changed");
  await expect(page.locator(".sync")).toContainText("1 pending");
  await page.reload();
  await expect(page.locator(".sync")).toContainText("Cloud up to date");
  await history(page, 0);
  await expect(page.getByText(/completed sessions will appear/)).toBeVisible();
  await context.setExtraHTTPHeaders(identity("sample-before"));
  await page.reload();
  await expect(page.locator(".sync")).toContainText("Cloud up to date");
  await history(page, 1);
});

test("a guest can resume a draft after reopening offline without queuing cloud writes", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByText(/Offline shell active/)).toBeVisible({
    timeout: 12000,
  });
  await page.getByRole("button", { name: "Workout", exact: true }).click();
  await page.getByRole("button", { name: /Push ↗/ }).click();
  await page.getByLabel("Bench press set 1 weight").fill("105");
  await page
    .getByRole("button", { name: "Complete Bench press set 1" })
    .click();
  await expect(page.getByText("1 sets done")).toBeVisible();
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByLabel("Bench press set 1 weight")).toHaveValue("105");
  await expect(
    page.getByRole("button", { name: "Complete Bench press set 1" }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: /Finish workout/ }).click();
  await expect(page.locator("article")).toContainText("105 lb × 10");
  await expect(page.locator(".sync")).not.toContainText("pending");
});
