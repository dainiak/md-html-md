# md-html-md — Markdown ⇄ HTML in your browser

A sleek standalone playground for converting between Markdown and HTML, both ways, live.

Paste rich text from anywhere — Word, Notion, a webpage — and get clean Markdown instantly. Edit either pane and watch the other update.

Powered by [markdown-it](https://github.com/markdown-it/markdown-it) and [turndown](https://github.com/mixmark-io/turndown), with [ACE Editor](https://github.com/ajaxorg/ace) for the editing surface.

## Develop

```bash
yarn install        # or: npm install
yarn dev            # http://localhost:5173
yarn build          # static output in dist/
yarn test:unit      # vitest
yarn test           # playwright (end-to-end)
yarn lint           # biome
```
