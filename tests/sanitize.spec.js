import { expect, test } from "@playwright/test";

async function sanitize(page, html, opts = {}) {
	return page.evaluate(
		async ({ html, opts }) => {
			const url = new URL("src/sanitize.js", document.baseURI).href;
			const mod = await import(/* @vite-ignore */ url);
			return mod.sanitizeHtml(html, {
				stripWordJunk: false,
				removeImages: false,
				stripInlineStyles: false,
				stripClassId: false,
				dropEmptyParagraphs: false,
				...opts,
			});
		},
		{ html, opts },
	);
}

test.describe("sanitizeHtml", () => {
	test("always removes script and inline event handlers", async ({ page }) => {
		await page.goto("/");
		const out = await sanitize(
			page,
			'<p onclick="alert(1)">hi</p><script>alert(2)</script>',
		);
		expect(out).not.toContain("script");
		expect(out).not.toContain("onclick");
		expect(out).toContain("<p>hi</p>");
	});

	test("strips javascript: and vbscript: URLs", async ({ page }) => {
		await page.goto("/");
		const out = await sanitize(
			page,
			'<a href="javascript:alert(1)">x</a><a href="vbscript:msg">y</a>',
		);
		expect(out).not.toMatch(/javascript:/i);
		expect(out).not.toMatch(/vbscript:/i);
		expect(out).toContain("<a>x</a>");
	});

	test("strips data: URLs except safe data:image/* variants", async ({
		page,
	}) => {
		await page.goto("/");
		const out = await sanitize(
			page,
			'<a href="data:text/html,<script>1</script>">bad</a><img src="data:image/png;base64,iVBORw0KGgo=">',
		);
		expect(out).not.toMatch(/data:text\/html/i);
		expect(out).toContain("data:image/png");
	});

	test("preserves lang attribute by default", async ({ page }) => {
		await page.goto("/");
		const out = await sanitize(
			page,
			'<p lang="en">hello</p><span lang="fr">bonjour</span>',
			{ stripWordJunk: true },
		);
		expect(out).toContain('lang="en"');
		expect(out).toContain('lang="fr"');
	});

	test("stripWordJunk removes MSO classes and namespaced tags", async ({
		page,
	}) => {
		const wordHtml = `
			<!--[if mso]><style>p.MsoNormal {mso-something:1;}</style><![endif]-->
			<p class="MsoNormal" style="mso-margin:0; color:red;">hello</p>
			<p class="MsoListParagraph">item</p>
			<o:p>placeholder</o:p>
		`;
		await page.goto("/");
		const out = await sanitize(page, wordHtml, { stripWordJunk: true });
		expect(out).not.toMatch(/<o:p/i);
		expect(out).not.toMatch(/Mso/);
		expect(out).not.toMatch(/mso-/);
		expect(out).not.toMatch(/<!--/);
		expect(out).toContain("hello");
		expect(out).toContain("item");
		expect(out).toMatch(/style="color:\s*red"/);
	});

	test("removeImages strips img and empty figure wrappers", async ({
		page,
	}) => {
		await page.goto("/");
		const out = await sanitize(
			page,
			'<figure><img src="x.png"></figure><figure><img src="y.png"><figcaption>caption</figcaption></figure>',
			{ removeImages: true },
		);
		expect(out).not.toMatch(/<img/i);
		expect(out).toContain("caption");
	});

	test("dropEmptyParagraphs removes <p>&nbsp;</p>", async ({ page }) => {
		await page.goto("/");
		const out = await sanitize(
			page,
			"<p>real</p><p> </p><p>  </p><p><br></p>",
			{ dropEmptyParagraphs: true },
		);
		expect(out).toContain("<p>real</p>");
		expect(out).toContain("<br>");
		const empties = (out.match(/<p>\s*<\/p>/g) || []).length;
		expect(empties).toBe(0);
	});
});

test.describe("UI integration", () => {
	test("Preview toggle renders sanitized HTML in iframe", async ({ page }) => {
		await page.goto("/");
		await page.locator("#empty-try-sample").click();
		await expect(page.locator("#html")).toContainText("<h1>", {
			timeout: 10_000,
		});
		await page.locator("#view-html-preview").click();
		const iframe = page.frameLocator("#html-preview");
		await expect(iframe.locator("h1")).toContainText("Markdown");
	});

	test("Theme toggle cycles auto → light → dark → auto", async ({ page }) => {
		await page.goto("/");
		const body = page.locator("body");
		const toggle = page.locator("#theme-toggle");
		const beforeAttr = await body.getAttribute("data-bs-theme");
		await toggle.click();
		const afterLight = await body.getAttribute("data-bs-theme");
		expect(afterLight).toBe("light");
		await toggle.click();
		const afterDark = await body.getAttribute("data-bs-theme");
		expect(afterDark).toBe("dark");
		await toggle.click();
		const afterAuto = await body.getAttribute("data-bs-theme");
		expect(["light", "dark"]).toContain(afterAuto);
		expect(beforeAttr).toBeTruthy();
	});

	test("GFM tables round-trip via turndown", async ({ page }) => {
		await page.goto("/");
		await page.evaluate(() => {
			window.ace
				.edit("html")
				.getSession()
				.setValue(
					"<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>",
				);
		});
		const mdPane = page.locator("#markdown");
		await expect(mdPane).toContainText("| A   | B   |", { timeout: 5_000 });
	});
});
