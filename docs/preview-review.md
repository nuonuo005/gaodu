English | [简体中文](preview-review.zh-CN.md)

# Preview review

Both apps use **稿渡 / X-W** by **诺诺**. The Obsidian installation ID is `nuo-draft-workbench`, which keeps existing settings available when updating. The Chrome extension uses the same logo.

1. Install both trial archives and check their display names and icons. Keep one X draft extension active at a time with a shared relay.
2. Use a sample note with pictures, inline and block formulas, GIF, and Mermaid. Scroll both the original and preview, switch widths in the middle of the article, copy it, and save and reload a themed edition.
3. With a configured WeChat account, pick a permanent material for the cover and create a draft. Reopen the draft to check the cover, body images, formulas, layout, and GIF animation. Edit one paragraph and test updating the same draft.
4. With a configured AI provider, check polish and layout independently. Inspect the suggestions before using one in a draft.
5. Test the X channel using the browser extension and your configured local relay.

Run `npm run package:preview` to prepare archives locally. The manually triggered **Build preview packages** GitHub workflow creates artifacts for review. Upstream npm and distribution workflows are limited to the upstream repository.
