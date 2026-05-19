# md-html-md — Markdown ⇄ HTML in your browser

A static, client-side playground for converting between Markdown and HTML, both ways, live. No backend, no upload — everything runs in your browser.

Paste rich text from anywhere (Word, Notion, a webpage) and get clean Markdown instantly. Edit either pane and watch the other update.

Powered by [markdown-it](https://github.com/markdown-it/markdown-it), [turndown](https://github.com/mixmark-io/turndown) (+ [turndown-plugin-gfm](https://github.com/mixmark-io/turndown-plugin-gfm) for tables / strikethrough / task lists), and [ACE Editor](https://github.com/ajaxorg/ace).

## Features

- **Bidirectional live conversion** between Markdown and HTML with a 250 ms debounce.
- **Rendered preview** on the HTML side (sandboxed iframe).
- **Paste rich text** from the clipboard — strips Word/Office cruft on the way in.
- **Conversion options**: `linkify`, `typographer`, `breaks`, heading style, bullet marker, code-fence style, emphasis delimiter.
- **Cleanup options** (apply to HTML → Markdown output only): strip MSO junk, remove images, strip inline styles, strip class/id, drop empty paragraphs.
- **Security baseline**: always strips `<script>`, `on*=` event handlers, and `javascript:` / `vbscript:` / non-image `data:` URLs.
- **Permalink sharing** via gzip + base64url-encoded URL hash. Disabled automatically when content exceeds a safe URL length.
- **Download** the current Markdown or HTML as a file.
- **Theme toggle** (light / dark / auto), independent of the OS preference.
- **Mobile-friendly** with tabbed panes below the md breakpoint.

## Keyboard shortcuts

| Shortcut             | Action              |
| -------------------- | ------------------- |
| `Ctrl/⌘ + Shift + V` | Paste rich text     |
| `Ctrl/⌘ + Shift + L` | Copy permalink      |
| `Ctrl/⌘ + S`         | Download last-edited pane |

## Develop

```bash
npm install
npm run dev          # vite, http://localhost:5173
npm run build        # static output in dist/
npm run preview      # serve dist/
npm run test:unit    # vitest (converters)
npm test             # playwright e2e (auto-starts vite on :3737)
npm run lint         # biome
npm run format       # biome formatter
```

## Deploy

Built output (`dist/`) is a static bundle. The `vite.config.js` `base` is set to `/md-html-md/` for GitHub Pages.
