import { migrateRelayToken } from './relay-secret.js';
import { selectedServer, sshTransport, sshIp } from './wechat-ssh.js';
/**
 * Kaitox Obsidian 插件入口。
 *
 * 提供一块常驻「发布预览」面板：实时把当前笔记渲染成 X 文章的样子，一键「推送到
 * 草稿箱」（POST 到本地 relay，推送前的确认清单里会跑样式检查）。真正的发布由
 * Chrome 扩展在已登录的 x.com 会话里接力完成。
 */
import { Plugin, Notice, WorkspaceLeaf, requestUrl, addIcon, removeIcon } from 'obsidian';
import { HttpRelayClient, normalizeRelayBase } from '@kaitox/relay-protocol';
import { checkMarkdownStyle } from '@kaitox/x-article';
import { KaitoxView, VIEW_TYPE_KAITOX } from './view.js';
import { PushModal } from './pushModal.js';
import { resolveActiveNote, type Resolved } from './resolve.js';
import { KaitoxSettingTab, DEFAULT_SETTINGS, type KaitoxSettings } from './settings.js';
import { WechatClient } from './wechat-api.js';
import {
  runWechatAi, testWechatAiConnection, generateHeadlines, type WechatAiTransport,
  type WechatAiConfig, type WechatAiLayoutOptions, type WechatAiMode,
} from './wechat-ai.js';
import {
  isWechatTheme, makeSavedWechatLayout, normalizeSavedWechatLayouts, normalizeWechatFormat,
  type SavedWechatEdition, type WechatLayout,
} from './wechat-layout.js';
import product from '../../../branding/product.json';
import { PRODUCT_BADGE_DATA, PRODUCT_ICON_ID } from '../../../branding/mark.js';
import {
  sendWechatDraft, wechatDraftKey, type WechatDraftBinding, type WechatDraftInput,
} from './wechat-drafts.js';

export default class KaitoxPlugin extends Plugin {
  settings: KaitoxSettings = DEFAULT_SETTINGS;
  private settingsWrite = Promise.resolve();
  private wechatBusy = false;
  private wechatConnection?: { route: string; appId: string; secret: string; client: WechatClient };

  extensionVerifiedAt?: number;
  extensionCheck?: { nonce: string; expires: number; done: () => void };

  async recordDraft(event: import('./studio-status.js').DraftEvent) {
    this.settings.draftEvents = [event, ...(this.settings.draftEvents ?? [])].slice(0, 100);
    try { await this.saveSettings(); }
    catch { new Notice('本机发稿历史未保存，请勿因此重复推送。'); }
  }

  async onload(): Promise<void> {
    await this.loadSettings();
    this.registerObsidianProtocolHandler('gaodu-check', params => {
      const check = this.extensionCheck;
      if (!check || check.expires < Date.now() || check.nonce !== params.nonce) return;
      this.extensionCheck = undefined;
      this.extensionVerifiedAt = Date.now();
      check.done();
      new Notice('已收到稿渡浏览器扩展回执。');
    });

    this.registerView(VIEW_TYPE_KAITOX, (leaf) => new KaitoxView(leaf, this));
    this.registerMarkdownPostProcessor((element, context) => {
      if (!this.app.workspace.getLeavesOfType(VIEW_TYPE_KAITOX).length) return;
      const section = context.getSectionInfo(element);
      if (section) element.dataset.kxLine = String(section.lineStart);
    });

    addIcon(PRODUCT_ICON_ID, `<image width="100" height="100" href="${PRODUCT_BADGE_DATA}"/>`);
    this.register(() => removeIcon(PRODUCT_ICON_ID));
    this.addRibbonIcon(PRODUCT_ICON_ID, `${product.name} · 发布预览`, () => void this.activateView());

    // Command IDs must not repeat the plugin ID — Obsidian namespaces them to
    // `kaitox:<id>` itself (obsidianmd/commands/no-plugin-id-in-command-id).
    this.addCommand({
      id: 'open-panel',
      name: '打开发布预览面板',
      callback: () => void this.activateView(),
    });

    this.addCommand({
      id: 'push-active-note',
      name: '将当前笔记加入 X 本地队列',
      callback: () => void this.pushActiveNote(),
    });

    this.addSettingTab(new KaitoxSettingTab(this.app, this));

    // relay 没在跑时提示用户手动启动（不自动拉起）。
    void this.promptIfRelayDown();
  }

