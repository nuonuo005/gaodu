<p align="center">
  <img src="branding/gaodu-logo.png" width="96" alt="Gaodu · X-W Logo" />
</p>

<h1 align="center">X-W · 稿渡 (Gaodu)</h1>

<p align="center">
  <strong>Write once in Obsidian. Craft &amp; publish natively to WeChat Official Accounts and X Articles.</strong>
</p>

<p align="center">
  English | <a href="README.zh-CN.md">简体中文</a>
</p>

---

## About the Author

Hi, I'm **Nuonuo (诺诺)** — an independent creator, long-form writer, and daily Obsidian user publishing across both **WeChat Official Accounts (微信公众号)** and **X Articles**.

Like many Markdown writers, I kept hitting the same friction: writing in Obsidian feels calm and fast, yet turning a finished note into a clean WeChat article or an X Article meant wrestling with broken formatting, copy-paste editors, missing images, wide tables exploding on mobile, or AI tools that quietly rewrote my voice into robotic clichés.

So I built **X-W · 稿渡** (*"ferrying drafts across platforms"*): a dual-channel writing and publishing workbench that keeps Obsidian as your single source of truth, adapts cleanly to the completely different design rules of WeChat and X, and puts taste and control back in the writer's hands.

---

## What X-W · 稿渡 Does

| Channel | Core Workflow |
| --- | --- |
| **WeChat Official Accounts (微信公众号)** | Live iOS phone &amp; wide preview, V4 Crafted Layout Studio, reusable custom format presets, 3-in-1 AI Editorial Suite (Review / Polish / Layout), auto LaTeX &amp; Mermaid rendering, rich-text copy, material library &amp; auto-generated covers, direct draft push &amp; update |
| **X Articles (X 长文)** | True WYSIWYG X Article preview, top-right live compatibility badge &amp; format cheat sheet, **in-article red highlighting** for unsupported blocks, one-click auto-compatibility cleanup before push (original note untouched), local relay + Chrome extension draft delivery |

---

## Key Features

### 1. WeChat Editorial Layout Studio (V4)
- **Rich Typography &amp; Mixed Fonts**: **10 curated font pairings** (modern sans, editorial serif, magazine mix, kaiti literary, sspai minimalist, geek monospace, etc.), **6 numbering fonts**, **6 chapter numbering styles** (`01 /`, `[01]`, solid badge, Chinese numerals, magazine watermark), plus **custom local font-family overrides**.
- **Themes &amp; Custom Brand Colors**: **8 built-in palettes** (Classic Green, Warm Journal, Tech Slate, Mono Brief, Paper Blue, SSPAI Red, Indigo Press, Vintage Ochre) + **custom brand hex color picker** that auto-derives harmonious tints and borders.
- **Magazine-Grade Visual Components**: **7 H2 heading styles** (including magazine double-rule, pill badge, accent underline), **4 H3 subheading styles**, **4 key-takeaway / quote card styles**, **4 divider styles**, fine-grained body/small-text sliders (`12–20px` / `11–14px`), and per-chapter layout orchestration.
- **Reusable Presets ("我的格式")**: Save, search, filter, rename, duplicate, and set default personal templates across notes.

### 2. Three-in-One AI Editorial Suite (OpenAI-Compatible)
Every AI tool exposes **selectable preset prompt templates + an always-visible editable system prompt** (saved per mode, resettable anytime), while enforcing strict JSON protocol and fact/number guards under the hood:
- **AI Review (AI 检阅)**: Proofreads without changing your writing voice — flags typos, missing words, punctuation mix-ups, redundant grammar, consistency issues, and compliance warnings with one-click selective fixes.
- **AI Polish (AI 润色)**: 3 intensity tiers (*Light / Smooth / Crisp*) with built-in **de-AI-fication rules** (forbids hollow report clichés and forced symmetry), word-level red/green inline diffs, per-paragraph checkboxes, and one-click **"Apply only this paragraph"**.
- **AI Layout (AI 排版)**: Returns structured visual parameters only — **never alters a single character of your text**. Features synchronized side-by-side preview, **"Jump to next highlight"**, interactive diff chips, and granular per-section / per-paragraph partial adoption.

