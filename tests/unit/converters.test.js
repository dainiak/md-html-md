import markdownit from "markdown-it";
import TurndownService from "turndown";
import { describe, expect, it } from "vitest";
import { buildConverters, DEFAULT_OPTIONS } from "../../src/converters.js";

const deps = { markdownit, TurndownService };

describe("buildConverters", () => {
	it("renders Markdown to HTML with default options", () => {
		const { mdRenderer } = buildConverters(DEFAULT_OPTIONS, deps);
		const html = mdRenderer.render("# Hello\n\n**bold**");
		expect(html).toContain("<h1>Hello</h1>");
		expect(html).toContain("<strong>bold</strong>");
	});

	it("converts HTML to Markdown with default options", () => {
		const { turndownService } = buildConverters(DEFAULT_OPTIONS, deps);
		const md = turndownService.turndown(
			"<h2>Hi</h2><p>This is <em>cool</em>.</p>",
		);
		expect(md).toContain("## Hi");
		expect(md).toContain("_cool_");
	});

	it("respects bulletListMarker option in turndown", () => {
		const { turndownService } = buildConverters(
			{ ...DEFAULT_OPTIONS, bulletListMarker: "*" },
			deps,
		);
		const md = turndownService.turndown("<ul><li>one</li><li>two</li></ul>");
		expect(md.split("\n").every((l) => !l.startsWith("- "))).toBe(true);
		expect(md).toMatch(/^\*\s+one/m);
		expect(md).toMatch(/^\*\s+two/m);
	});

	it("respects emDelimiter option in turndown", () => {
		const { turndownService } = buildConverters(
			{ ...DEFAULT_OPTIONS, emDelimiter: "*" },
			deps,
		);
		const md = turndownService.turndown("<p><em>italic</em></p>");
		expect(md).toBe("*italic*");
	});

	it("respects linkify option in markdown-it", () => {
		const { mdRenderer } = buildConverters(
			{ ...DEFAULT_OPTIONS, linkify: false },
			deps,
		);
		const html = mdRenderer.render("Visit https://example.com today.");
		expect(html).not.toContain("<a href");
	});

	it("round-trips a simple document", () => {
		const { mdRenderer, turndownService } = buildConverters(
			DEFAULT_OPTIONS,
			deps,
		);
		const original =
			"# Title\n\nSome **bold** text and a [link](https://x.com).";
		const html = mdRenderer.render(original);
		const back = turndownService.turndown(html);
		expect(back).toContain("# Title");
		expect(back).toContain("**bold**");
		expect(back).toContain("[link](https://x.com)");
	});
});
