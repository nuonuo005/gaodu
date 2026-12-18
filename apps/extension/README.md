English | [简体中文](README.zh-CN.md)

# X-W browser extension

The [X-W](../../README.md) Chrome extension uploads pending **X Article drafts** from a compatible local relay using the open X session. The draft preview can scroll in both directions with its queued Markdown snapshot.

## How it works

The extension is the publishing end of the Kaitox pipeline — upload clients (the CLI, the Obsidian plugin, or your own service) only check and package; the extension does the part that needs a logged-in page:

1. A content script runs on `x.com/compose/articles*` and injects an "上传草稿" (upload draft) button into the Articles page header, next to the compose button. X redraws its header constantly, so a `MutationObserver` plus a low-frequency timer re-insert the button whenever it gets wiped.
2. The button's dropdown polls the local relay every 5 seconds and lists pending drafts (title, source, rich/plaintext mode, style-issue counts). It only shows bundles of kind `'x-article'` — other kinds are left for other consumers.
3. When the user clicks upload, or when an auto-upload URL with `kaitoxAutoUpload=1&kaitoxDraftId=<id>` is opened while `跳转到页面立即自动上传` is enabled, it reads `ct0` from `document.cookie` (the page is logged in, so same-origin requests carry cookies automatically), fetches the draft's image bytes from the relay, and runs `publishXArticle` from [`@kaitox/x-article`](../../packages/x-article/README.md): upload each image (`INIT`/`APPEND`/`FINALIZE`) → `markdownToContentState` → `ArticleEntityDraftCreate` → optionally set the cover via `ArticleEntityUpdateCoverMedia`.
4. On success it acks the draft as `done` on the relay and navigates to `x.com/compose/articles/edit/<rest_id>`. If the `rest_id` cannot be extracted from X's response, the draft is still created — check your article list. Failures are acked as `failed` and can be retried from the panel.
5. A service worker separately polls the relay once a minute and shows the pending-draft count on the extension's toolbar badge.

Drafts can also be deleted from the dropdown (with an in-place confirmation).

## Install

Unpack `gaodu-browser-<version>.zip`. In `chrome://extensions`, enable **Developer mode** and **Load unpacked**, then select the extracted `draft-workbench-extension` folder. With a shared local relay, keep one X draft extension enabled to avoid duplicate uploads.

### Build from source

For development, build the unpacked extension yourself from the repo root:

```bash
npm run build:extension   # bundles the extension → apps/extension/dist/
```

Then load `apps/extension/dist/` unpacked as above.

## Settings

Relay tokens are managed on the extension options page and stored in chrome.storage.local for the selected relay. Upgrade each device before clearing any legacy synced copy.

The toolbar popup and in-page settings panel write to `chrome.storage.sync` with these keys and defaults:

| Key | Default | Purpose |
|---|---|---|
| `relayBase` | `http://127.0.0.1:8765` | Base URL of the local Kaitox relay. |
| `showUploadButton` | `true` | Show the Kaitox upload button on the X Articles page. |
| `autoUploadAfterOpen` | `true` | Enable the `跳转到页面立即自动上传` flow. Only URLs with `kaitoxAutoUpload=1&kaitoxDraftId=<id>` auto-start. |
| `queryId` | built-in constant | Override for the `ArticleEntityDraftCreate` GraphQL queryId. X rotates these — when draft creation starts failing, set a fresh one here. |
| `coverQueryId` | built-in constant | Override for the `ArticleEntityUpdateCoverMedia` queryId. |

To set one, run e.g. `chrome.storage.sync.set({ queryId: '...' })` from the extension's service-worker console (`chrome://extensions` → "Inspect views").

## Compliance

The upload drives your own logged-in x.com session against X's private web endpoints. It is unofficial, may break whenever X rotates queryIds or response shapes, and is automation of your own account — use at your own risk, keep the frequency low, and mind X's automation policy.

## Related

- [Root README](../../README.md) — the Kaitox toolkit and the full draft pipeline.
- [`@kaitox/x-article`](../../packages/x-article/README.md) — the engine this extension runs (converter, client, orchestration).
- [`@kaitox/relay-protocol`](../../packages/relay-protocol/README.md) — the wire contract used to poll the relay.
- [`apps/obsidian`](../obsidian) — the Obsidian plugin that pushes drafts from your vault.
- [`docs/integrate-browser-extension.md`](../../docs/integrate-browser-extension.md) — build your own uploader on the same relay.
- [`docs/x-article-publish-protocol.md`](../../docs/x-article-publish-protocol.md) — the full X wire protocol.