### 3. Frictionless WeChat Draft Publishing &amp; Diagnostics
- **Fixes WeChat `40005` upload errors**: Automatic image magic-byte sniffing (converts disguised WebP/JPEG files &amp; sanitizes non-ASCII filenames before upload).
- **Publish even without a manual cover**: Pick from WeChat's material library, grab the first article image, or let Gaodu auto-generate a clean `900×383` (2.35:1) editorial title cover.
- **Built-in Connection Diagnostics**: One-click **WeChat API connection test**, **AI model connection test** (with latency &amp; error diagnostics), **public egress IP lookup** (with one-click Copy IP + automatic `40164` rejected-IP capture), and direct WeChat MP setup links.

### 4. Purpose-Built X Articles Compatibility &amp; Delivery
- **Centered WYSIWYG Preview + Top-Right Rule Popover**: Never clutters the reading canvas; click the top-right status badge anytime to review what X supports, degrades, or drops.
- **Direct Red In-Article Highlighting**: Automatically highlights unsupported or risky blocks right inside the preview (bare HTML / `<video>`, nested lists, `≥4`-column wide tables, LaTeX math, Obsidian Callouts `[!TIP]`, `==highlight==`, `[[wikilinks]]`, footnotes).
- **One-Click Auto-Compat Cleanup on Push**: Optionally flattens nested lists, cleans Callouts / highlights / wikilinks, preserves `☐ / ☑` task markers, and converts wide (or all) tables into clean bullet lists — **without touching your original Obsidian note**.

---

## Installation

### Option 1: Download Prebuilt Packages (Recommended)

Download the latest archives from **[GitHub Releases](https://github.com/nuonuo005/gaodu/releases/latest)**:

1. **Obsidian Plugin**: Download `gaodu-obsidian-0.8.1.zip`, extract `nuo-draft-workbench` into `<YourVault>/.obsidian/plugins/`, then enable **稿渡** under *Settings → Community plugins* (or install directly via Obsidian **BRAT** with this repo URL). Configure WeChat or AI credentials in plugin settings.
2. **Browser Extension (for X Articles)**: Download &amp; unzip `gaodu-browser-0.8.1.zip`, open `chrome://extensions`, enable **Developer mode**, and click **Load unpacked**.
3. **Local Relay (for X Articles)**: Start the local relay (`127.0.0.1:8765` by default) to bridge Obsidian and the Chrome extension.

### Option 2: Build from Source

Node.js 22+ is recommended. From the repository root:

```bash
npm ci
npm run test:all
npm run package:preview
```

Packaged archives are generated in `dist/preview/`:
- `gaodu-obsidian-0.8.1.zip` — Obsidian plugin package
- `gaodu-browser-0.8.1.zip` — Chrome extension package

Start the local X relay after building:

```bash
npm run relay
```

> **Tip**: Keep your existing Obsidian `data.json` when upgrading so saved layouts, prompts, and credentials stay intact.

---

## Network Usage &amp; Privacy

Gaodu (X-W) only makes network requests when you explicitly trigger the corresponding action, and contains no analytics or telemetry:

- **WeChat Official Account API (`api.weixin.qq.com`)**: Called only when you test your WeChat connection, browse materials, upload images, or push a draft using your own AppID/AppSecret.
- **OpenAI-Compatible AI API (user-configured endpoint)**: Called only when you run **AI Review**, **AI Polish**, **AI Layout**, or test your AI connection using your own API key.
- **Public Egress IP Lookup (`api.ipify.org` / fallback IP endpoints)**: Called when you click **Check Public IP** or test SSH in settings to help configure WeChat's IP whitelist.
- **Optional SSH mode**: For WeChat and SSH exit IP tests, the desktop plugin launches the system OpenSSH client with separate arguments and no command shell. It checks a selected key path with file metadata only. OpenSSH handles authentication. The plugin stores the path locally, not private key contents. [Setup guide](docs/wechat-ssh.zh-CN.md).
- **Clipboard**: Copy actions write the selected output (such as a title, article or IP address). The plugin does not read clipboard contents.
- **Local Relay (`http://127.0.0.1:8765`)**: Localhost-only bridge used when sending drafts to the Chrome extension for X Articles.

---

## Documentation &amp; Credits

[Preview Checklist](docs/preview-review.md) · [Layout &amp; Linked Scrolling](docs/wechat-layout.md) · [Attribution](ATTRIBUTION.md) · [MIT License](LICENSE)
