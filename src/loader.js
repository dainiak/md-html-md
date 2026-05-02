import markdownit from "markdown-it";
import TurndownService from "turndown";
import { buildConverters } from "./converters.js";
import { sanitizeHtml } from "./sanitize.js";

const OPTION_ID_MAP = {
	html: "opt-html",
	linkify: "opt-linkify",
	typographer: "opt-typographer",
	breaks: "opt-breaks",
	headingStyle: "opt-heading-style",
	bulletListMarker: "opt-bullet",
	codeBlockStyle: "opt-code-block",
	emDelimiter: "opt-em",
	stripWordJunk: "opt-strip-word",
	removeImages: "opt-remove-images",
	stripInlineStyles: "opt-strip-styles",
	stripClassId: "opt-strip-class-id",
	dropEmptyParagraphs: "opt-drop-empty-p",
};

let mdEditor, htmlEditor;
let mdRenderer, turndownService;
let suppressChangeHandler = false;
let lastEdited = "markdown";

const SAMPLE_MARKDOWN = [
	"# Markdown ⇄ HTML",
	"",
	"Paste rich text from anywhere — Word, Notion, a webpage — and watch it become",
	"clean Markdown on the left.",
	"",
	"- Edit either side; the other updates live.",
	'- Use the "Paste rich text" button to pull formatted clipboard content.',
	"- Tweak conversion options below the toolbar.",
	"",
	"```js",
	'console.log("Hello, world!");',
	"```",
	"",
	"> Powered by [markdown-it](https://github.com/markdown-it/markdown-it) and [turndown](https://github.com/mixmark-io/turndown).",
	"",
].join("\n");

function debounce(fn, delay) {
	let timer;
	return (...args) => {
		clearTimeout(timer);
		timer = setTimeout(() => fn.apply(null, args), delay);
	};
}

function getOptions() {
	const opts = {};
	for (const [key, id] of Object.entries(OPTION_ID_MAP)) {
		const el = document.getElementById(id);
		if (!el) continue;
		opts[key] = el.type === "checkbox" ? el.checked : el.value;
	}
	return opts;
}

function setOptions(opts) {
	for (const [key, id] of Object.entries(OPTION_ID_MAP)) {
		if (!(key in opts)) continue;
		const el = document.getElementById(id);
		if (!el) continue;
		if (el.type === "checkbox") el.checked = !!opts[key];
		else el.value = opts[key];
	}
}

function rebuildConverters() {
	const opts = getOptions();
	({ mdRenderer, turndownService } = buildConverters(opts, {
		markdownit,
		TurndownService,
	}));
}

function setEditorValue(editor, value) {
	suppressChangeHandler = true;
	const cursor = editor.getCursorPosition();
	editor.getSession().setValue(value);
	editor.moveCursorToPosition(cursor);
	editor.clearSelection();
	suppressChangeHandler = false;
}

function renderMarkdownToHtml() {
	const md = mdEditor.getSession().getValue();
	const html = mdRenderer.render(md);
	setEditorValue(htmlEditor, html);
	persist();
	updateSharingLink();
}

function renderHtmlToMarkdown() {
	const html = htmlEditor.getSession().getValue();
	const cleaned = sanitizeHtml(html, getOptions());
	const md = turndownService.turndown(cleaned);
	setEditorValue(mdEditor, md);
	persist();
	updateSharingLink();
}

function reconvertFromLastEdited() {
	if (lastEdited === "markdown") renderMarkdownToHtml();
	else renderHtmlToMarkdown();
}

const debouncedFromMd = debounce(renderMarkdownToHtml, 250);
const debouncedFromHtml = debounce(renderHtmlToMarkdown, 250);

function persist() {
	try {
		localStorage.setItem(
			"md-html-md.markdown",
			mdEditor.getSession().getValue(),
		);
		localStorage.setItem("md-html-md.html", htmlEditor.getSession().getValue());
		localStorage.setItem("md-html-md.lastEdited", lastEdited);
		localStorage.setItem("md-html-md.options", JSON.stringify(getOptions()));
	} catch (_) {}
}