  async loadSettings(): Promise<void> {
    const data = await this.loadData();
    if (data && typeof data.relayToken === 'string') {
      migrateRelayToken(data, this.app.secretStorage);
      await this.saveData(data);
    }
    this.settings = Object.assign({}, DEFAULT_SETTINGS, data);
    this.settings.studioIntroduced ??= !!data;
    this.settings.wechatDrafts = { ...this.settings.wechatDrafts };
    this.settings.wechatSavedEditions = { ...this.settings.wechatSavedEditions };
    this.settings.wechatSavedLayouts = normalizeSavedWechatLayouts(this.settings.wechatSavedLayouts);
    if (!isWechatTheme(this.settings.wechatDefaultTheme)) this.settings.wechatDefaultTheme = 'classic';
    this.settings.wechatDefaultFormat = normalizeWechatFormat(this.settings.wechatDefaultFormat);
  }
  async saveSettings(): Promise<void> {
    const write = this.settingsWrite.catch(() => {}).then(() => this.saveData(this.settings));
    this.settingsWrite = write;
    await write;
  }

  getWechatEdition(path: string): SavedWechatEdition | undefined {
    return this.settings.wechatSavedEditions[JSON.stringify(path)];
  }

  async saveWechatEdition(path: string, edition: SavedWechatEdition): Promise<void> {
    const key = JSON.stringify(path);
    const editions = this.settings.wechatSavedEditions;
    const previous = editions[key];
    editions[key] = edition;
    try {
      await this.saveSettings();
    } catch (error) {
      if (editions[key] === edition) {
        if (previous) editions[key] = previous;
        else delete editions[key];
      }
      throw error;
    }
  }

  async updateWechatSavedLayout(
    name: string,
    layout?: WechatLayout,
    options?: { overwrite?: boolean; setDefault?: boolean },
  ): Promise<void> {
    const entry = layout && makeSavedWechatLayout(name, layout);
    const write = this.settingsWrite.catch(() => {}).then(async () => {
      const previous = this.settings.wechatSavedLayouts;
      const prevDefTheme = this.settings.wechatDefaultTheme;
      const prevDefFormat = this.settings.wechatDefaultFormat;
      const prevDefName = this.settings.wechatDefaultLayoutName;
      const targetName = entry?.name ?? name;
      const index = previous.findIndex((item) => item.name === targetName);
      if (index >= 0 && entry && !options?.overwrite) throw new Error('这个名称已经存在，请换一个名称。');
      if (index < 0 && !entry) return;
      const next = previous.slice();
      if (entry) {
        if (index >= 0) next[index] = entry;
        else next.unshift(entry);
      } else {
        next.splice(index, 1);
      }
      this.settings.wechatSavedLayouts = next;
      if (entry && options?.setDefault) {
        this.settings.wechatDefaultTheme = entry.theme;
        this.settings.wechatDefaultFormat = normalizeWechatFormat(entry.format);
        this.settings.wechatDefaultLayoutName = entry.name;
      } else if (!entry && this.settings.wechatDefaultLayoutName === targetName) {
        this.settings.wechatDefaultLayoutName = '';
      }
      try {
        await this.saveData(this.settings);
      } catch (error) {
        this.settings.wechatSavedLayouts = previous;
        this.settings.wechatDefaultTheme = prevDefTheme;
        this.settings.wechatDefaultFormat = prevDefFormat;
        this.settings.wechatDefaultLayoutName = prevDefName;
        throw error;
      }
    });
    this.settingsWrite = write;
    await write;
  }

