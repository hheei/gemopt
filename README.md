# GemOpt — Improve UX and Performance for Gemini Web & NotebookLM

Eliminate streaming lag and memory bloat on **Google Gemini (`gemini.google.com`)** and **NotebookLM (`notebook.google.com`)**, while upgrading math rendering, partial formula copying, user message formatting, and composer ergonomics.

> Unofficial community extension. Not affiliated with Google.

---

## Installation

Choose either the Chrome extension or the auto-updating userscript:

### Option 1: Chrome Extension (Recommended)

1. Download the latest `gemopt-v*.zip` from [GitHub Releases](https://github.com/hheei/gemopt/releases) and unzip it (or clone this repository).
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode** in the top-right corner.
4. Click **Load unpacked** and select the extracted folder (or [`extension/`](./extension/) from a local clone).

> Click the toolbar icon at any time to toggle auto-folding on/off; the badge shows the number of currently folded turns.

### Option 2: Userscript (Desktop & iOS Safari Userscripts)

1. Install a userscript manager such as **Violentmonkey** / **Tampermonkey** (desktop) or **Userscripts** (iOS Safari).
2. Click the direct install link: [`userscript/gemopt.user.js` (Raw)](https://raw.githubusercontent.com/hheei/gemopt/main/userscript/gemopt.user.js).
3. Confirm installation in your userscript manager. `@updateURL` and `@downloadURL` are configured for automatic updates.

> On touch devices, press and drag along the right-side minimap to scrub and jump between turns, with an inline toggle button at the top of the minimap.

---

## Benchmarks

Measured on a real math-heavy Google Gemini conversation (**21 turns, 1,330 KaTeX formulas**) in Chrome on Apple Silicon macOS:

| Metric | Baseline (Native Gemini) | With GemOpt | Improvement |
| :--- | ---: | ---: | :--- |
| **Chat DOM nodes** (`#chat-history`) | 80,555 | 14,072 | **−82.5%** (1,252 off-screen formulas dehydrated) |
| **Active layout DOM nodes** (unfolded turns) | 80,555 | 7,504 | **−90.7%** (19 of 21 turns folded) |
| **Streaming HTML parse** (40 blocks, 167 KB) | 168.4 ms | 3.9 ms | **43.2× faster** ($O(N^2) \to O(N)$ incremental diff) |
| **KaTeX formula re-render** (100 unique formulas) | 8.6 ms | 2.1 ms | **4.1× faster** (LRU `cloneNode` cache) |

<details>
<summary>Methodology</summary>

- **DOM & layout nodes**: Counted inside `infinite-scroller.chat-history` with 19 off-screen turns folded and 1,252 off-screen formulas dehydrated vs. the exact node count of all 1,330 hydrated KaTeX subtrees.
- **Streaming HTML parse**: Replayed a 40-block (167 KB) response growing one block per chunk through `<template>` parsing + math selector scanning, comparing cumulative full-document re-parsing against incremental tail-block parsing.
- **KaTeX cache**: Timed 100 distinct formulas extracted from the conversation comparing cold KaTeX DOM tree creation (`__renderToDomTree` + `toNode`) against cached `cloneNode(true)` replay.

</details>

---

## Feature Matrix

### Core Capabilities

| Category | Feature | Description | Gemini | NotebookLM |
| :--- | :--- | :--- | :---: | :---: |
| **Streaming Performance** | KaTeX cache & error tolerance | LRU-caches rendered formulas during streaming and auto-repairs common double sub/superscript parse errors | ✅ | — |
| **Streaming Performance** | Incremental HTML & DOM diffing | Incrementally sanitizes/hydrates only changing trailing blocks, throttles heavy frames, and accelerates large pastes | ✅ | — |
| **Memory Optimization** | Sliding-window turn folding | Automatically collapses off-screen conversation turns while keeping a smooth preload margin | ✅ | ✅ |
| **Memory Optimization** | Long-response block folding | Collapses off-screen paragraphs and list items inside long individual responses | ✅ | ✅ |
| **Memory Optimization** | Off-screen math dehydration | Unloads KaTeX DOM trees inside folded turns and rehydrates them on scroll-back or print | ✅ | — |
| **Memory Optimization** | Automatic cleanup | Releases caches and observers on route change or idle | ✅ | ✅ |
| **Navigation** | Quick-jump turn minimap | Right-side minimap with hover/scrub previews, one-click jumping, and load-all history button | ✅ | ✅ |
| **Navigation** | Auto-expand on print | Automatically restores all folded turns and math before printing | ✅ | ✅ |
| **Layout & Math** | Wider reading layout & image centering | Expands narrow conversation columns (including NotebookLM Luminous UI) and centers narrow image cards | ✅ | ✅ |
| **Layout & Math** | KaTeX 0.19.0 & tag overlap fix | Fixes selection glitches and prevents `\tag{...}` equation numbers from overlapping long display formulas | ✅ | ✅ |
| **Layout & Math** | Partial formula copy fix | Selecting part of an equation copies only the selected sub-expression instead of forcing a full-formula copy, stripping zero-width spaces and fixing fraction order | ✅ | ✅ |
| **Layout & Math** | Unparsed NotebookLM math fallback | Renders unparsed `\[...\]` / `\(...\)` expressions in NotebookLM using the page's native KaTeX | — | ✅ |
| **Layout & Math** | User chat bubble Markdown & LaTeX | Automatically renders Markdown and LaTeX (`$...$`, `$$...$$`, `\[...\]`, `\(...\)`) inside sent user bubbles without affecting Edit or Copy | ✅ | ✅ |
| **Composer UX** | Live Markdown formatting | Applies real bold, italic, inline code, strikethrough, headings, blockquotes, and fenced code blocks in the Gemini composer while preserving raw Markdown on send | ✅ | — |
| **Composer UX** | Caret formula preview popover | Automatically shows a live KaTeX preview (with syntax error & unclosed delimiter hints) whenever the cursor enters a formula | ✅ | ✅ |

### Extension vs. Userscript

| Aspect | Chrome Extension (`gemopt-v*.zip`) | Userscript (`gemopt.user.js`) |
| :--- | :---: | :---: |
| **Toggle & status** | Toolbar icon click + folded-turn badge | Userscript manager menu command |
| **KaTeX engine** | Reuses page-native KaTeX (no bundled copy or CDN) | Reuses page-native KaTeX (no external CDN) |
| **Updates** | Re-download from GitHub Releases | Automatic via `@updateURL` / `@downloadURL` |
| **Supported hosts** | `gemini.google.com`, `notebook.google.com` | `gemini.google.com`, `notebook.google.com` |

---

## Configuration (Optional)

You can customize defaults in the `CONFIG` object at the top of [`extension/content.js`](./extension/content.js):

| Option | Default | Description |
| :--- | :--- | :--- |
| `contentMaxWidth` | `'1200px'` | Maximum width of conversation content (`'1000px'`, `'1400px'`, `'100%'`, etc.) |
| `contentSidePadding` | `'32px'` | Combined horizontal padding reserved around content |
| `userBubbleMaxWidth` | `'min(900px, 85%)'` | Maximum width of user prompt bubbles on Gemini |
| `inputMaxWidth` | `false` | Custom composer max width (`false` keeps native width) |
| `centerImages` | `true` | Center narrow large image cards inside responses |
| `keepTailTurns` | `1` | Number of trailing turns always kept unfolded |
| `preloadMargin` | `'900px 0px'` | IntersectionObserver preload margin above/below viewport |
| `streamContentVisibility` | `true` | Fold off-screen blocks inside long responses |
| `keepTailBlocks` | `6` | Number of trailing blocks kept unfolded in a long response |
| `incrementalStreamRender` | `true` | Enable incremental streaming & KaTeX caching |
| `dehydrateFoldedMath` | `true` | Dehydrate off-screen KaTeX DOM inside folded turns |
| `showNavBar` | `true` | Show the right-side quick-jump turn minimap |
| `renderNotebookMath` | `true` | Auto-render unparsed `\[...\]` / `\(...\)` math in NotebookLM |
| `virtualizeNotebook` | `true` | Enable sliding-window turn folding in NotebookLM |
| `fixPartialFormulaCopy` | `true` | Copy only the selected sub-expression when partially selecting a formula |
| `renderUserBubbleMarkdown` | `true` | Render Markdown and LaTeX inside sent user chat bubbles |
| `composerMathPopover` | `true` | Show a live KaTeX preview popover when the caret is inside a formula |
| `composerMarkdownFormat` | `true` | Apply live Markdown formatting inside the Gemini composer |

---

## Development

Requires Node.js (zero external npm dependencies):

```bash
npm run build   # Regenerate userscript/gemopt.user.js from extension/
npm run check   # Validate syntax, metadata limits, version sync, and userscript sync
npm run pack    # Build dist/gemopt-v<version>.zip
```

### Releasing

Tagging and pushing a version matching `extension/manifest.json` and `package.json` triggers [`.github/workflows/release.yml`](./.github/workflows/release.yml) to build and publish a GitHub Release automatically:

```bash
git tag v2.11.1
git push origin main v2.11.1
```

---

## Privacy

GemOpt runs 100% locally in your browser. It makes **zero** external network requests, loads **zero** remote scripts, and collects **zero** user data.

## License

[MIT](./LICENSE)
