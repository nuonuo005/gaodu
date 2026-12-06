English | [简体中文](README.zh-CN.md)

# X-W · 稿渡 for Obsidian

Requires Obsidian desktop 1.11.4 or later. Unpack the preview archive into the vault's `.obsidian/plugins/` directory and enable `nuo-draft-workbench`. Preserve the plugin directory's `data.json` on updates. The original Kaitox plugin uses a separate installation directory and settings.

## WeChat Official Accounts

1. Set the account's AppID and select the AppSecret in the Obsidian secret manager. The account needs draft and material permissions and the public outgoing IP on its allowlist. Use the draft count button to check the connection.
2. Switch the sidebar to WeChat. Layout Rules offers Long Read, Tutorial, Product Review, and Briefing presets, independent of the color palette. Adjust typography, numbering, captions and table rendering as needed. Cover sources include the permanent image library, a local file, and the note's `cover:` property. The dialog uses `title:`, `author:`, and `digest:` as editable defaults.
3. Articles can include images, code, tables, top-level Mermaid, and LaTeX. Formulas are converted to images locally. Large PNG and JPEG files are reduced, and static WebP is converted to PNG. GIF bytes are preserved, subject to a 1 MiB cap for body images and a 2 MiB cap for covers. Reopen the draft in WeChat to check animation and layout.
4. Send again from the same note to update its linked draft. If a first send has an uncertain result, review the WeChat draft box before resetting the local association and trying again.

## AI and saved editions

Configure a Chat Completions compatible endpoint, model, and secret key in the WeChat AI settings. A loopback endpoint can omit the key. Confirm explicitly to submit the title and relevant prose to the configured service.

- AI polish gives an original/revised comparison. AI layout chooses a theme and highlights existing paragraphs.
- Save the current WeChat edition to reuse its prose and layout. A changed source note requires review before applying the saved edition. Editions are stored in the plugin data for the current vault.
- Set the current layout as the default to reuse its colors and typography across articles. A titled standalone image displays a caption. Obsidian callouts are formatted as notes. The default table mode converts tables with at least four columns to cards.
- Check image and layout retention after pasting rich text into WeChat. Review and publish from the WeChat website.

## X Articles

Switch the sidebar to X Articles, send a note to the local relay, and let the [browser extension](../extension/README.md) upload it. A compatible relay can be started from a built checkout with `node packages/cli/dist/kaitox.js relay --daemon`.

[Preview checklist](../../docs/preview-review.md) · [WeChat layout rules and references](../../docs/wechat-layout.md) · [Attribution](../../ATTRIBUTION.md)
