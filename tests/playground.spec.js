import { expect, test } from "@playwright/test";

test("loads with sample content and renders HTML", async ({ page }) => {
	await page.goto("/");
	await expect(page.locator("h5")).toContainText("Markdown");
	const htmlPane = page.locator("#html");
	await expect(htmlPane).toContainText("<h1>", { timeout: 10_000 });
});

test("editing markdown updates HTML pane", async ({ page }) => {
	await page.goto("/");
	const mdEditor = page.locator("#markdown");
	await mdEditor.click();
	await page.keyboard.press("ControlOrMeta+a");
	await page.keyboard.press("Delete");
	await page.keyboard.type("## Hello world");
	const htmlPane = page.locator("#html");
	await expect(htmlPane).toContainText("<h2>Hello world</h2>", {
		timeout: 5_000,
	});
});

test("editing HTML updates markdown pane", async ({ page }) => {
	await page.goto("/");
	const htmlEditor = page.locator("#html");
	await htmlEditor.click();
	await page.keyboard.press("ControlOrMeta+a");
	await page.keyboard.press("Delete");
	await page.keyboard.type("<p><strong>bold</strong> text</p>");
	const mdPane = page.locator("#markdown");
	await expect(mdPane).toContainText("**bold** text", { timeout: 5_000 });
});

test("clear button empties both panes", async ({ page }) => {
	await page.goto("/");
	await page.locator("#clear").click();
	await expect(page.locator("#markdown")).toContainText("");
	await expect(page.locator("#html")).toContainText("");
});