function encodeShareState(state) {
	const json = JSON.stringify(state);
	const gz = window.pako.gzip(json, { level: 9 });
	let bin = "";
	for (const byte of gz) bin += String.fromCharCode(byte);
	return window
		.btoa(bin)
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/, "");
}

function decodeShareState(hash) {
	const fixed = hash.replace(/-/g, "+").replace(/_/g, "/");
	const bin = window.atob(fixed);
	const bytes = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
	return JSON.parse(window.pako.inflate(bytes, { to: "string" }));
}

function updateSharingLink() {
	const state = {
		md: mdEditor.getSession().getValue(),
		src: lastEdited,
		opts: getOptions(),
	};
	if (lastEdited === "html") state.html = htmlEditor.getSession().getValue();
	const hash = encodeShareState(state);
	const baseURL = window.location.href.split("#")[0];
	document.getElementById("sharing-link").href = `${baseURL}#${hash}`;
}

async function copyText(text, button) {
	try {
		await navigator.clipboard.writeText(text);
		button.classList.add("copied");
		const icon = button.querySelector("i");
		const originalClass = icon.className;
		icon.className = "fa-solid fa-check";
		setTimeout(() => {
			button.classList.remove("copied");
			icon.className = originalClass;
		}, 1500);
	} catch (e) {
		console.error("Clipboard write failed:", e);
	}
}

async function pasteRichTextFromClipboard() {
	if (!navigator.clipboard?.read) {
		alert(
			"Your browser does not support reading rich text from the clipboard.",
		);
		return;
	}
	try {
		const items = await navigator.clipboard.read();
		for (const item of items) {
			if (item.types.includes("text/html")) {
				const blob = await item.getType("text/html");
				const html = await blob.text();
				const cleaned = sanitizeHtml(html, getOptions());
				lastEdited = "html";
				htmlEditor.getSession().setValue(cleaned);
				htmlEditor.focus();
				return;
			}
		}
		for (const item of items) {
			if (item.types.includes("text/plain")) {
				const blob = await item.getType("text/plain");
				const text = await blob.text();
				lastEdited = "markdown";
				mdEditor.getSession().setValue(text);
				mdEditor.focus();
				return;
			}
		}
	} catch (e) {
		console.error("Clipboard read failed:", e);
		alert(`Could not read clipboard: ${e.message}`);
	}
}

function attachRichPasteHandler(editor, side) {
	editor.container.addEventListener(
		"paste",
		(e) => {
			const html = e.clipboardData?.getData("text/html");
			if (!html) return;
			e.preventDefault();
			e.stopPropagation();
			const cleaned = sanitizeHtml(html, getOptions());
			const insertion =
				side === "markdown" ? turndownService.turndown(cleaned) : cleaned;
			editor.session.replace(editor.getSelectionRange(), "");
			editor.session.insert(editor.getCursorPosition(), insertion);
			editor.focus();
		},
		true,
	);
}

function applyTheme(isDark) {
	document.body.setAttribute("data-bs-theme", isDark ? "dark" : "light");
	const themeName = `ace/theme/${isDark ? "twilight" : "chrome"}`;
	for (const editor of [mdEditor, htmlEditor]) {
		if (editor) editor.setOption("theme", themeName);
	}
}

