import { serverPicker } from './ssh-settings.js';
/** Kaitox 插件设置：relay 连接 + 公众号接口/IP白名单/测试 + AI 测试。原生 Obsidian 设置页。 */
import { Notice, PluginSettingTab, SecretComponent, Setting, type App } from 'obsidian';
import { DEFAULT_RELAY_BASE } from '@kaitox/relay-protocol';
import type KaitoxPlugin from './main.js';
import type { WechatDraftBinding } from './wechat-drafts.js';
import { DEFAULT_WECHAT_FORMAT, type SavedWechatEdition, type SavedWechatLayout, type WechatFormat, type WechatTheme } from './wechat-layout.js';
import { DEFAULT_WECHAT_AI_LAYOUT_PROMPT, DEFAULT_WECHAT_AI_POLISH_PROMPT, DEFAULT_WECHAT_AI_REVIEW_PROMPT } from './wechat-ai.js';
import { WechatApiError } from './wechat-api.js';
import product from '../../../branding/product.json';

const WECHAT_MP_URL = 'https://mp.weixin.qq.com/';
const WECHAT_DOC_URL = 'https://developers.weixin.qq.com/doc/offiaccount/Basic_Information/Get_access_token.html';

export interface KaitoxSettings {
  studioIntroduced?: boolean;
  draftEvents?: import('./studio-status.js').DraftEvent[];
  relayBase: string;
  relaySecretId: string;
  /** 推送成功后自动打开 x.com 文章编辑器（扩展会在那里接力创建草稿）。 */
  openXAfterPush: boolean;
  wechatMode: 'direct' | 'ssh';
  wechatSshHost: string;
  wechatAppId: string;
  wechatSecretId: string;
  wechatDrafts: Record<string, WechatDraftBinding>;
  wechatAiBaseUrl: string;
  wechatAiModel: string;
  wechatAiKeyId: string;
  wechatAiLayoutPrompt: string;
  wechatAiPolishPrompt: string;
  wechatAiReviewPrompt: string;
  wechatSavedEditions: Record<string, SavedWechatEdition>;
  wechatSavedLayouts: SavedWechatLayout[];
  wechatDefaultTheme: WechatTheme;
  wechatDefaultFormat: WechatFormat;
  wechatDefaultLayoutName?: string;
}

export const DEFAULT_SETTINGS: KaitoxSettings = {
  relayBase: DEFAULT_RELAY_BASE,
  relaySecretId: '',
  openXAfterPush: true,
  wechatMode: 'direct',
  wechatSshHost: '',
  wechatAppId: '',
  wechatSecretId: '',
  wechatDrafts: {},
  wechatAiBaseUrl: '',
  wechatAiModel: '',
  wechatAiKeyId: '',
  wechatAiLayoutPrompt: '',
  wechatAiPolishPrompt: '',
  wechatAiReviewPrompt: '',
  wechatSavedEditions: {},
  wechatSavedLayouts: [],
  wechatDefaultTheme: 'classic',
  wechatDefaultFormat: DEFAULT_WECHAT_FORMAT,
  wechatDefaultLayoutName: '',
};

/** x.com 文章编辑器地址——扩展在这里轮询本地队列并创建草稿。 */
export const X_ARTICLE_COMPOSE_URL = 'https://x.com/compose/articles';
export const X_ARTICLE_AUTO_UPLOAD_PARAM = 'kaitoxAutoUpload';
export const X_ARTICLE_DRAFT_ID_PARAM = 'kaitoxDraftId';

export function xArticleComposeUrl(draftId?: string): string {
  if (!draftId) return X_ARTICLE_COMPOSE_URL;
  const url = new URL(X_ARTICLE_COMPOSE_URL);
  url.searchParams.set(X_ARTICLE_AUTO_UPLOAD_PARAM, '1');
  url.searchParams.set(X_ARTICLE_DRAFT_ID_PARAM, draftId);
  return url.toString();
}

