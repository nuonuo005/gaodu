English | [简体中文](wechat-layout.zh-CN.md)

# WeChat layout rules

Article presets choose structure while palettes choose colors. Long Read adds whitespace, Tutorial numbers sections and labels code, Product Review uses colored section headings, and Briefing increases density. Presets and individual adjustments can be saved as the default or alongside a single draft edition.

Open **WeChat Official Account → Layout Settings** to choose a preset, palette or font size and see it applied to the current note immediately. Switch between phone and wide previews any time. Use the footer to copy the article or send it to the draft box. The folder button opens draft and cover controls for choosing a local cover and saving or loading a local draft edition.

**Phone** uses a frame adapted from WeChat Converter with a separately scrolling article. **Paper Blue** uses a warm paper background, serif body text and blue accents. With captions enabled it uses an explicit image title or an immediately following italic caption, then falls back to the image description.

Give the layout a name under **My Layouts** to reuse its preset, palette and formatting across notes. With an AI provider configured, generate a suggestion and compare the rendered current and suggested versions before applying it.

**Linked Scrolling** follows source lines between the Obsidian editor and the preview. Switching between phone and wide previews keeps the current reading position. Chrome's **Compare Source** links the queued Markdown snapshot with the rendered X article.

## How AI participates

The model uses chapter and paragraph content to suggest a preset, palette, chapter treatments and paragraph emphasis. X-W sends each paragraph with its chapter ID, validates the returned references, and renders the original Markdown. The author can supply a short layout brief or keep the current palette. WeChat Converter validates model output and fills gaps from rules. Typst also separates content structure from style. [Reference layout code](https://github.com/DavidLam-oss/obsidian-wechat-converter/blob/33d8ff21ee1aecccd728411721f1f1535234a1e9/services/ai-layout/layout-normalization.js#L340) · [Typst styling](https://typst.app/docs/reference/styling/)

Under **Chapter Layouts**, assign styles to steps, cases or conclusions, or apply the built-in rules for recognizable chapters. AI can propose the same styles using chapter identifiers. This preserves the source blocks and their order. Save the article edition to keep its chapter selections. Reusable layouts store the general formatting.

## WeChat export

Body elements carry typography, colors and spacing inline. Matching titles stay in the article title field, callouts become labeled blocks, and tables with at least four columns become cards by default. The same renderer and WeChat Converter compatibility rules apply to preview, clipboard and draft submission in Obsidian. The rules clean ASCII whitespace around soft breaks and use hanging indents for unordered and nested lists. Check the result in WeChat's mobile preview because the editor may filter styles.

References include [Doocs WeChat Markdown editor](https://github.com/doocs/md), [Wenyan](https://github.com/caol64/wenyan), [Wechat Converter's safe style rules](https://github.com/DavidLam-oss/obsidian-wechat-converter/blob/317a083e22b1fc5b35a0105f44fa0ad19bc945ac/ai-layout-skills/_shared/assets/wechat-safe-style-primitives.json), and the local dbs-wechat-html compatibility guidance. See the [attribution](../ATTRIBUTION.md) for the directly adapted compatibility code.
