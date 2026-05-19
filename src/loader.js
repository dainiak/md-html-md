import markdownit from "markdown-it";
import TurndownService from "turndown";
import * as gfm from "turndown-plugin-gfm";
import { buildConverters, OPTION_KEYS } from "./converters.js";
import { CLEANUP_OPTION_KEYS, sanitizeHtml } from "./sanitize.js";

const KEY_TO_ID = {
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

const OPTION_ID_MAP = Object.fromEntries(
	[...OPTION_KEYS, ...CLEANUP_OPTION_KEYS].map((key) => {
		const id = KEY_TO_ID[key];
		if (!id) {
			throw new Error(`Missing DOM id mapping for option "${key}"`);
		}
		return [key, id];
	}),
);

const STORAGE_KEYS = {
	markdown: "md-html-md.markdown",
	html: "md-html-md.html",
	lastEdited: "md-html-md.lastEdited",
	options: "md-html-md.options",
	theme: "md-html-md.theme",
	htmlView: "md-html-md.htmlView",
	mobilePane: "md-html-md.mobilePane",
	scrollSync: "md-html-md.scrollSync",
};

const MAX_SHARE_URL_LENGTH = 16384;
const PANE_MIN_WIDTH = 120;
const STORAGE_KEY_PANE_WIDTH = "md-html-md.paneWidthPct";

let mdEditor;
let htmlEditor;
let mdRenderer;
let turndownService;
let suppressChangeHandler = false;
let lastEdited = "markdown";
let htmlView = "source";
let themeMode = "auto";
let scrollSyncEnabled = true;
// The pane currently being driven by sync. Its own scroll events — the echo
// from setScrollTop and the asynchronous clamp ACE emits a frame later — are
// ignored so the pane the user is actually scrolling is never dragged back.
let scrollSyncFollower = null;
let scrollSyncReleaseId = 0;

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
	"| Feature | Supported |",
	"| ------- | --------- |",
	"| Tables  | yes       |",
	"| Tasks   | yes       |",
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
	const wrapped = (...args) => {
		clearTimeout(timer);
		timer = setTimeout(() => {
			timer = undefined;
			fn.apply(null, args);
		}, delay);
	};
	wrapped.cancel = () => {
		clearTimeout(timer);
		timer = undefined;
	};
	wrapped.flush = (...args) => {
		clearTimeout(timer);
		timer = undefined;
		fn.apply(null, args);
	};
	return wrapped;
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
		gfm: gfm.gfm,
	}));
}

function setEditorValue(editor, value) {
	const session = editor.getSession();
	if (session.getValue() === value) return;
	suppressChangeHandler = true;
	// setValue resets this pane's scroll to the top; treat it as the follower
	// so that reset (and the clamp on the next render) is not echoed back.
	if (scrollSyncEnabled) scrollSyncFollower = editor;
	const cursor = editor.getCursorPosition();
	session.setValue(value, -1);
	editor.moveCursorToPosition(cursor);
	editor.clearSelection();
	suppressChangeHandler = false;
	invalidateAnchors();
	if (scrollSyncEnabled) {
		const source = editor === mdEditor ? htmlEditor : mdEditor;
		const id = ++scrollSyncReleaseId;
		requestAnimationFrame(() => {
			requestAnimationFrame(() => {
				if (id !== scrollSyncReleaseId) return;
				scrollSyncFollower = null;
				syncScroll(source, editor);
			});
		});
	}
}

function renderMarkdownToHtml() {
	debouncedFromHtml.cancel();
	const md = mdEditor.getSession().getValue();
	const html = mdRenderer.render(md);
	setEditorValue(htmlEditor, html);
	updatePreview();
	schedulePersist();
	updateSharingLink();
	updateEmptyStates();
}

function renderHtmlToMarkdown() {
	debouncedFromMd.cancel();
	const html = htmlEditor.getSession().getValue();
	const cleaned = sanitizeHtml(html, getOptions());
	const md = turndownService.turndown(cleaned);
	setEditorValue(mdEditor, md);
	updatePreview();
	schedulePersist();
	updateSharingLink();
	updateEmptyStates();
}