  async renameWechatSavedLayout(oldName: string, newName: string): Promise<void> {
    const clean = newName.trim();
    if (clean.length < 1 || clean.length > 32) throw new Error('版式名称需为 1 至 32 个字符。');
    const write = this.settingsWrite.catch(() => {}).then(async () => {
      const previous = this.settings.wechatSavedLayouts;
      const prevDefName = this.settings.wechatDefaultLayoutName;
      const index = previous.findIndex((item) => item.name === oldName);
      if (index < 0) return;
      if (clean !== oldName && previous.some((item) => item.name === clean)) {
        throw new Error('这个名称已经存在，请换一个名称。');
      }
      const next = previous.slice();
      next[index] = { ...next[index], name: clean };
      this.settings.wechatSavedLayouts = next;
      if (this.settings.wechatDefaultLayoutName === oldName) {
        this.settings.wechatDefaultLayoutName = clean;
      }
      try {
        await this.saveData(this.settings);
      } catch (error) {
        this.settings.wechatSavedLayouts = previous;
        this.settings.wechatDefaultLayoutName = prevDefName;
        throw error;
      }
    });
    this.settingsWrite = write;
    await write;
  }

  getWechatAiConfig(): WechatAiConfig {
    return {
      baseUrl: this.settings.wechatAiBaseUrl,
      model: this.settings.wechatAiModel,
      apiKey: this.app.secretStorage?.getSecret(this.settings.wechatAiKeyId)?.trim() || undefined,
    };
  }

  getWechatAiCustomPrompt(mode: WechatAiMode): string {
    if (mode === 'layout') return this.settings.wechatAiLayoutPrompt ?? '';
    if (mode === 'review') return this.settings.wechatAiReviewPrompt ?? '';
    return this.settings.wechatAiPolishPrompt ?? '';
  }

  async saveWechatAiCustomPrompt(mode: WechatAiMode, value: string): Promise<void> {
    if (mode === 'layout') this.settings.wechatAiLayoutPrompt = value.trim();
    else if (mode === 'review') this.settings.wechatAiReviewPrompt = value.trim();
    else this.settings.wechatAiPolishPrompt = value.trim();
    await this.saveSettings();
  }

  async generateWechatAi(
    mode: WechatAiMode, source: { title: string; body: string }, config: WechatAiConfig,
    options?: WechatAiLayoutOptions,
  ) {
    return runWechatAi(mode, source, config, this.aiTransport, options);
  }

  suggestHeadlines(source: { title: string; body: string }, config: WechatAiConfig) {
    return generateHeadlines(source, config, this.aiTransport);
  }

