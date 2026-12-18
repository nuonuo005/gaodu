/** content script 入口：常驻整个 x.com（SPA 站内跳转不重载文档，必须全站注入），
 * 仅在 Articles 列表页的标题行注入 kaitox 按钮，并在 SPA 重绘后保活。 */
import { Panel } from './panel.js';
import { toggleSettingsPanel } from './settings-panel.js';
import { maybeStartAutoUploadFromUrl } from './auto-upload.js';

// esbuild define 注入的构建时间戳。页面控制台可看到当前生效的构建版本；
// 若与最近一次 npm run build:extension 的时间不符，说明插件/页面没重新加载。
declare const __KX_BUILD__: string;
console.debug(`[稿渡] 浏览器扩展已加载，构建于 ${__KX_BUILD__}`);

let panel: Panel | null = null;
let showButton = true; // 设置页开关（showUploadButton），默认开；变更实时生效。

function isArticlesPage(): boolean {
  return /^\/compose\/articles/.test(location.pathname);
}

/** 幂等：开关关闭或不在文章页则拆掉；否则确保 panel 存在并把按钮插进 header（缺了会补）。 */
function ensurePanel(): void {
  const articlesPage = isArticlesPage();
  if (articlesPage) maybeStartAutoUploadFromUrl();
  if (!showButton || !articlesPage) {
    panel?.destroy();
    panel = null;
    return;
  }
  if (!panel) panel = new Panel();
  panel.mount();
}

/** 读取开关初值并监听设置页的变更（relayBase 变了则重建 panel 让新地址生效）。 */
async function watchSettings(): Promise<void> {
  try {
    const stored = await chrome.storage.sync.get(['showUploadButton']);
    showButton = stored.showUploadButton !== false;
  } catch {
    /* storage 不可用时保持默认 */
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    if ('showUploadButton' in changes) showButton = changes.showUploadButton.newValue !== false;
    if ('relayBase' in changes) {
      panel?.destroy();
      panel = null;
    }
    ensurePanel();
  });
  ensurePanel();
}

/** 包一层 history，使 x.com 的 SPA 跳转能触发我们的重挂载。 */
function patchHistory(onChange: () => void): void {
  const wrap = (method: 'pushState' | 'replaceState') => {
    const orig = Reflect.get(history, method) as History['pushState'];
    history[method] = function (this: History, ...args: Parameters<History['pushState']>) {
      const ret = orig.apply(this, args);
      queueMicrotask(onChange);
      return ret;
    };
  };
  wrap('pushState');
  wrap('replaceState');
  window.addEventListener('popstate', onChange);
}

// X 会重绘整个 header/DOM，把我们注入的按钮冲掉——用 MutationObserver 快速补回，
// 加一个低频定时器兜底。ensurePanel 本身很轻（只在按钮缺失时才真正插入）。
let scheduled = false;
function scheduleEnsure(): void {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(() => {
    scheduled = false;
    ensurePanel();
  });
}

// 点插件工具栏图标 → background 转发过来 → 开/关右侧设置浮窗。
chrome.runtime.onMessage.addListener((msg: any) => {
  if (msg?.type === 'kaitox-toggle-settings') toggleSettingsPanel();
});

void watchSettings();
patchHistory(ensurePanel);
new MutationObserver(scheduleEnsure).observe(document.body, { childList: true, subtree: true });
setInterval(ensurePanel, 3000);

// A diagnostic link never carries an article or requests an upload.
const check = /^#gaodu-check=([0-9a-f-]{36})$/.exec(location.hash);
if (check && isArticlesPage() && !location.search) {
  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'closed' });
  const link = document.createElement('a');
  link.href = 'obsidian://gaodu-check?nonce=' + check[1];
  link.textContent = '稿渡扩展已加载 · 返回稿渡确认 ↗';
  const style = document.createElement('style');
  link.className = 'gd-check';
  style.textContent = '.gd-check {position:fixed;top:22px;right:22px;z-index:2147483647;padding:14px 20px;background:#08684f;color:white;border-radius:12px;font:600 14px system-ui;text-decoration:none;box-shadow:0 8px 30px #0003}';
  link.onclick = () => window.setTimeout(() => host.remove(), 500);
  shadow.append(style, link);
  document.body.append(host);
  window.setTimeout(() => host.remove(), 120000);
}