function updateEmptyStates() {
	const mdEmpty = mdEditor.getSession().getValue() === "";
	const htmlEmpty = htmlEditor.getSession().getValue() === "";
	const bothEmpty = mdEmpty && htmlEmpty;
	const mdOverlay = document.querySelector(
		'.empty-state[data-pane="markdown"]',
	);
	const htmlOverlay = document.querySelector('.empty-state[data-pane="html"]');
	if (mdOverlay) mdOverlay.hidden = !bothEmpty;
	if (htmlOverlay) htmlOverlay.hidden = !bothEmpty;
	const regenMd = document.getElementById("regen-from-md");
	const regenHtml = document.getElementById("regen-from-html");
	if (regenMd) regenMd.hidden = mdEmpty;
	if (regenHtml) regenHtml.hidden = htmlEmpty;
}

function reconvertFromLastEdited() {
	if (lastEdited === "markdown") renderMarkdownToHtml();
	else renderHtmlToMarkdown();
}

const debouncedFromMd = debounce(renderMarkdownToHtml, 250);
const debouncedFromHtml = debounce(renderHtmlToMarkdown, 250);

function persistNow() {
	try {
		localStorage.setItem(
			STORAGE_KEYS.markdown,
			mdEditor.getSession().getValue(),
		);
		localStorage.setItem(STORAGE_KEYS.html, htmlEditor.getSession().getValue());
		localStorage.setItem(STORAGE_KEYS.lastEdited, lastEdited);
		localStorage.setItem(STORAGE_KEYS.options, JSON.stringify(getOptions()));
		localStorage.setItem(STORAGE_KEYS.theme, themeMode);
		localStorage.setItem(STORAGE_KEYS.htmlView, htmlView);
		localStorage.setItem(
			STORAGE_KEYS.scrollSync,
			scrollSyncEnabled ? "1" : "0",
		);
	} catch (_) {}
}

const schedulePersist = debounce(persistNow, 1000);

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
	const href = `${baseURL}#${hash}`;
	const link = document.getElementById("sharing-link");
	const copyBtn = document.getElementById("copy-link");
	if (href.length > MAX_SHARE_URL_LENGTH) {
		link.classList.add("disabled");
		link.removeAttribute("href");
		link.title = `Content too large to share via URL (${href.length} chars > ${MAX_SHARE_URL_LENGTH}). Copy/download instead.`;
		copyBtn.disabled = true;
	} else {
		link.classList.remove("disabled");
		link.href = href;
		link.title = "Permalink to current view";
		copyBtn.disabled = false;
	}
}

function updatePreview() {
	if (htmlView !== "preview") return;
	const iframe = document.getElementById("html-preview");
	const cleaned = sanitizeHtml(htmlEditor.getSession().getValue(), {
		stripWordJunk: true,
		removeImages: false,
		stripInlineStyles: false,
		stripClassId: false,
		dropEmptyParagraphs: false,
	});
	const dark =
		document.body.getAttribute("data-bs-theme") === "dark" ? "dark" : "light";
	const doc = `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>
body{font:14px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;margin:1rem;color:${dark === "dark" ? "#e9ecef" : "#212529"};background:${dark === "dark" ? "#212529" : "#fff"};}
img,video{max-width:100%;}
table{border-collapse:collapse;}
th,td{border:1px solid #888;padding:.25rem .5rem;}
pre,code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;}
pre{background:${dark === "dark" ? "#2b2f33" : "#f6f8fa"};padding:.75rem;border-radius:6px;overflow:auto;}
blockquote{border-left:4px solid #888;margin:0;padding:.25rem 1rem;color:${dark === "dark" ? "#adb5bd" : "#6c757d"};}
</style></head><body>${cleaned}</body></html>`;
	iframe.srcdoc = doc;
}

function setHtmlView(view) {
	htmlView = view === "preview" ? "preview" : "source";
	const source = document.getElementById("html");
	const preview = document.getElementById("html-preview");
	const sourceBtn = document.getElementById("view-html-source");
	const previewBtn = document.getElementById("view-html-preview");
	if (htmlView === "preview") {
		source.classList.add("d-none");
		preview.classList.remove("d-none");
		sourceBtn.classList.remove("active");
		previewBtn.classList.add("active");
		updatePreview();
	} else {
		preview.classList.add("d-none");
		source.classList.remove("d-none");
		previewBtn.classList.remove("active");
		sourceBtn.classList.add("active");
		// The HTML editor was hidden while the preview drove the sync; restore
		// its layout and bring its scroll position back in line with Markdown.
		if (scrollSyncEnabled) {
			requestAnimationFrame(() => {
				htmlEditor.resize();
				scrollSyncFollower = null;
				syncScroll(mdEditor, htmlEditor);
			});
		}
	}
	schedulePersist();
}

