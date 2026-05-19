export const DEFAULT_CLEANUP_OPTIONS = {
	stripWordJunk: true,
	removeImages: false,
	stripInlineStyles: false,
	stripClassId: false,
	dropEmptyParagraphs: true,
};

export const CLEANUP_OPTION_KEYS = Object.keys(DEFAULT_CLEANUP_OPTIONS);

const URL_ATTRS = ["href", "src", "xlink:href", "formaction", "action"];
const DANGEROUS_URL = /^\s*(?:javascript|vbscript|data):/i;
const SAFE_DATA_URL = /^\s*data:image\/(?:png|jpe?g|gif|webp|svg\+xml);/i;

export function sanitizeHtml(html, opts, deps = {}) {
	const Parser =
		deps.DOMParser || (typeof window !== "undefined" ? window.DOMParser : null);
	if (!Parser || !html) return html;

	const doc = new Parser().parseFromString(html, "text/html");

	stripActiveContent(doc);

	if (opts.stripWordJunk) stripWordJunk(doc);
	if (opts.removeImages) removeImages(doc);
	if (opts.stripInlineStyles) stripInlineStyles(doc);
	if (opts.stripClassId) stripClassId(doc);
	if (opts.dropEmptyParagraphs) dropEmptyParagraphs(doc);

	return doc.body ? doc.body.innerHTML : html;
}

function allElements(root) {
	return Array.from(root.getElementsByTagName("*"));
}

function stripActiveContent(doc) {
	for (const el of doc.querySelectorAll("script,noscript,object,embed")) {
		el.remove();
	}
	for (const el of allElements(doc)) {
		for (const attr of Array.from(el.attributes)) {
			const name = attr.name.toLowerCase();
			if (name.startsWith("on")) {
				el.removeAttribute(attr.name);
				continue;
			}
			if (URL_ATTRS.includes(name)) {
				const value = attr.value || "";
				if (DANGEROUS_URL.test(value) && !SAFE_DATA_URL.test(value)) {
					el.removeAttribute(attr.name);
				}
			}
		}
	}
}

function stripWordJunk(doc) {
	const walker = doc.createTreeWalker(doc, NodeFilter.SHOW_COMMENT);
	const comments = [];
	for (let n = walker.nextNode(); n; n = walker.nextNode()) comments.push(n);
	for (const c of comments) c.remove();

	for (const el of allElements(doc)) {
		if (el.tagName.includes(":")) el.remove();
	}

	for (const link of doc.querySelectorAll("link")) {
		const rel = (link.getAttribute("rel") || "").toLowerCase();
		if (
			rel === "file-list" ||
			rel === "themedata" ||
			rel === "colorschememapping"
		) {
			link.remove();
		}
	}
	for (const style of doc.querySelectorAll("style")) {
		if ((style.textContent || "").includes("mso-")) style.remove();
	}
	for (const meta of doc.querySelectorAll("meta")) {
		const name = (meta.getAttribute("name") || "").toLowerCase();
		if (name === "progid" || name === "generator" || name === "originator") {
			meta.remove();
		}
	}

	for (const el of allElements(doc)) {
		const cls = el.getAttribute("class");
		if (cls) {
			const kept = cls.split(/\s+/).filter((c) => c && !/^Mso/i.test(c));
			if (kept.length) el.setAttribute("class", kept.join(" "));
			else el.removeAttribute("class");
		}
		const style = el.getAttribute("style");
		if (style) {
			const kept = style
				.split(";")
				.map((s) => s.trim())
				.filter((s) => s && !/^mso-/i.test(s) && !/^tab-stops\b/i.test(s))
				.join("; ");
			if (kept) el.setAttribute("style", kept);
			else el.removeAttribute("style");
		}
		for (const attr of Array.from(el.attributes)) {
			const n = attr.name;
			if (
				n.startsWith("xmlns:") ||
				n === "xmlns" ||
				n.startsWith("o:") ||
				n.startsWith("w:") ||
				n.startsWith("m:")
			) {
				el.removeAttribute(n);
			}
		}
	}
}

function removeImages(doc) {
	for (const tag of ["img", "picture", "svg"]) {
		for (const el of doc.querySelectorAll(tag)) el.remove();
	}
	for (const fig of doc.querySelectorAll("figure")) {
		if (
			!fig.textContent?.trim() &&
			!fig.querySelector("img,picture,svg,video,audio")
		) {
			fig.remove();
		}
	}
}

function stripInlineStyles(doc) {
	for (const el of allElements(doc)) el.removeAttribute("style");
}

function stripClassId(doc) {
	for (const el of allElements(doc)) {
		el.removeAttribute("class");
		el.removeAttribute("id");
	}
}

function dropEmptyParagraphs(doc) {
	let removed = true;
	while (removed) {
		removed = false;
		for (const p of doc.querySelectorAll("p")) {
			if (isEmpty(p)) {
				p.remove();
				removed = true;
			}
		}
	}
}

function isEmpty(el) {
	if (el.querySelector("img,picture,svg,video,audio,iframe,input,br"))
		return false;
	const text = (el.textContent || "").replace(/ /g, "").trim();
	return text === "";
}