function loadFromHashOrStorage() {
	const hash = window.location.hash.substring(1);
	if (hash) {
		try {
			const state = decodeShareState(hash);
			if (state.opts) setOptions(state.opts);
			rebuildConverters();
			lastEdited = state.src === "html" ? "html" : "markdown";
			if (lastEdited === "html" && state.html) {
				htmlEditor.getSession().setValue(state.html);
			} else if (state.md != null) {
				mdEditor.getSession().setValue(state.md);
			}
			window.location.hash = "";
			return;
		} catch (e) {
			console.error("Failed to load share state:", e);
		}
	}

	try {
		const storedOpts = JSON.parse(localStorage.getItem("md-html-md.options"));
		if (storedOpts) setOptions(storedOpts);
	} catch (_) {}
	rebuildConverters();

	const storedLastEdited = localStorage.getItem("md-html-md.lastEdited");
	const storedMd = localStorage.getItem("md-html-md.markdown");
	const storedHtml = localStorage.getItem("md-html-md.html");

	if (storedMd != null || storedHtml != null) {
		lastEdited = storedLastEdited === "html" ? "html" : "markdown";
		if (lastEdited === "html" && storedHtml != null) {
			htmlEditor.getSession().setValue(storedHtml);
		} else if (storedMd != null) {
			mdEditor.getSession().setValue(storedMd);
		}
	} else {
		lastEdited = "markdown";
		mdEditor.getSession().setValue(SAMPLE_MARKDOWN);
	}
}

function main() {
	mdEditor = window.ace.edit("markdown");
	mdEditor.setOptions({ mode: "ace/mode/markdown" });
	htmlEditor = window.ace.edit("html");
	htmlEditor.setOptions({ mode: "ace/mode/html" });

	const darkModeQuery = window.matchMedia("(prefers-color-scheme: dark)");
	applyTheme(darkModeQuery.matches);
	darkModeQuery.addEventListener("change", (e) => applyTheme(e.matches));

	const editorOptions = {
		wrap: true,
		showGutter: true,
		fadeFoldWidgets: false,
		showFoldWidgets: false,
		showPrintMargin: false,
		highlightActiveLine: true,
		tabSize: 2,
		useSoftTabs: true,
	};
	for (const editor of [mdEditor, htmlEditor]) {
		editor.setOptions(editorOptions);
		editor.commands.removeCommand("gotoline");
	}

	rebuildConverters();
	loadFromHashOrStorage();

	mdEditor.getSession().on("change", () => {
		if (suppressChangeHandler) return;
		lastEdited = "markdown";
		debouncedFromMd();
	});
	htmlEditor.getSession().on("change", () => {
		if (suppressChangeHandler) return;
		lastEdited = "html";
		debouncedFromHtml();
	});

	attachRichPasteHandler(mdEditor, "markdown");
	attachRichPasteHandler(htmlEditor, "html");

	for (const id of Object.values(OPTION_ID_MAP)) {
		document.getElementById(id).addEventListener("change", () => {
			rebuildConverters();
			reconvertFromLastEdited();
		});
	}

	document
		.getElementById("paste-rich")
		.addEventListener("click", pasteRichTextFromClipboard);

	document.getElementById("swap").addEventListener("click", () => {
		const md = mdEditor.getSession().getValue();
		const html = htmlEditor.getSession().getValue();
		suppressChangeHandler = true;
		mdEditor.getSession().setValue(html);
		htmlEditor.getSession().setValue(md);
		suppressChangeHandler = false;
		lastEdited = "markdown";
		debouncedFromMd();
	});

	document.getElementById("regen-from-md").addEventListener("click", () => {
		lastEdited = "markdown";
		renderMarkdownToHtml();
	});

	document.getElementById("regen-from-html").addEventListener("click", () => {
		lastEdited = "html";
		renderHtmlToMarkdown();
	});

	document.getElementById("clear").addEventListener("click", () => {
		suppressChangeHandler = true;
		mdEditor.getSession().setValue("");
		htmlEditor.getSession().setValue("");
		suppressChangeHandler = false;
		persist();
		updateSharingLink();
	});

	document.getElementById("copy-link").addEventListener("click", (e) => {
		const link = document.getElementById("sharing-link").href;
		copyText(link, e.currentTarget);
	});

	for (const btn of document.querySelectorAll(".copy-btn")) {
		btn.addEventListener("click", () => {
			const target = btn.dataset.target;
			const editor = target === "markdown" ? mdEditor : htmlEditor;
			copyText(editor.getSession().getValue(), btn);
		});
	}

	reconvertFromLastEdited();
}

main();