function showToast(message, variant = "danger") {
	const container = document.getElementById("toast-container");
	const el = document.createElement("div");
	el.className = `toast align-items-center text-bg-${variant} border-0 show`;
	el.setAttribute("role", "alert");
	el.innerHTML = `
		<div class="d-flex">
			<div class="toast-body"></div>
			<button type="button" class="btn-close btn-close-white me-2 m-auto" aria-label="Close"></button>
		</div>`;
	el.querySelector(".toast-body").textContent = message;
	el.querySelector(".btn-close").addEventListener("click", () => el.remove());
	container.appendChild(el);
	setTimeout(() => el.remove(), 5000);
}

async function copyText(text, button) {
	try {
		await navigator.clipboard.writeText(text);
		if (button) {
			button.classList.add("copied");
			const icon = button.querySelector("i");
			const originalClass = icon ? icon.className : null;
			if (icon) icon.className = "fa-solid fa-check";
			setTimeout(() => {
				button.classList.remove("copied");
				if (icon && originalClass) icon.className = originalClass;
			}, 1500);
		}
	} catch (e) {
		console.error("Clipboard write failed:", e);
		showToast(`Could not write to clipboard: ${e.message}`);
	}
}

function downloadAs(filename, mime, text) {
	const blob = new Blob([text], { type: mime });
	const url = URL.createObjectURL(blob);
	const a = document.createElement("a");
	a.href = url;
	a.download = filename;
	document.body.appendChild(a);
	a.click();
	a.remove();
	URL.revokeObjectURL(url);
}