  private aiTransport: WechatAiTransport = async (request) => {
    let timer = 0;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error('AI request timed out')), 90_000);
      });
      const response = await Promise.race([
        requestUrl({ ...request, method: 'POST', contentType: 'application/json', throw: false }),
        timeout,
      ]);
      return { status: response.status, json: response.json };
    } finally {
      window.clearTimeout(timer);
    }
  };

  async testWechatAiConnection(config = this.getWechatAiConfig()) {
    return testWechatAiConnection(config, async (request) => {
      let timer = 0;
      try {
        const timeout = new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => reject(new Error('AI connection test timed out')), 25_000);
        });
        const response = await Promise.race([
          requestUrl({ ...request, method: 'POST', contentType: 'application/json', throw: false }),
          timeout,
        ]);
        return { status: response.status, json: response.json };
      } finally {
        window.clearTimeout(timer);
      }
    });
  }

  async queryPublicEgressIp(): Promise<{ ip: string; latencyMs: number; source: string }> {
    if (this.settings.wechatMode === 'ssh') return sshIp(selectedServer(this.app, this.settings.wechatSshHost));
    const endpoints = [
      { name: 'ipify', url: 'https://api.ipify.org?format=json', parse: (res: { json?: any; text: string }) => String(res.json?.ip ?? '').trim() },
      { name: 'icanhazip', url: 'https://ipv4.icanhazip.com', parse: (res: { text: string }) => res.text.trim() },
      { name: 'ifconfig.me', url: 'https://ifconfig.me/ip', parse: (res: { text: string }) => res.text.trim() },
    ];
    for (const ep of endpoints) {
      const start = Date.now();
      let timer = 0;
      try {
        const timeout = new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => reject(new Error('timeout')), 8_000);
        });
        const res = await Promise.race([requestUrl({ url: ep.url, method: 'GET', throw: false }), timeout]);
        if (res.status >= 200 && res.status < 300) {
          const ip = ep.parse(res);
          if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip) || /^[0-9a-f:]+$/i.test(ip)) {
            return { ip, latencyMs: Date.now() - start, source: ep.name };
          }
        }
      } catch {
        // try next endpoint
      } finally {
        window.clearTimeout(timer);
      }
    }
    throw new Error('无法获取当前网络的公网出口 IP，请检查网络连接或稍后重试。');
  }

  makeWechatClient(appId = this.settings.wechatAppId): WechatClient {
    if (!appId || appId !== this.settings.wechatAppId || !this.settings.wechatSecretId) {
      throw new Error(`请先在「${product.name}」设置中配置要发送的公众号。`);
    }
    const secret = this.app.secretStorage?.getSecret(this.settings.wechatSecretId)?.trim();
    if (!secret) throw new Error('请在插件设置中选择有效的 AppSecret。');
    const server = this.settings.wechatMode === 'ssh' ? selectedServer(this.app, this.settings.wechatSshHost) : null;
    const route = server ? JSON.stringify(server) : '';
    const existing = this.wechatConnection;
    if (existing?.route === route && existing.appId === appId && existing.secret === secret) return existing.client;
    const client = new WechatClient(appId, secret, server ? sshTransport(server) : async (request) => {
      let timer = 0;
      try {
        const timedOut = new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => reject(new Error('WeChat API timeout')), 45_000);
        });
        const response = await Promise.race([requestUrl({ ...request, throw: false }), timedOut]);
        return { status: response.status, json: response.json };
      } finally {
        window.clearTimeout(timer);
      }
    });
    this.wechatConnection = { route, appId, secret, client };
    return client;
  }

  hasWechatCredentials(): boolean {
    return Boolean(this.settings.wechatAppId && this.settings.wechatSecretId &&
      this.app.secretStorage?.getSecret(this.settings.wechatSecretId)?.trim());
  }

  getWechatDraftBinding(appId: string, notePath: string): WechatDraftBinding | undefined {
    return this.settings.wechatDrafts[wechatDraftKey(appId, notePath)];
  }

  private async saveWechatDraftBinding(key: string, binding?: WechatDraftBinding): Promise<void> {
    const drafts = this.settings.wechatDrafts;
    const previous = drafts[key];
    if (binding) drafts[key] = binding;
    else delete drafts[key];
    try {
      await this.saveSettings();
    } catch {
      if (previous) drafts[key] = previous;
      else delete drafts[key];
      throw new Error('本机无法保存草稿关联，请检查 Obsidian 配置目录的写入权限。');
    }
  }

  async clearWechatDraftBinding(appId: string, notePath: string): Promise<void> {
    if (this.wechatBusy) throw new Error('请等当前公众号任务结束。');
    this.wechatBusy = true;
    try {
      await this.saveWechatDraftBinding(wechatDraftKey(appId, notePath));
    } finally {
      this.wechatBusy = false;
    }
  }

  async pushWechatDraft(
    appId: string,
    notePath: string,
    input: WechatDraftInput,
    progress: (stage: string) => void,
  ): Promise<{ mediaId: string; updated: boolean }> {
    if (this.wechatBusy) throw new Error('请等当前公众号任务结束。');
    const client = this.makeWechatClient(appId);
    const key = wechatDraftKey(appId, notePath);
    this.wechatBusy = true;
    try {
      const result = await sendWechatDraft(client, input, this.settings.wechatDrafts[key],
        (binding) => this.saveWechatDraftBinding(key, binding), progress);
      await this.recordDraft({ time: Date.now(), channel: '公众号', title: input.title, state: result.updated ? '已更新草稿' : '已创建草稿' });
      return result;
    } finally {
      this.wechatBusy = false;
    }
  }

  /** 打开（或聚焦）右侧的发布预览面板。 */
  async activateView(): Promise<void> {
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(VIEW_TYPE_KAITOX)[0] ?? null;
    if (!leaf) {
      leaf = workspace.getRightLeaf(false);
      if (!leaf) return;
      await leaf.setViewState({ type: VIEW_TYPE_KAITOX, active: true });
    }
    await workspace.revealLeaf(leaf);
  }

  /** 命令：不经面板，直接解析当前笔记并打开推送弹窗。 */
  private async pushActiveNote(): Promise<void> {
    const file = this.app.workspace.getActiveFile();
    if (!file || file.extension !== 'md') {
      new Notice('请先打开一篇 Markdown 笔记。');
      return;
    }
    for (const { view } of this.app.workspace.getLeavesOfType(VIEW_TYPE_KAITOX)) {
      if (view instanceof KaitoxView && view.hasDraftOverrides(file)) return view.openPush('x');
    }
    let resolved: Resolved;
    try {
      resolved = await resolveActiveNote(this.app, file);
    } catch (e) {
      new Notice(`笔记解析失败：${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    if (file !== this.app.workspace.getActiveFile()) {
      new Notice('当前笔记已切换，请重新核对后推送。');
      return;
    }
    new PushModal(this.app, this, {
      kind: 'x-article',
      channelLabel: 'X 文章',
      title: resolved.title,
      body: resolved.body,
      assets: resolved.assets,
      cover: resolved.cover,
      report: checkMarkdownStyle(resolved.body, { assetMap: resolved.assetMap }),
      unresolved: resolved.unresolved,
      notePath: file.path,
      vault: this.app.vault.getName(),
    }).open();
  }

  /** 构造一个走 Obsidian requestUrl 的 relay 客户端（绕过 CORS/证书限制）。 */
  makeClient(): HttpRelayClient {
    const relayFetch = async (url: string, init: any = {}) => {
      const res = await requestUrl({
        url: String(url),
        method: init.method ?? 'GET',
        headers: init.headers,
        body: init.body,
        throw: false,
      });
      return {
        ok: res.status >= 200 && res.status < 300,
        status: res.status,
        async text() {
          return res.text;
        },
        async json() {
          return res.json;
        },
        async arrayBuffer() {
          return res.arrayBuffer;
        },
      };
    };
    return new HttpRelayClient(this.settings.relayBase, {
      fetchImpl: relayFetch as any,
      token: this.settings.relaySecretId ? this.app.secretStorage.getSecret(this.settings.relaySecretId)?.trim() || undefined : undefined,
    });
  }

  /** relay 是否在跑：GET /health（走 requestUrl 绕过 CORS，health 不需要 token）。 */
  async isRelayUp(): Promise<boolean> {
    try {
      const base = normalizeRelayBase(this.settings.relayBase);
      const res = await requestUrl({ url: `${base}/health`, method: 'GET', throw: false });
      return res.status === 200 && res.json?.ok === true;
    } catch {
      return false;
    }
  }

  /** relay 没在运行时，提示用户安装并在终端手动启动（不自动拉起）。 */
  private async promptIfRelayDown(): Promise<void> {
    if (await this.isRelayUp()) return;
    new Notice(
      '稿渡 X 文章通道的本地中继未运行。请先在终端启动本地中继（npm run relay，默认 127.0.0.1:8765），然后回来推送。',
      10000,
    );
  }
}
