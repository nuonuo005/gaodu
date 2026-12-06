# 项目来源 / Attribution

**稿渡 · X-W** by **诺诺**.

- **Kaitox Toolkit** by kuangjiajia provided the Obsidian, browser, local relay, and X Articles foundation. The upstream source and its MIT license are preserved. / Obsidian、浏览器、X 文章和本地中继以原项目为基础。 [Kaitox Toolkit](https://github.com/kuangjiajia/kaitox-toolkit)
- **Wechat Converter** by DavidLam / 林小卫 provided a reference for WeChat drafts, permanent materials, the phone preview, and live layout controls (MIT). / 公众号草稿、微信素材库、手机预览和实时排版面板参考了该项目。 [Wechat Converter](https://github.com/DavidLam-oss/obsidian-wechat-converter)
- The Obsidian build adapts Wechat Converter's whitespace normalization, draft list handling, and iOS phone preview component and styles. / Obsidian 插件移植并改编了该项目的空白清理、草稿列表处理和 iOS 手机预览组件与样式。 [上游提交 33d8ff2](https://github.com/DavidLam-oss/obsidian-wechat-converter/commit/33d8ff21ee1aecccd728411721f1f1535234a1e9) · [MIT license](apps/obsidian/src/vendor/wechat-converter/LICENSE)
- Scroll event coalescing and echo suppression follow Wechat Converter, with source-line positioning added for Obsidian and Chrome. / 滚动联动借鉴了参考项目的逐帧调度和防回跳，稿渡用原文行号定位。 [参考滚动源码](https://github.com/DavidLam-oss/obsidian-wechat-converter/blob/33d8ff21ee1aecccd728411721f1f1535234a1e9/views/converter/core.js#L358)
- This fork develops its own product identity and covers writing, editing, and draft delivery from Obsidian. / 本分支维护独立的产品名称与界面，并新增公众号编辑和草稿工作流。
- The build includes third-party libraries such as MathJax, Mermaid, Marked, and React. Relevant license copies ship in the preview archives.