async function pasteRichTextFromClipboard() {
	if (!navigator.clipboard?.read) {
		showToast(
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
		showToast(`Could not read clipboard: ${e.message}`);
	}
}

async function pastePlainTextToMd() {
	if (!navigator.clipboard?.readText) {
		showToast("Your browser does not support reading from the clipboard.");
		return;
	}
	try {
		const text = await navigator.clipboard.readText();
		lastEdited = "markdown";
		mdEditor.getSession().setValue(text);
		mdEditor.focus();
	} catch (e) {
		console.error("Clipboard read failed:", e);
		showToast(`Could not read clipboard: ${e.message}`);
	}
}

function loadSample() {
	lastEdited = "markdown";
	mdEditor.getSession().setValue(SAMPLE_MARKDOWN);
	mdEditor.focus();
}

function attachHtmlRichPasteHandler(editor) {
	editor.container.addEventListener(
		"paste",
		(e) => {
			const html = e.clipboardData?.getData("text/html");
			if (!html) return;
			e.preventDefault();
			e.stopPropagation();
			const cleaned = sanitizeHtml(html, getOptions());
			editor.session.replace(editor.getSelectionRange(), "");
			editor.session.insert(editor.getCursorPosition(), cleaned);
			editor.focus();
		},
		true,
	);
}

function resolveTheme() {
	if (themeMode === "dark") return "dark";
	if (themeMode === "light") return "light";
	return window.matchMedia("(prefers-color-scheme: dark)").matches
		? "dark"
		: "light";
}

function applyTheme() {
	const resolved = resolveTheme();
	const isDark = resolved === "dark";
	document.body.setAttribute("data-bs-theme", resolved);
	const themeName = `ace/theme/${isDark ? "twilight" : "chrome"}`;
	for (const editor of [mdEditor, htmlEditor]) {
		if (editor) editor.setOption("theme", themeName);
	}
	const icon = document.getElementById("theme-icon");
	if (icon) {
		const map = {
			light: "fa-solid fa-sun",
			dark: "fa-solid fa-moon",
			auto: "fa-solid fa-circle-half-stroke",
		};
		icon.className = map[themeMode];
	}
	updatePreview();
}

function cycleTheme() {
	themeMode =
		themeMode === "auto" ? "light" : themeMode === "light" ? "dark" : "auto";
	applyTheme();
	schedulePersist();
}

function clampPanePct(pct) {
	const panes = document.getElementById("panes");
	const total = panes.clientWidth;
	if (total <= 0) return pct;
	const minPct = (PANE_MIN_WIDTH / total) * 100;
	const maxPct = 100 - minPct;
	return Math.max(minPct, Math.min(maxPct, pct));
}

function setPaneWidthPct(pct, { persist = true } = {}) {
	const panes = document.getElementById("panes");
	const clamped = clampPanePct(pct);
	panes.style.setProperty("--md-pane-width", `${clamped}%`);
	mdEditor?.resize();
	htmlEditor?.resize();
	if (persist) {
		try {
			localStorage.setItem(STORAGE_KEY_PANE_WIDTH, String(clamped));
		} catch (_) {}
	}
}

function attachPaneResizer() {
	const handle = document.getElementById("pane-resizer");
	const panes = document.getElementById("panes");
	if (!handle || !panes) return;

	let pointerId = null;

	const onMove = (e) => {
		if (e.pointerId !== pointerId) return;
		const rect = panes.getBoundingClientRect();
		const pct = ((e.clientX - rect.left) / rect.width) * 100;
		setPaneWidthPct(pct, { persist: false });
	};

	const onUp = (e) => {
		if (e.pointerId !== pointerId) return;
		try {
			handle.releasePointerCapture(pointerId);
		} catch (_) {}
		pointerId = null;
		handle.classList.remove("dragging");
		document.body.classList.remove("resizing-panes");
		const current = panes.style.getPropertyValue("--md-pane-width");
		const pct = parseFloat(current);
		if (!Number.isNaN(pct)) setPaneWidthPct(pct);
	};

	handle.addEventListener("pointerdown", (e) => {
		if (e.button !== 0) return;
		pointerId = e.pointerId;
		handle.setPointerCapture(pointerId);
		handle.classList.add("dragging");
		document.body.classList.add("resizing-panes");
		e.preventDefault();
	});
	handle.addEventListener("pointermove", onMove);
	handle.addEventListener("pointerup", onUp);
	handle.addEventListener("pointercancel", onUp);

	handle.addEventListener("dblclick", () => setPaneWidthPct(50));

	handle.addEventListener("keydown", (e) => {
		if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
		e.preventDefault();
		const current = parseFloat(
			panes.style.getPropertyValue("--md-pane-width") || "50",
		);
		const step = e.shiftKey ? 5 : 1;
		setPaneWidthPct(current + (e.key === "ArrowLeft" ? -step : step));
	});

	window.addEventListener("resize", () => {
		const current = parseFloat(
			panes.style.getPropertyValue("--md-pane-width") || "50",
		);
		setPaneWidthPct(current, { persist: false });
	});
}

function restorePaneWidth() {
	const stored = parseFloat(localStorage.getItem(STORAGE_KEY_PANE_WIDTH));
	const pct = Number.isFinite(stored) ? stored : 50;
	setPaneWidthPct(pct, { persist: false });
}

function setMobilePane(pane) {
	const panes = document.getElementById("panes");
	panes.classList.remove("show-markdown", "show-html");
	panes.classList.add(`show-${pane}`);
	for (const btn of document.querySelectorAll("#mobile-tabs .nav-link")) {
		btn.classList.toggle("active", btn.dataset.mobilePane === pane);
	}
	try {
		localStorage.setItem(STORAGE_KEYS.mobilePane, pane);
	} catch (_) {}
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
			history.replaceState(
				null,
				"",
				window.location.pathname + window.location.search,
			);
			return;
		} catch (e) {
			console.error("Failed to load share state:", e);
		}
	}

	try {
		const storedOpts = JSON.parse(localStorage.getItem(STORAGE_KEYS.options));
		if (storedOpts) setOptions(storedOpts);
	} catch (_) {}
	rebuildConverters();

	const storedLastEdited = localStorage.getItem(STORAGE_KEYS.lastEdited);
	const storedMd = localStorage.getItem(STORAGE_KEYS.markdown);
	const storedHtml = localStorage.getItem(STORAGE_KEYS.html);

	if (storedMd != null || storedHtml != null) {
		lastEdited = storedLastEdited === "html" ? "html" : "markdown";
		if (lastEdited === "html" && storedHtml != null) {
			htmlEditor.getSession().setValue(storedHtml);
		} else if (storedMd != null) {
			mdEditor.getSession().setValue(storedMd);
		}
	} else {
		lastEdited = "markdown";
	}
}

function isMacLike() {
	return /(Mac|iPhone|iPad)/i.test(navigator.platform || navigator.userAgent);
}

