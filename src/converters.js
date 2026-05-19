export const DEFAULT_OPTIONS = {
	html: true,
	linkify: true,
	typographer: true,
	breaks: false,
	headingStyle: "atx",
	bulletListMarker: "-",
	codeBlockStyle: "fenced",
	emDelimiter: "_",
};

export const OPTION_KEYS = Object.keys(DEFAULT_OPTIONS);

export function buildConverters(options, deps) {
	const { markdownit, TurndownService, gfm } = deps;
	const opts = { ...DEFAULT_OPTIONS, ...options };

	const mdRenderer = markdownit({
		html: opts.html,
		linkify: opts.linkify,
		typographer: opts.typographer,
		breaks: opts.breaks,
		xhtmlOut: false,
		langPrefix: "language-",
		quotes: "“”‘’",
	});

	const turndownService = new TurndownService({
		headingStyle: opts.headingStyle,
		bulletListMarker: opts.bulletListMarker,
		codeBlockStyle: opts.codeBlockStyle,
		emDelimiter: opts.emDelimiter,
		strongDelimiter: "**",
		linkStyle: "inlined",
	});

	if (gfm) {
		turndownService.use(gfm);
	}

	return { mdRenderer, turndownService };
}
