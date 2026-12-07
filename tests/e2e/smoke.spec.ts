import { expect, test, type Page } from "@playwright/test";
import { createTextPdfBuffer } from "../../scripts/fixtures/pdf-fixture";
import { SEED_IDS } from "../../scripts/devseed";
import {
  DEFAULT_DEV_EMAIL,
  DEFAULT_DEV_PASSWORD,
} from "../../src/lib/dev-auth";

async function signInAsDevUser(page: Page) {
  await page.goto("/sign-in?redirect_url=/upload");
  await page.getByLabel("Email").fill(DEFAULT_DEV_EMAIL);
  await page.getByLabel("Password").fill(DEFAULT_DEV_PASSWORD);
  await Promise.all([
    page.waitForResponse(
      (res) =>
        res.url().includes("/api/dev-auth") &&
        res.request().method() === "POST" &&
        res.status() === 200,
    ),
    page.getByRole("button", { name: "Sign in" }).click(),
  ]);
  await expect(page).toHaveURL(/\/upload/);
}

test.describe("ChatPDF real-browser smoke suite", () => {
  test("home page loads, dev sign-in succeeds, and seeded workspace lists all states", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    await signInAsDevUser(page);
    await page.goto(`/chat/${SEED_IDS.readyCitedChat}`);
    await expect(page).toHaveURL(
      new RegExp(`/chat/${SEED_IDS.readyCitedChat}`),
    );

    await expect(
      page.getByRole("link", { name: /q3-product-strategy\.pdf/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /security-architecture-review\.pdf/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /annual-compliance-audit\.pdf/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /quarterly-metrics-export\.pdf/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /scanned-nda-no-ocr\.pdf/ }),
    ).toBeVisible();
  });

  test("PDF viewer streams valid application/pdf (200) and citation click jumps and highlights", async ({
    page,
  }) => {
    await signInAsDevUser(page);

    const pdfResponsePromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/local-storage/") &&
        res.request().method() === "GET",
    );

    await page.goto(`/chat/${SEED_IDS.readyCitedChat}`);
    const pdfResponse = await pdfResponsePromise;

    expect(pdfResponse.status()).toBe(200);
    expect(pdfResponse.headers()["content-type"]).toContain("application/pdf");
    expect(pdfResponse.headers()["x-content-type-options"]).toBe("nosniff");

    // Wait for pdf.js to load page slots, then click the page 2 citation chip
    await expect(page.locator('[data-page="1"]')).toBeVisible();
    const citeButton = page.getByRole("button", { name: "p. 2" }).first();
    await expect(citeButton).toBeVisible();
    await citeButton.click();

    await expect(page.locator('[data-page="2"]')).toBeVisible();
    await expect(page.locator('[data-page="2"] mark').first()).toBeVisible();
  });

  test("chat streams a grounded cited answer and uploading a new PDF creates a chat", async ({
    page,
    request,
  }) => {
    await signInAsDevUser(page);
    await page.goto(`/chat/${SEED_IDS.readyEmptyChat}`);

    const aiResponsePromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/ai") && res.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Summary" }).click();
    const aiRes = await aiResponsePromise;
    expect(aiRes.status()).toBe(200);

    await expect(
      page.getByRole("button", { name: /^p\. \d+$/ }).first(),
    ).toBeVisible();

    // Clear the empty-chat conversation back to its clean seeded state
    await page.getByRole("button", { name: "Clear messages" }).click();

    // Primary creation flow: upload a valid real PDF on /upload
    await page.goto("/upload");
    const uploadPdf = createTextPdfBuffer([
      {
        heading: "E2E Smoke Upload Document",
        paragraphs: [
          "This uploaded PDF verifies the presigned upload, database creation, and in-process local indexing flow end to end.",
        ],
      },
    ]);

    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles({
      name: "e2e-smoke-upload.pdf",
      mimeType: "application/pdf",
      buffer: uploadPdf,
    });

    await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/, { timeout: 15_000 });
    const createdChatId = page.url().split("/chat/")[1];
    expect(createdChatId).toBeTruthy();

    // Clean up the created test chat using the authenticated session cookie
    const cookies = await page.context().cookies();
    const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join("; ");
    const delRes = await request.delete(`/api/chat/${createdChatId}`, {
      headers: { Cookie: cookieHeader },
    });
    expect(delRes.status()).toBe(200);
  });

  test("mobile viewport (390x844) has no horizontal overflow on landing and upload pages", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    await page.goto("/");
    const homeOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(homeOverflow).toBeLessThanOrEqual(1);

    await signInAsDevUser(page);
    await page.goto("/upload");
    const uploadOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(uploadOverflow).toBeLessThanOrEqual(1);
  });
});