function attachKeyboardShortcuts() {
	const mod = isMacLike() ? "metaKey" : "ctrlKey";
	window.addEventListener("keydown", (e) => {
		if (!e[mod]) return;
		const key = e.key.toLowerCase();
		if (e.shiftKey && key === "v") {
			e.preventDefault();
			pasteRichTextFromClipboard();
		} else if (e.shiftKey && key === "l") {
			e.preventDefault();
			const link = document.getElementById("sharing-link").href;
			if (link) copyText(link, document.getElementById("copy-link"));
		} else if (!e.shiftKey && key === "s") {
			e.preventDefault();
			const target = lastEdited === "html" ? "html" : "markdown";
			triggerDownload(target);
		}
	});
}

function triggerDownload(target) {
	if (target === "html") {
		downloadAs(
			"document.html",
			"text/html;charset=utf-8",
			htmlEditor.getSession().getValue(),
		);
	} else {
		downloadAs(
			"document.md",
			"text/markdown;charset=utf-8",
			mdEditor.getSession().getValue(),
		);
	}
}

// --- Synchronized scrolling (landmark-anchored) ---
//
// The two panes hold the same document in two serializations of differing
// length, so a proportional scrollTop sync is meaningless. Instead we match
// shared landmarks — headings — between the buffers and piecewise-linearly
// interpolate scroll position between consecutive anchor pairs. The right pane
// may be the HTML source editor or the rendered preview iframe; the Markdown
// side is always document rows, the other side rows or pixel offsets.

let anchorCache = null;

function invalidateAnchors() {
	anchorCache = null;
}

