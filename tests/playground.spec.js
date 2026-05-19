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

function longDocWithHeadings(targetSection) {
	const lines = [];
	for (let s = 0; s < 12; s++) {
		lines.push(`## Section ${s === targetSection ? "TARGET" : s}`);
		for (let p = 0; p < 8; p++) {
			lines.push(`Paragraph ${s}.${p} lorem ipsum dolor sit amet.`);
		}
		lines.push("");
	}
	return lines.join("\n");
}

test("scroll sync aligns panes on a shared heading", async ({ page }) => {
	await page.goto("/");
	await setEditor(page, "markdown", longDocWithHeadings(6));
	// ACE virtualizes its DOM, so wait on the session value, not on #html text.
	await page.waitForFunction(
		() => window.ace.edit("html").getSession().getValue().includes("TARGET"),
		null,
		{ timeout: 5_000 },
	);

	// Scroll the markdown pane so the TARGET heading sits at the very top.
	const headingLine = await page.evaluate(() => {
		const md = window.ace.edit("markdown");
		const session = md.getSession();
		let line = -1;
		for (let i = 0; i < session.getLength(); i++) {
			if (session.getLine(i).includes("Section TARGET")) {
				line = i;
				break;
			}
		}
		const screenRow = session.documentToScreenRow(line, 0);
		session.setScrollTop(screenRow * md.renderer.lineHeight);
		return line;
	});
	expect(headingLine).toBeGreaterThan(0);

	// The HTML pane should now show the matching heading near its own top.
	await page.waitForTimeout(200);
	const htmlTopText = await page.evaluate(() => {
		const html = window.ace.edit("html");
		const session = html.getSession();
		const screenRow = session.getScrollTop() / html.renderer.lineHeight;
		const docRow = session.screenToDocumentPosition(
			Math.round(screenRow),
			0,
		).row;
		let text = "";
		for (
			let i = Math.max(0, docRow - 2);
			i <= docRow + 2 && i < session.getLength();
			i++
		) {
			text += `${session.getLine(i)}\n`;
		}
		return text;
	});
	expect(htmlTopText).toContain("Section TARGET");
});

test("scroll sync toggle disables syncing", async ({ page }) => {
	await page.goto("/");
	await setEditor(page, "markdown", longDocWithHeadings(6));
	await page.waitForFunction(
		() =>
			window.ace.edit("html").getSession().getValue().includes("Section 11"),
		null,
		{ timeout: 5_000 },
	);

	await page.locator("#scroll-sync-toggle").click();
	await expect(page.locator("#scroll-sync-toggle")).toHaveAttribute(
		"aria-pressed",
		"false",
	);

	const htmlBefore = await page.evaluate(() =>
		window.ace.edit("html").getSession().getScrollTop(),
	);
	await page.evaluate(() => {
		const md = window.ace.edit("markdown");
		md.getSession().setScrollTop(md.renderer.lineHeight * 40);
	});
	await page.waitForTimeout(200);
	const htmlAfter = await page.evaluate(() =>
		window.ace.edit("html").getSession().getScrollTop(),
	);
	expect(htmlAfter).toBe(htmlBefore);
});

test("scroll sync lets the driven pane reach its end", async ({ page }) => {
	await page.goto("/");
	// Hard-wrapped paragraphs are many source lines in Markdown but collapse to
	// a single <p> line in HTML, so the HTML pane is far shorter — exactly the
	// case where its scroll limit used to cap how far Markdown could scroll.
	const lines = [];
	for (let s = 0; s < 8; s++) {
		lines.push(`## Section ${s}`);
		for (let w = 0; w < 12; w++) {
			lines.push(`wrapped line ${s}.${w} of the paragraph`);
		}
		lines.push("");
	}
	await setEditor(page, "markdown", lines.join("\n"));
	await page.waitForFunction(
		() => window.ace.edit("html").getSession().getValue().includes("Section 7"),
		null,
		{ timeout: 5_000 },
	);

	// Drive the Markdown pane to its maximum scroll.
	await page.evaluate(() => {
		window.ace.edit("markdown").getSession().setScrollTop(1e6);
	});
	await page.waitForTimeout(300);

	// The last document row must still be reachable despite the shorter HTML.
	const lastRowVisible = await page.evaluate(() => {
		const md = window.ace.edit("markdown");
		const lastRow = md.getSession().getLength() - 1;
		return md.renderer.getLastVisibleRow() >= lastRow - 1;
	});
	expect(lastRowVisible).toBe(true);
});

test("scroll sync follows into the rendered preview", async ({ page }) => {
	await page.goto("/");
	await setEditor(page, "markdown", longDocWithHeadings(6));
	await page.waitForFunction(
		() => window.ace.edit("html").getSession().getValue().includes("TARGET"),
		null,
		{ timeout: 5_000 },
	);

	// Switch the right pane to the rendered HTML preview.
	await page.locator("#view-html-preview").click();
	await page.waitForFunction(
		() => {
			const doc = document.getElementById("html-preview").contentDocument;
			return doc && doc.querySelectorAll("h2").length >= 12;
		},
		null,
		{ timeout: 5_000 },
	);

	// Scroll the Markdown pane so the TARGET heading sits at the very top.
	await page.evaluate(() => {
		const md = window.ace.edit("markdown");
		const session = md.getSession();
		let line = -1;
		for (let i = 0; i < session.getLength(); i++) {
			if (session.getLine(i).includes("Section TARGET")) {
				line = i;
				break;
			}
		}
		session.setScrollTop(
			session.documentToScreenRow(line, 0) * md.renderer.lineHeight,
		);
	});
	await page.waitForTimeout(300);

	// The matching heading in the preview should sit near the viewport top.
	const headingOffset = await page.evaluate(() => {
		const doc = document.getElementById("html-preview").contentDocument;
		const target = [...doc.querySelectorAll("h2")].find((h) =>
			h.textContent.includes("TARGET"),
		);
		return Math.abs(target.getBoundingClientRect().top);
	});
	expect(headingOffset).toBeLessThan(40);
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
