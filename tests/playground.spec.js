import { expect, test } from "@playwright/test";

async function setEditor(page, which, value) {
	await page.evaluate(
		({ which, value }) => {
			window.ace.edit(which).getSession().setValue(value);
		},
		{ which, value },
	);
}

test("first load shows empty-state CTAs", async ({ page }) => {
	await page.goto("/");
	await expect(page.locator("h5")).toContainText("Markdown");
	await expect(
		page.locator('.empty-state[data-pane="markdown"]'),
	).toBeVisible();
	await expect(page.locator('.empty-state[data-pane="html"]')).toBeVisible();
});

test("'try a sample' loads sample and renders HTML", async ({ page }) => {
	await page.goto("/");
	await page.locator("#empty-try-sample").click();
	const htmlPane = page.locator("#html");
	await expect(htmlPane).toContainText("<h1>", { timeout: 10_000 });
	await expect(page.locator('.empty-state[data-pane="markdown"]')).toBeHidden();
	await expect(page.locator('.empty-state[data-pane="html"]')).toBeHidden();
});

test("editing markdown updates HTML pane", async ({ page }) => {
	await page.goto("/");
	await setEditor(page, "markdown", "## Hello world");
	const htmlPane = page.locator("#html");
	await expect(htmlPane).toContainText("<h2>Hello world</h2>", {
		timeout: 5_000,
	});
});

test("editing HTML updates markdown pane", async ({ page }) => {
	await page.goto("/");
	await setEditor(page, "html", "<p><strong>bold</strong> text</p>");
	const mdPane = page.locator("#markdown");
	await expect(mdPane).toContainText("**bold** text", { timeout: 5_000 });
});

test("clear button empties both panes and re-shows empty states", async ({
	page,
}) => {
	await page.goto("/");
	await page.locator("#empty-try-sample").click();
	await expect(page.locator("#html")).toContainText("<h1>", {
		timeout: 10_000,
	});
	await page.locator("#clear").click();
	await expect(
		page.locator('.empty-state[data-pane="markdown"]'),
	).toBeVisible();
	await expect(page.locator('.empty-state[data-pane="html"]')).toBeVisible();
});