function normalizeHeadingKey(text) {
	return text
		.replace(/<[^>]+>/g, " ")
		.replace(/&[a-z#0-9]+;/gi, " ")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, " ")
		.trim();
}

function extractMarkdownHeadings(text) {
	const lines = text.split("\n");
	const heads = [];
	let inFence = false;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		if (/^\s*(```|~~~)/.test(line)) {
			inFence = !inFence;
			continue;
		}
		if (inFence) continue;
		const atx = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
		if (atx) {
			heads.push({ line: i, key: normalizeHeadingKey(atx[1]) });
			continue;
		}
		// Setext heading: a non-blank line followed by an underline of = or -.
		if (
			i > 0 &&
			/^\s{0,3}(=+|-+)\s*$/.test(line) &&
			lines[i - 1].trim() !== "" &&
			!/^\s{0,3}#/.test(lines[i - 1])
		) {
			heads.push({ line: i - 1, key: normalizeHeadingKey(lines[i - 1]) });
		}
	}
	return heads;
}

function extractHtmlHeadings(text) {
	const heads = [];
	const re = /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi;
	for (const m of text.matchAll(re)) {
		const line = text.slice(0, m.index).split("\n").length - 1;
		heads.push({ line, key: normalizeHeadingKey(m[2]) });
	}
	return heads;
}

// Greedy in-order match with a small lookahead, so transient divergence
// (mid-edit, before the debounced reconvert lands) resyncs instead of
// pairing every heading off by one.
function matchHeadings(mdHeads, htmlHeads) {
	const pairs = [];
	const LOOKAHEAD = 6;
	let i = 0;
	let j = 0;
	while (i < mdHeads.length && j < htmlHeads.length) {
		const mk = mdHeads[i].key;
		const hk = htmlHeads[j].key;
		if (mk !== "" && mk === hk) {
			pairs.push({ a: mdHeads[i], b: htmlHeads[j] });
			i++;
			j++;
			continue;
		}
		let jHit = -1;
		for (
			let k = j + 1;
			k < Math.min(htmlHeads.length, j + 1 + LOOKAHEAD);
			k++
		) {
			if (mk !== "" && htmlHeads[k].key === mk) {
				jHit = k;
				break;
			}
		}
		let iHit = -1;
		for (let k = i + 1; k < Math.min(mdHeads.length, i + 1 + LOOKAHEAD); k++) {
			if (hk !== "" && mdHeads[k].key === hk) {
				iHit = k;
				break;
			}
		}
		if (jHit !== -1 && (iHit === -1 || jHit - j <= iHit - i)) {
			j = jHit;
		} else if (iHit !== -1) {
			i = iHit;
		} else {
			i++;
			j++;
		}
	}
	return pairs;
}

// Builds a strictly-increasing anchor list out of matched heading pairs,
// bracketed by a (0, 0) head and an end anchor. `read` extracts the
// coordinate (a document row, or a pixel offset) from each heading object.
function buildAnchors(
	mdHeads,
	otherHeads,
	otherKey,
	readOther,
	mdEnd,
	otherEnd,
) {
	const anchors = [{ md: 0, [otherKey]: 0 }];
	for (const { a, b } of matchHeadings(mdHeads, otherHeads)) {
		const prev = anchors[anchors.length - 1];
		const other = readOther(b);
		if (a.line > prev.md && other > prev[otherKey]) {
			anchors.push({ md: a.line, [otherKey]: other });
		}
	}
	const tail = anchors[anchors.length - 1];
	if (mdEnd > tail.md && otherEnd > tail[otherKey]) {
		anchors.push({ md: mdEnd, [otherKey]: otherEnd });
	}
	if (anchors.length < 2) {
		anchors.push({ md: tail.md + 1, [otherKey]: tail[otherKey] + 1 });
	}
	return anchors;
}

// Editor↔editor anchor pairs: document rows, bracketed by (0, 0) and
// (lastRow, lastRow). Cached; invalidated on either pane's edit.
function getScrollAnchors() {
	if (anchorCache) return anchorCache;
	const mdHeads = extractMarkdownHeadings(mdEditor.getSession().getValue());
	const htmlHeads = extractHtmlHeadings(htmlEditor.getSession().getValue());
	anchorCache = buildAnchors(
		mdHeads,
		htmlHeads,
		"html",
		(h) => h.line,
		mdEditor.getSession().getLength() - 1,
		htmlEditor.getSession().getLength() - 1,
	);
	return anchorCache;
}

// Markdown↔preview anchor pairs: a document row on the Markdown side, an
// absolute pixel offset on the preview side. Recomputed each call — the
// preview reflows on resize/reload, so a cache would go stale silently.
function getPreviewAnchors() {
	const iframe = document.getElementById("html-preview");
	const win = iframe.contentWindow;
	const doc = iframe.contentDocument;
	if (!win || !doc?.body) return null;
	const mdHeads = extractMarkdownHeadings(mdEditor.getSession().getValue());
	const previewHeads = [];
	for (const el of doc.querySelectorAll("h1,h2,h3,h4,h5,h6")) {
		previewHeads.push({
			y: el.getBoundingClientRect().top + win.scrollY,
			key: normalizeHeadingKey(el.textContent),
		});
	}
	const maxY = Math.max(0, doc.documentElement.scrollHeight - win.innerHeight);
	return buildAnchors(
		mdHeads,
		previewHeads,
		"y",
		(h) => h.y,
		mdEditor.getSession().getLength() - 1,
		maxY,
	);
}

// Piecewise-linear map of `value` from one anchor coordinate to the other.
function interpolateAnchors(anchors, value, fromKey, toKey) {
	let i = 0;
	while (i < anchors.length - 2 && anchors[i + 1][fromKey] <= value) i++;
	const a = anchors[i];
	const b = anchors[i + 1];
	const span = b[fromKey] - a[fromKey];
	const t = span > 0 ? (value - a[fromKey]) / span : 0;
	return a[toKey] + t * (b[toKey] - a[toKey]);
}

// Keep ignoring the follower's scroll echoes until the render settles. The
// generation id releases the follower two frames after the *last* drive, not
// the first, so continuous scrolling does not prematurely re-arm sync.
function scheduleFollowerRelease() {
	const id = ++scrollSyncReleaseId;
	requestAnimationFrame(() => {
		requestAnimationFrame(() => {
			if (id === scrollSyncReleaseId) scrollSyncFollower = null;
		});
	});
}

// Fractional document row currently at the top of the viewport. Goes through
// screen rows so soft-wrapped lines are accounted for.
function scrollTopToDocRow(editor) {
	const session = editor.getSession();
	const lineHeight = editor.renderer.lineHeight;
	const screenRow = session.getScrollTop() / lineHeight;
	const base = Math.floor(screenRow);
	const frac = screenRow - base;
	const r0 = session.screenToDocumentPosition(base, 0).row;
	const r1 = session.screenToDocumentPosition(base + 1, 0).row;
	return r0 + frac * (r1 - r0);
}

function docRowToScrollTop(editor, docRow) {
	const session = editor.getSession();
	const lineHeight = editor.renderer.lineHeight;
	const base = Math.floor(docRow);
	const frac = docRow - base;
	const s0 = session.documentToScreenRow(base, 0);
	const s1 = session.documentToScreenRow(base + 1, 0);
	return (s0 + frac * (s1 - s0)) * lineHeight;
}

// Editor↔editor sync. `from`/`to` are ACE editors. The follower's own scroll
// events (the setScrollTop echo and the clamp ACE emits a frame later when the
// follower is the shorter pane) are ignored, so the pane the user is scrolling
// stays the master and reaches its end.
function syncScroll(from, to) {
	if (!scrollSyncEnabled || from === scrollSyncFollower) return;
	if (!from.renderer.lineHeight || !to.renderer.lineHeight) return;
	const fromKey = from === mdEditor ? "md" : "html";
	const toKey = fromKey === "md" ? "html" : "md";
	const dstRow = interpolateAnchors(
		getScrollAnchors(),
		scrollTopToDocRow(from),
		fromKey,
		toKey,
	);
	const y = Math.max(0, docRowToScrollTop(to, dstRow));
	// Threshold damps the residual feedback from the non-invertible mapping.
	if (Math.abs(y - to.getSession().getScrollTop()) < 2) return;
	scrollSyncFollower = to;
	to.getSession().setScrollTop(y);
	scheduleFollowerRelease();
}

// Markdown editor → preview iframe.
function syncMdToPreview() {
	if (!scrollSyncEnabled || mdEditor === scrollSyncFollower) return;
	if (!mdEditor.renderer.lineHeight) return;
	const iframe = document.getElementById("html-preview");
	const win = iframe.contentWindow;
	if (!win) return;
	const anchors = getPreviewAnchors();
	if (!anchors) return;
	const y = Math.max(
		0,
		interpolateAnchors(anchors, scrollTopToDocRow(mdEditor), "md", "y"),
	);
	if (Math.abs(y - win.scrollY) < 2) return;
	scrollSyncFollower = iframe;
	win.scrollTo(0, y);
	scheduleFollowerRelease();
}

// Preview iframe → Markdown editor.
function syncPreviewToMd() {
	if (!scrollSyncEnabled) return;
	const iframe = document.getElementById("html-preview");
	if (iframe === scrollSyncFollower || !mdEditor.renderer.lineHeight) return;
	const win = iframe.contentWindow;
	if (!win) return;
	const anchors = getPreviewAnchors();
	if (!anchors) return;
	const dstRow = interpolateAnchors(anchors, win.scrollY, "y", "md");
	const y = Math.max(0, docRowToScrollTop(mdEditor, dstRow));
	if (Math.abs(y - mdEditor.getSession().getScrollTop()) < 2) return;
	scrollSyncFollower = mdEditor;
	mdEditor.getSession().setScrollTop(y);
	scheduleFollowerRelease();
}

function setupScrollSync() {
	mdEditor.getSession().on("changeScrollTop", () => {
		if (htmlView === "preview") syncMdToPreview();
		else syncScroll(mdEditor, htmlEditor);
	});
	htmlEditor.getSession().on("changeScrollTop", () => {
		if (htmlView !== "preview") syncScroll(htmlEditor, mdEditor);
	});
	mdEditor.getSession().on("change", invalidateAnchors);
	htmlEditor.getSession().on("change", invalidateAnchors);

	// The preview iframe reloads its document on every srcdoc update, so its
	// scroll listener must be (re)attached on each load.
	const iframe = document.getElementById("html-preview");
	iframe.addEventListener("load", () => {
		const win = iframe.contentWindow;
		if (!win) return;
		win.addEventListener(
			"scroll",
			() => {
				if (htmlView === "preview") syncPreviewToMd();
			},
			{ passive: true },
		);
		if (htmlView === "preview" && scrollSyncEnabled) {
			requestAnimationFrame(syncMdToPreview);
		}
	});
}

function applyScrollSyncButton() {
	const btn = document.getElementById("scroll-sync-toggle");
	if (!btn) return;
	btn.classList.toggle("active", scrollSyncEnabled);
	btn.setAttribute("aria-pressed", String(scrollSyncEnabled));
}

function toggleScrollSync() {
	scrollSyncEnabled = !scrollSyncEnabled;
	applyScrollSyncButton();
	schedulePersist();
	if (!scrollSyncEnabled) return;
	if (htmlView === "preview") {
		syncMdToPreview();
	} else {
		const from = htmlEditor.isFocused() ? htmlEditor : mdEditor;
		syncScroll(from, from === mdEditor ? htmlEditor : mdEditor);
	}
}

function main() {
	mdEditor = window.ace.edit("markdown");
	mdEditor.setOptions({ mode: "ace/mode/markdown" });
	htmlEditor = window.ace.edit("html");
	htmlEditor.setOptions({ mode: "ace/mode/html" });

	const storedTheme = localStorage.getItem(STORAGE_KEYS.theme);
	if (
		storedTheme === "light" ||
		storedTheme === "dark" ||
		storedTheme === "auto"
	) {
		themeMode = storedTheme;
	}
	const darkModeQuery = window.matchMedia("(prefers-color-scheme: dark)");
	applyTheme();
	darkModeQuery.addEventListener("change", () => {
		if (themeMode === "auto") applyTheme();
	});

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

	const storedView = localStorage.getItem(STORAGE_KEYS.htmlView);
	if (storedView === "preview") setHtmlView("preview");

	const storedPane = localStorage.getItem(STORAGE_KEYS.mobilePane);
	setMobilePane(storedPane === "html" ? "html" : "markdown");

	mdEditor.getSession().on("change", () => {
		if (suppressChangeHandler) return;
		lastEdited = "markdown";
		updateEmptyStates();
		debouncedFromMd();
	});
	htmlEditor.getSession().on("change", () => {
		if (suppressChangeHandler) return;
		lastEdited = "html";
		updateEmptyStates();
		debouncedFromHtml();
	});

	if (localStorage.getItem(STORAGE_KEYS.scrollSync) === "0") {
		scrollSyncEnabled = false;
	}
	applyScrollSyncButton();
	setupScrollSync();

	attachHtmlRichPasteHandler(htmlEditor);

	for (const id of Object.values(OPTION_ID_MAP)) {
		document.getElementById(id).addEventListener("change", () => {
			rebuildConverters();
			reconvertFromLastEdited();
		});
	}

	document
		.getElementById("paste-rich")
		.addEventListener("click", pasteRichTextFromClipboard);

	document
		.getElementById("empty-paste-md")
		.addEventListener("click", pastePlainTextToMd);
	document
		.getElementById("empty-paste-html")
		.addEventListener("click", pasteRichTextFromClipboard);
	document
		.getElementById("empty-try-sample")
		.addEventListener("click", loadSample);

	for (const overlay of document.querySelectorAll(".empty-state")) {
		overlay.addEventListener("keydown", (e) => {
			if (e.key !== "Escape") return;
			e.preventDefault();
			const pane = overlay.dataset.pane;
			const editor = pane === "html" ? htmlEditor : mdEditor;
			overlay.hidden = true;
			editor.focus();
		});
	}

	document.getElementById("regen-from-md").addEventListener("click", () => {
		lastEdited = "markdown";
		renderMarkdownToHtml();
	});

	document.getElementById("regen-from-html").addEventListener("click", () => {
		lastEdited = "html";
		renderHtmlToMarkdown();
	});

	document.getElementById("clear").addEventListener("click", () => {
		debouncedFromMd.cancel();
		debouncedFromHtml.cancel();
		suppressChangeHandler = true;
		mdEditor.getSession().setValue("", -1);
		htmlEditor.getSession().setValue("", -1);
		suppressChangeHandler = false;
		lastEdited = "markdown";
		updatePreview();
		schedulePersist();
		updateSharingLink();
		updateEmptyStates();
	});

	document.getElementById("copy-link").addEventListener("click", (e) => {
		const link = document.getElementById("sharing-link").href;
		if (!link) return;
		copyText(link, e.currentTarget);
	});

	document.getElementById("theme-toggle").addEventListener("click", cycleTheme);

	document
		.getElementById("scroll-sync-toggle")
		.addEventListener("click", toggleScrollSync);

	document
		.getElementById("view-html-source")
		.addEventListener("click", () => setHtmlView("source"));
	document
		.getElementById("view-html-preview")
		.addEventListener("click", () => setHtmlView("preview"));

	for (const btn of document.querySelectorAll(".copy-btn")) {
		btn.addEventListener("click", () => {
			const target = btn.dataset.target;
			const editor = target === "markdown" ? mdEditor : htmlEditor;
			copyText(editor.getSession().getValue(), btn);
		});
	}

	for (const btn of document.querySelectorAll(".download-btn")) {
		btn.addEventListener("click", () => triggerDownload(btn.dataset.target));
	}

	for (const btn of document.querySelectorAll("#mobile-tabs .nav-link")) {
		btn.addEventListener("click", () => setMobilePane(btn.dataset.mobilePane));
	}

	attachKeyboardShortcuts();
	attachPaneResizer();
	restorePaneWidth();

	window.addEventListener("beforeunload", () => {
		schedulePersist.flush();
	});

	reconvertFromLastEdited();
	updateEmptyStates();
}

main();