export class KaitoxSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: KaitoxPlugin) {
    super(app, plugin);
  }

  private renderStatusBox(
    host: HTMLElement,
    kind: 'ok' | 'err' | 'info',
    text: string,
    copyIp?: string,
  ): void {
    host.empty();
    host.removeClass('is-ok', 'is-err', 'is-info');
    host.addClass('kx-setting-status', `is-${kind}`);
    host.createSpan({ text });
    if (copyIp) {
      const btn = host.createEl('button', {
        cls: 'kx-inline-copy-btn',
        text: `复制 IP (${copyIp})`,
        attr: { type: 'button' },
      });
      btn.onclick = async () => {
        try { await navigator.clipboard.writeText(copyIp); }
        catch { new Notice("复制失败，请手动复制出口 IP。"); return; }
        new Notice(`已复制公网出口 IP：${copyIp}`);
      };
    }
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    new Setting(containerEl).setName(`${product.name} · ${product.englishName}`).setHeading()
      .setDesc(`作者 ${product.owner}`);

    new Setting(containerEl).setName('连接').setHeading();

    let relaySecret: SecretComponent | undefined;
    new Setting(containerEl)
      .setName('relay 地址')
      .setDesc(`本地发布中继的地址，一般是 ${DEFAULT_RELAY_BASE}`)
      .addText((t) =>
        t
          .setPlaceholder(DEFAULT_RELAY_BASE)
          .setValue(this.plugin.settings.relayBase)
          .onChange(async (v) => {
            if (this.plugin.settings.relaySecretId) {
              this.plugin.settings.relaySecretId = '';
              relaySecret?.setValue('');
            }
            this.plugin.settings.relayBase = v.trim() || DEFAULT_SETTINGS.relayBase;
            await this.plugin.saveSettings();
          }),
      );

    if (this.app.secretStorage && SecretComponent) {
      new Setting(containerEl).setName('中继 Token（可选）')
        .setDesc('仅在中继开启认证时选择对应密钥。更换中继地址后请重新选择。')
        .addComponent(el => relaySecret = new SecretComponent(this.app, el)
          .setValue(this.plugin.settings.relaySecretId)
          .onChange(async id => {
            this.plugin.settings.relaySecretId = id ?? '';
            await this.plugin.saveSettings();
          }));
    }

    new Setting(containerEl).setName('推送').setHeading();

    new Setting(containerEl)
      .setName('推送后打开 X 文章编辑器')
      .setDesc('加入本地队列后自动在浏览器打开 x.com/compose/articles，方便扩展接力创建草稿。')
      .addToggle((t) =>
        t.setValue(this.plugin.settings.openXAfterPush).onChange(async (v) => {
          this.plugin.settings.openXAfterPush = v;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl).setName('微信公众号').setHeading();

    // Guide card for AppID, AppSecret & IP Whitelist
    const mpGuide = containerEl.createDiv({ cls: 'kx-setting-guide' });
    mpGuide.createDiv({
      cls: 'kx-setting-guide-text',
      text: '获取路径：登录微信公众平台 → 左侧「设置与开发」→「基本配置」，复制开发者 ID (AppID) 与开发者密码 (AppSecret)，再根据下方连接方式，将本机或 SSH 服务器的实际出口 IP 加入「IP 白名单」。',
    });
    const mpLinks = mpGuide.createDiv({ cls: 'kx-setting-guide-links' });
    mpLinks.createEl('a', {
      text: '打开微信公众平台（mp.weixin.qq.com）↗',
      href: WECHAT_MP_URL,
      attr: { target: '_blank', rel: 'noopener noreferrer' },
    });
    mpLinks.createSpan({ text: ' · ' });
    mpLinks.createEl('a', {
      text: '接口权限与白名单说明 ↗',
      href: WECHAT_DOC_URL,
      attr: { target: '_blank', rel: 'noopener noreferrer' },
    });

    if (!this.app.secretStorage || !SecretComponent) {
      containerEl.createEl('p', { text: '配置公众号凭证需要 Obsidian 1.11.4 或更新版本。' });
      return;
    }

    new Setting(containerEl)
      .setName('AppID')
      .setDesc('填写有草稿箱接口权限的公众号开发者 ID（格式如 wx...）。')
      .addText((field) => field.setPlaceholder('wx...').setValue(this.plugin.settings.wechatAppId).onChange(async (value) => {
        this.plugin.settings.wechatAppId = value.trim();
        await this.plugin.saveSettings();
      }));

    new Setting(containerEl)
      .setName('AppSecret')
      .setDesc('在 Obsidian 密钥管理器中新建或选择此公众号的开发者密码（AppSecret）。')
      .addComponent((el) => new SecretComponent(this.app, el)
        .setValue(this.plugin.settings.wechatSecretId)
        .onChange(async (key) => {
          this.plugin.settings.wechatSecretId = key ?? '';
          await this.plugin.saveSettings();
        }));

    const settings = this.plugin.settings;
    const mode = new Setting(containerEl).setName('公众号连接方式')
      .setDesc('仅影响微信接口。SSH 连接失败时会停止请求，避免从本机出口发稿。');
    const server = serverPicker(this.app,containerEl,settings.wechatSshHost,resetNetwork);
    let revision = 0;
    function resetNetwork() {
      revision++;
      server.style.display = settings.wechatMode === 'ssh' ? '' : 'none';
      ipStatus.empty();
      wechatStatus.empty();
    }
    mode.addDropdown(field => field.addOption('direct','官方直连').addOption('ssh','SSH 代理')
      .setValue(settings.wechatMode).onChange(async value => {
        settings.wechatMode = value === 'ssh' ? 'ssh' : 'direct';
        resetNetwork();
        await this.plugin.saveSettings();
      }));
    // Public Egress IP Lookup for WeChat IP Whitelist
    const ipStatus = containerEl.createDiv({ attr: { role: 'status' } });
    new Setting(containerEl)
      .setName('当前模式出口 IP（白名单参考）')
      .setDesc('向第三方查询当前模式的公网 IP。分流可能导致结果不同，白名单以微信实际返回的 IP 为准。')
      .addButton((button) => button.setButtonText('查询出口 IP').onClick(async () => {
        button.setDisabled(true);
        const check = revision;
        this.renderStatusBox(ipStatus, 'info', '正在查询当前模式的公网出口 IP…');
        try {
          const { ip, latencyMs, source } = await this.plugin.queryPublicEgressIp();
          if (check !== revision) return;
          this.renderStatusBox(ipStatus, 'ok', `当前公网出口 IP：${ip}（耗时 ${latencyMs} ms · ${source}）`, ip);
        } catch (error) {
          if (check !== revision) return;
          this.renderStatusBox(ipStatus, 'err', error instanceof Error ? error.message : '查询公网出口 IP 失败。');
        } finally {
          button.setDisabled(false);
        }
      }));
    containerEl.appendChild(ipStatus);

    // WeChat Connection Test
    const wechatStatus = containerEl.createDiv({ attr: { role: 'status' } });
    new Setting(containerEl)
      .setName('测试公众号连接')
      .setDesc('真实校验 AppID、AppSecret、IP 白名单及草稿箱权限，并返回接口延迟。')
      .addButton((button) => button.setButtonText('测试连接').setCta().onClick(async () => {
        button.setDisabled(true);
        const check = revision;
        this.renderStatusBox(wechatStatus, 'info', '正在连接微信公众平台接口…');
        const start = Date.now();
        try {
          const count = await this.plugin.makeWechatClient().draftCount();
          const ms = Date.now() - start;
          const msg = `✓ 公众号连接成功（${ms} ms）· 草稿箱权限正常，当前共有 ${count} 篇草稿。`;
          if (check !== revision) return;
          this.renderStatusBox(wechatStatus, 'ok', msg);
          new Notice(msg);
        } catch (error) {
          const msg = error instanceof Error ? error.message : '检查公众号连接失败。';
          const rejectedIp = error instanceof WechatApiError ? error.rejectedIp : undefined;
          if (check !== revision) return;
          this.renderStatusBox(wechatStatus, 'err', `✕ ${msg}`, rejectedIp);
          new Notice(msg, 8000);
        } finally {
          button.setDisabled(false);
        }
      }));
    containerEl.appendChild(wechatStatus);
    resetNetwork();

    new Setting(containerEl).setName('公众号 AI').setHeading();
    new Setting(containerEl)
      .setName('AI API 地址')
      .setDesc('填写 OpenAI 兼容服务地址（通常以 /v1 结尾；本机 Ollama/LM Studio 可用 http://127.0.0.1:...）。')
      .addText((field) => field.setPlaceholder('https://api.example.com/v1')
        .setValue(this.plugin.settings.wechatAiBaseUrl).onChange(async (value) => {
          this.plugin.settings.wechatAiBaseUrl = value.trim();
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('AI 模型')
      .setDesc('填写服务商支持的模型 ID。')
      .addText((field) => field.setPlaceholder('例如：gpt-4o-mini / deepseek-chat')
        .setValue(this.plugin.settings.wechatAiModel).onChange(async (value) => {
          this.plugin.settings.wechatAiModel = value.trim();
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('AI API Key')
      .setDesc('在 Obsidian 密钥管理器中选择模型服务的 Key。本机服务可留空。')
      .addComponent((el) => new SecretComponent(this.app, el)
        .setValue(this.plugin.settings.wechatAiKeyId)
        .onChange(async (key) => {
          this.plugin.settings.wechatAiKeyId = key ?? '';
          await this.plugin.saveSettings();
        }));

    // AI Connection Test
    const aiStatus = containerEl.createDiv({ attr: { role: 'status' } });
    new Setting(containerEl)
      .setName('测试 AI 模型连接')
      .setDesc('发送一条极简探测请求，验证 API 地址、密钥与模型名称是否可用。')
      .addButton((button) => button.setButtonText('测试 AI 连接').setCta().onClick(async () => {
        button.setDisabled(true);
        this.renderStatusBox(aiStatus, 'info', '正在探测 AI 模型接口…');
        try {
          const { latencyMs, model } = await this.plugin.testWechatAiConnection();
          const msg = `✓ AI 模型连接成功（${latencyMs} ms）· 模型「${model}」响应正常。`;
          this.renderStatusBox(aiStatus, 'ok', msg);
          new Notice(msg);
        } catch (error) {
          const msg = error instanceof Error ? error.message : 'AI 连接测试失败。';
          this.renderStatusBox(aiStatus, 'err', `✕ ${msg}`);
          new Notice(msg, 8000);
        } finally {
          button.setDisabled(false);
        }
      }));
    containerEl.appendChild(aiStatus);

    // Editable AI Prompts (Layout & Polish)
    const renderPromptEditor = (
      title: string,
      desc: string,
      defaultPrompt: string,
      getSaved: () => string,
      setSaved: (val: string) => Promise<void>,
    ) => {
      const box = containerEl.createDiv({ cls: 'kx-setting-prompt-card' });
      const head = box.createDiv({ cls: 'kx-setting-prompt-head' });
      const titleGroup = head.createDiv({ cls: 'kx-setting-prompt-title-group' });
      titleGroup.createEl('strong', { text: title });
      const badge = titleGroup.createSpan({ cls: 'kx-setting-prompt-badge' });
      const resetBtn = head.createEl('button', {
        cls: 'kx-inline-copy-btn',
        text: '恢复默认提示词',
        attr: { type: 'button' },
      });
      box.createEl('p', { cls: 'kx-setting-prompt-desc', text: desc });
      const textarea = box.createEl('textarea', {
        cls: 'kx-setting-prompt-area',
        attr: { rows: '7', spellcheck: 'false' },
      });
      const syncUi = () => {
        const saved = getSaved().trim();
        const isCustom = !!saved && saved !== defaultPrompt.trim();
        textarea.value = isCustom ? saved : defaultPrompt;
        badge.setText(isCustom ? '已自定义' : '内置默认');
        badge.toggleClass('is-custom', isCustom);
        resetBtn.disabled = !isCustom;
      };
      syncUi();
      let saveTimer = 0;
      textarea.addEventListener('input', () => {
        window.clearTimeout(saveTimer);
        saveTimer = window.setTimeout(() => {
          void (async () => {
            const val = textarea.value.trim();
            const next = !val || val === defaultPrompt.trim() ? '' : val;
            await setSaved(next);
            const isCustom = !!next;
            badge.setText(isCustom ? '已自定义' : '内置默认');
            badge.toggleClass('is-custom', isCustom);
            resetBtn.disabled = !isCustom;
          })();
        }, 300);
      });
      resetBtn.onclick = async () => {
        await setSaved('');
        syncUi();
        new Notice(`已恢复「${title}」为内置默认。`);
      };
    };

    renderPromptEditor(
      'AI 排版系统提示词',
      '控制 AI 如何选择版式、配色、字体、标题样式、纸面底色、章节框架和重点金句卡片。JSON 返回协议由插件自动附加，无需手写。',
      DEFAULT_WECHAT_AI_LAYOUT_PROMPT,
      () => this.plugin.settings.wechatAiLayoutPrompt ?? '',
      async (val) => {
        this.plugin.settings.wechatAiLayoutPrompt = val;
        await this.plugin.saveSettings();
      },
    );

    renderPromptEditor(
      'AI 润色系统提示词',
      '控制 AI 润色时的语言风格与去 AI 味规则。数字与事实零改动校验及 JSON 协议由插件自动附加。',
      DEFAULT_WECHAT_AI_POLISH_PROMPT,
      () => this.plugin.settings.wechatAiPolishPrompt ?? '',
      async (val) => {
        this.plugin.settings.wechatAiPolishPrompt = val;
        await this.plugin.saveSettings();
      },
    );

    renderPromptEditor(
      'AI 检阅系统提示词',
      '控制 AI 校对时的纠错维度（错别字、漏字、标点、语病、一致性与合规提示）。JSON 协议由插件自动附加。',
      DEFAULT_WECHAT_AI_REVIEW_PROMPT,
      () => this.plugin.settings.wechatAiReviewPrompt ?? '',
      async (val) => {
        this.plugin.settings.wechatAiReviewPrompt = val;
        await this.plugin.saveSettings();
      },
    );
  }
}
