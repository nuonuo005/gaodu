/**
 * Kaitox 发布预览面板（Obsidian ItemView）。
 *
 * 一块常驻侧栏/主区面板：顶部工具栏（发布渠道分段 · 设置 · relay 绿点 ·
 * 推送到草稿箱），下面实时把当前笔记渲染成 X 文章该有的样子。预览与推送共用同一份
 * resolveActiveNote 结果——所见即所得。样式检查在「推送到草稿箱」前的确认清单里跑。
 *
 * 真正的发布仍由 Chrome 扩展在已登录的 x.com 会话里完成；本面板只负责「推送到草稿箱」
 * （POST 到本地 relay 队列）。
 */
import { ItemView, MarkdownView, Notice, TFile, WorkspaceLeaf, setIcon } from 'obsidian';
import {
  checkMarkdownStyle,
  domArticleScroll,
  linkArticleScroll,
  renderPreviewHtml,
  extractMermaidBlocks,
  mediaKindFromMime,
  MERMAID_SRC_PREFIX,
  X_ARTICLE_FORMAT_GUIDE,
} from '@kaitox/x-article';
import type { MermaidBlock } from '@kaitox/x-article';
import type { StyleReport } from '@kaitox/relay-protocol';
import { bytesToBase64 } from '@kaitox/relay-protocol';
import type KaitoxPlugin from './main.js';
import { resolveActiveNote, bytesToBlobUrl, type Resolved } from './resolve.js';
import { renderMermaidPng, renderMermaidSvgUrl } from './mermaid.js';
import product from '../../../branding/product.json';
import { PRODUCT_BADGE_DATA, PRODUCT_ICON_ID } from '../../../branding/mark.js';
import { makeCoverAsset } from '@kaitox/x-article';
import type { DraftAssetInput } from '@kaitox/relay-protocol';
import { cleanDialog } from './clean-dialog.js';
import { PushModal } from './pushModal.js';
import { xArticleComposeUrl } from './settings.js';
import { WechatModal } from './wechat-modal.js';
import { renderWechatArticle, renderWechatPreviewArticle } from './wechat-render.js';
import { canUseWechatImage, prepareWechatImage } from './wechat-media.js';
import {
  collectWechatParagraphExcerpts, DEFAULT_WECHAT_AI_LAYOUT_PROMPT, DEFAULT_WECHAT_AI_POLISH_PROMPT,
  DEFAULT_WECHAT_AI_REVIEW_PROMPT, describeWechatAiLayout, describeWechatLayoutDiff,
  getSuggestedWechatEdition, resolveWechatAiUrl,
  type WechatAiMode,
} from './wechat-ai.js';
import { WechatAiModal } from './wechat-ai-modal.js';
import {
  DEFAULT_WECHAT_FORMAT, normalizeWechatFormat, wechatSourceHash, WECHAT_PRESETS,
  type WechatFormat, type WechatLayout, type WechatTheme,
} from './wechat-layout.js';
import { mountWechatStudio } from './wechat-layout-panel.js';
import { readWechatChapters } from './wechat-sections.js';
import { mountWechatPhoneFrame } from './vendor/wechat-converter/phone-frame.js';
import { noteScrollSide } from './scroll-source.js';
import { extractWechatFormulas, WECHAT_MATH_PREFIX, type WechatFormula } from './wechat-math.js';

import { SessionDrafts } from './session-drafts.js';
import { articleNavigator, toolMenu, compareVersions, dualPreview, headlines, templateStudio } from './studio.js';
import { cropCover, imageManager, withImages, type Replacements } from './studio-media.js';
import { historyDialog, setup } from './studio-status.js';
import { openGuide, openReview, readingStats, unresolvedRefs } from './workbench-tools.js';

export const VIEW_TYPE_KAITOX = `${product.obsidianId}-publish-view`;

const CHANNELS = [
  { id: 'x', label: 'X 文章' },
  { id: 'wechat', label: '微信公众号' },
] as const;
type ChannelId = typeof CHANNELS[number]['id'];

export class KaitoxView extends ItemView {
  private plugin: KaitoxPlugin;
  private channelId: ChannelId = 'x';
  private wechatTheme: WechatTheme = 'classic';
  private wechatFormat: WechatFormat = DEFAULT_WECHAT_FORMAT;
  private wechatNarrow = true;
  private wechatLayoutOpen = false;
  private wechatDraftToolsOpen = false;
  private wechatLayoutFrame = 0;
  private scrollLinkEnabled = true;
  private scrollLink?: ReturnType<typeof linkArticleScroll>;
  private wechatStudio?: ReturnType<typeof mountWechatStudio>;
  private wechatWorking?: { body: string; layout?: WechatLayout };

  private rawNote?: Resolved;
  private sessions = new SessionDrafts<TFile>();
  private openingPush = false;
  private edits: Replacements = new Map();
  private headline?: { title: string; digest: string };
  private polished?: string;
  private undo: WechatLayout[] = [];
  private redo: WechatLayout[] = [];
  private progress!: HTMLProgressElement;
  private progressCleanup?: () => void;
  private currentFile: TFile | null = null;
  private resolved: Resolved | null = null;
  private report: StyleReport | null = null;

  /** src → 可显示的 blob URL（预览图片）。 */
  private imgUrlBySrc: Record<string, string> = {};
  private coverUrl?: string;
  private objectUrls: string[] = [];
  /** undefined = 用 frontmatter 封面；null = 用户移除了封面；对象 = 用户上传的封面。 */
  private coverOverride?: DraftAssetInput | null;

  // mermaid：与扩展一致，把 ```mermaid 围栏渲染成图（发布真值），而非当代码块。
  /** 提取 mermaid 后的正文（围栏 → mermaid:// 图片引用）；预览用它渲染。 */
  private previewMarkdown = '';
  private mermaidBlocks: MermaidBlock[] = [];
  /** mermaid src → SVG blob URL；缺键 = 渲染中，string = 就绪，null = 渲染失败。 */
  private mermaidUrls: Record<string, string | null> = {};
  private mermaidObjectUrls: string[] = [];
  private formulaUrls = new Map<string, string>();
  private formulaAssets = new Map<string, Promise<DraftAssetInput>>();
  /** 换笔记/换文件即自增，作废在途的 mermaid 异步渲染，避免旧图落到新预览上。 */
  private renderGen = 0;
  /** 正在渲染的代号（防同代重复起循环）；换代时新代照常启动、旧循环自行作废。 */
  private mermaidRenderingGen: number | null = null;
  /** 当前预览的正文容器（mermaid 就绪后就地重渲染这一块）。 */
  private articleHostEl: HTMLElement | null = null;

  private relayOnline = false;
  private xRulePopoverOpen = false;
  private xRuleTab: 'issues' | 'guide' = 'guide';
  private healthTimer = 0;
  private refreshTimer = 0;
  private busy = false;

  // DOM refs
  private focusButton!: HTMLButtonElement;
  private ctxEl!: HTMLElement;
  private dotEl!: HTMLElement;
  private relayLabel!: HTMLElement;
  private bodyEl!: HTMLElement;
  private coverInput!: HTMLInputElement;

  constructor(leaf: WorkspaceLeaf, plugin: KaitoxPlugin) {
    super(leaf);
    this.plugin = plugin;
    this.wechatTheme = plugin.settings.wechatDefaultTheme;
    this.wechatFormat = plugin.settings.wechatDefaultFormat;
  }

  getViewType(): string {
    return VIEW_TYPE_KAITOX;
  }
  getDisplayText(): string {
    return `${product.name} · 发布预览`;
  }
  getIcon(): string {
    return PRODUCT_ICON_ID;
  }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.contentEl.addClass('gaodu-workbench');
    this.buildChrome();

    this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.scheduleRefresh()));
    this.registerEvent(this.app.workspace.on('file-open', () => this.scheduleRefresh()));
    this.registerEvent(this.app.workspace.on('layout-change', () => this.bindScroll()));
    this.registerEvent(
      this.app.workspace.on('editor-change', (_editor, info) => {
        if (info?.file && info.file === this.currentFile) this.scheduleRefresh(500);
      }),
    );
    // Edits that don't go through the editor (another app, a sync tool) only show up on disk.
    this.registerEvent(
      this.app.vault.on('modify', (f) => {
        if (f === this.currentFile) this.scheduleRefresh(500);
      }),
    );

    this.registerDomEvent(document, 'click', (event: MouseEvent) => {
      if (!this.xRulePopoverOpen) return;
      const target = event.target as HTMLElement | null;
      if (target && !target.closest('.kx-x-ctx-wrap')) {
        this.xRulePopoverOpen = false;
        this.setContext(this.currentFile);
      }
    });
    this.registerDomEvent(document, 'keydown', (event: KeyboardEvent) => {
      if (event.key === 'Escape' && this.xRulePopoverOpen) {
        this.xRulePopoverOpen = false;
        this.setContext(this.currentFile);
      }
    });

    this.healthTimer = window.setInterval(() => void this.pingHealth(), 8000);
    this.registerInterval(this.healthTimer);
    void this.pingHealth();
    await this.refresh();
    if (this.plugin.settings.studioIntroduced === false) setup(this.plugin, () => this.openSettings(), true);
  }

  async onClose(): Promise<void> {
    this.sessions.clear();
    this.progressCleanup?.();
    this.scrollLink?.dispose();
    this.wechatStudio?.dispose();
    this.wechatStudio = undefined;
    window.cancelAnimationFrame(this.wechatLayoutFrame);
    this.renderGen++; // 作废在途 mermaid 渲染
    this.revokeUrls();
    this.revokeMermaidUrls();
    window.clearTimeout(this.refreshTimer);
  }

  // -------------------------------------------------------------------------
  // Chrome
  // -------------------------------------------------------------------------

  private buildChrome(): void {
    const root = this.contentEl;

    // hidden cover file input
    this.coverInput = root.createEl('input', {
      type: 'file',
      attr: { accept: 'image/*', style: 'display:none' },
    });
    this.coverInput.addEventListener('change', () => void this.onCoverFile());

    // toolbar
    const bar = root.createDiv({ cls: 'kx-toolbar' });

    const brand = bar.createDiv({ cls: 'kx-logo', attr: { title: `${product.name} · ${product.englishName}` } });
    brand.createEl('img', {
      cls: 'kx-logo-img', attr: { src: PRODUCT_BADGE_DATA, alt: '' },
    });
    brand.createSpan({ cls: 'kx-brand-name', text: product.name });
    brand.createSpan({ cls: 'kx-brand-sub', text: product.englishName });
    const seg = bar.createDiv({ cls: 'kx-seg kx-channel-seg', attr: { role: 'group', 'aria-label': '发布渠道' } });
    for (const ch of CHANNELS) {
      const b = seg.createEl('button', {
        cls: 'kx-seg-btn', text: ch.label,
        attr: { 'data-channel': ch.id, 'aria-pressed': String(ch.id === this.channelId) },
      });
      if (ch.id === this.channelId) b.addClass('is-on');
      b.onclick = () => this.setChannel(ch.id);
    }

    const right = bar.createDiv({ cls: 'kx-toolbar-right' });

    const scrollLink = right.createEl('button', {
      cls: 'kx-icon-btn kx-scroll-toggle',
      attr: { 'aria-label': '滚动联动', title: '同步滚动原文与预览', 'aria-pressed': String(this.scrollLinkEnabled) },
    });
    setIcon(scrollLink.createSpan({ cls: 'kx-ic' }), 'link-2');
    scrollLink.createSpan({ cls: 'kx-scroll-label', text: '联动' });
    scrollLink.onclick = () => {
      this.scrollLinkEnabled = !this.scrollLinkEnabled;
      scrollLink.setAttr('aria-pressed', String(this.scrollLinkEnabled));
      this.bindScroll();
      this.scrollLink?.alignToSource();
    };

    const tool = (title: string, icon: string, run: () => void) => {
      const button = right.createEl('button', { cls: 'kx-icon-btn', attr: { title, 'aria-label': title } });
      setIcon(button, icon);
      button.onclick = run;
      return button;
    };
    this.focusButton = tool('专注预览', 'maximize-2', () => this.focusPreview(!root.hasClass('gd-focus')));
    this.focusButton.setAttr('aria-pressed', 'false');
    tool('使用指南', 'circle-help', () => this.guide());
    const gear = right.createEl('button', { cls: 'kx-icon-btn', attr: { 'aria-label': '设置', title: '设置' } });
    setIcon(gear, 'settings');
    gear.onclick = () => this.openSettings();

    // context strip
    this.ctxEl = root.createDiv({ cls: 'kx-ctx' });

    this.progress = root.createEl('progress', { cls: 'gd-progress', attr: { max: '1', 'aria-label': '阅读进度' } });
    this.progress.value = 0;
    this.bodyEl = root.createDiv({ cls: 'kx-body' });

    const footer = root.createDiv({ cls: 'kx-wechat-footer kx-x-footer' });
    const status = footer.createDiv({ cls: 'kx-connection-status' });
    this.dotEl = status.createSpan({ cls: 'kx-dot is-off' });
    this.relayLabel = status.createSpan({ text: '本地中继未连接' });
    const push = footer.createEl('button', { cls: 'kx-wechat-send' });
    setIcon(push.createSpan({ cls: 'kx-ic' }), 'send');
    push.createSpan({ cls: 'gd-queue-label', text: '加入本地队列' });
    push.title = '加入队列后由浏览器扩展创建 X 草稿，可能自动打开编辑器并上传';
    push.onclick = () => void this.openPush();
  }

  // -------------------------------------------------------------------------
  // Data / refresh
  // -------------------------------------------------------------------------

  private bindProgress(): void {
    this.progressCleanup?.();
    const panel = this.previewScroller();
    const update = () => {
      const extent = panel.scrollHeight - panel.clientHeight;
      this.progress.value = extent > 0 ? panel.scrollTop / extent : 1;
      this.progress.title = '阅读进度 ' + Math.round(this.progress.value * 100) + '%';
    };
    const observer = new ResizeObserver(update);
    observer.observe(panel);
    if (this.articleHostEl) observer.observe(this.articleHostEl);
    panel.addEventListener('scroll', update, { passive: true });
    panel.addEventListener('load', update, true);
    this.progressCleanup = () => {
      observer.disconnect();
      panel.removeEventListener('scroll', update);
      panel.removeEventListener('load', update, true);
    };
    update();
  }

  private rememberLayout(): void {
    this.undo.push(structuredClone(this.getWechatLayout()));
    if (this.undo.length > 40) this.undo.shift();
    this.redo = [];
    this.updateUndo();
  }

  private updateUndo(): void {
    for (const [name, stack] of [['undo', this.undo], ['redo', this.redo]] as const) {
      const button = this.ctxEl.querySelector<HTMLButtonElement>('.gd-' + name);
      if (button) button.disabled = !stack.length;
    }
  }

  private restoreLayout(back: boolean): void {
    const layout = (back ? this.undo : this.redo).pop();
    if (!layout) return;
    (back ? this.redo : this.undo).push(structuredClone(this.getWechatLayout()));
    this.applyWechatLayout(layout);
    this.renderBody();
  }

  private openTemplates(brand = false): void {
    const file = this.currentFile;
    templateStudio(this.plugin, this.getWechatLayout(), layout => {
      if (!file || this.app.workspace.getActiveFile() !== file || this.currentFile !== file) return;
      this.rememberLayout();
      this.applyWechatLayout(layout);
      if (this.channelId === 'wechat') this.renderBody();
      else this.setChannel('wechat');
    }, brand);
  }

  private openTools(): void {
    const file = this.currentFile;
    const note = this.resolved;
    if (!file || !note) return;
    const valid = () => {
      const ok = file === this.currentFile && file === this.app.workspace.getActiveFile()
        && this.resolved?.sourceKey === note.sourceKey;
      if (!ok) new Notice('原稿已变更，请重新打开工具。');
      return ok;
    };
    const settings = () => this.openSettings();
    const cover = this.effectiveCover();
    toolMenu(this.app, [
      ['columns-2', '双栏预览', '对照 X 与公众号', () => {
        void this.renderWechatFormulas(this.getWechatNote(note).body, this.renderGen).then(() => {
          if (valid()) dualPreview(this.app, this.buildArticleHtml('x'), this.buildArticleHtml('wechat'), this.coverUrl);
        });
      }],
      ['eraser', '清理原稿', '预览差异、清理星号和重复标点', async () => {
        if (valid()) await cleanDialog(this.app, file, () => this.refreshNow(),
          this.hasDraftOverrides(file) || !!this.wechatWorking || this.undo.length > 0);
      }],
      ['list-tree', '文章导航', '目录、搜索与定位', () => {
        if (this.articleHostEl) articleNavigator(this.app, this.articleHostEl, this.previewScroller());
      }],
      ['layout-template', '模板库', '精选与收藏版式', () => this.openTemplates()],
      ['palette', '品牌定制', '配色、字体与默认样式', () => this.openTemplates(true)],
      ['images', '图片管理', '排序、替换、压缩', () => imageManager(this.app, this.rawNote ?? note, this.edits, changes => {
        if (!valid()) return;
        this.edits = changes;
        this.resolved = withImages(this.rawNote ?? note, changes);
        if (this.channelId === 'x') this.report = checkMarkdownStyle(note.body, { assetMap: this.resolved.assetMap });
        this.rebuildUrls();
        this.renderBody();
      })],
      ['crop', '裁切封面', cover ? '拖动构图与缩放' : '先选择一张封面', () => {
        if (cover) cropCover(this.app, cover, note, a => { if (valid()) this.setCover(a); });
        else this.review();
      }],
      ['type', '标题与摘要', '手动编辑或 AI 起草', () => {
        headlines(this.plugin, this.headline?.title ?? note.title, this.getWechatNote(note).body,
          this.headline?.digest ?? note.digest ?? '', (title, digest) => {
          if (!valid()) return;
          this.headline = title ? { title, digest } : undefined;
          this.renderBody();
        });
      }],
      ['git-compare', '版本对比', '原稿、润色稿与公众号稿', () => {
        const versions: [string, string][] = [['原稿', note.body]];
        if (this.polished) versions.push(['最近采纳的润色', this.polished]);
        const saved = this.plugin.getWechatEdition(file.path);
        if (saved) versions.push(['已存公众号稿', saved.body]);
        versions.push(['当前公众号稿', this.getWechatNote(note).body]);
        compareVersions(this.app, versions);
      }],
      ['clipboard-copy', '复制正文', '纯文字，不含图片', async () => {
        const host = this.articleHostEl;
        if (!host) return;
        const copy = host.cloneNode(true) as HTMLElement;
        copy.querySelectorAll('.xp-title,.kx-wechat-title,.kx-x-inline-flag,script,style').forEach(n => n.remove());
        copy.querySelectorAll('p,h1,h2,h3,h4,h5,h6,li,tr,blockquote,br,pre,figcaption').forEach(n => n.after('\n'));
        copy.querySelectorAll('td,th').forEach(n => n.after('\t'));
        const text = copy.textContent?.replace(/\n{3,}/g, '\n\n').trim();
        if (!text) throw new Error('没有可复制的文字。');
        await navigator.clipboard.writeText(text);
        new Notice('已复制当前预览的正文文字。');
      }],
      ['history', '发稿历史', '查找队列与草稿', () => historyDialog(this.plugin)],
      ['activity', '环境诊断', '中继、扩展、公众号与 AI', () => setup(this.plugin, settings)],
      ['compass', '新手向导', '从安装到第一篇文章', () => setup(this.plugin, settings, true)],
    ]);
  }

  private focusPreview(active: boolean): void {
    this.contentEl.toggleClass('gd-focus', active);
    const title = active ? '退出专注预览' : '专注预览';
    this.focusButton.title = title;
    this.focusButton.setAttr('aria-label', title);
    this.focusButton.setAttr('aria-pressed', String(active));
    this.focusButton.empty();
    setIcon(this.focusButton, active ? 'minimize-2' : 'maximize-2');
    this.xRulePopoverOpen = false;
    this.wechatStudio?.setOpen(false);
    this.setContext(this.currentFile);
  }

  private guide(): void {
    openGuide(this.app, this.channelId === 'wechat', () => this.openSettings());
  }

  private review(): void {
    const note = this.resolved;
    const file = this.currentFile;
    if (!note || !file) return;
    const wx = this.channelId === 'wechat';
    openReview(this.app, {
      note: { ...(wx ? this.getWechatNote(note) : note), ...this.headline }, wx, cover: this.effectiveCover(),
      changedImages: this.edits.size, headline: !!this.headline, override: this.coverOverride, issues: this.report?.issues.length ?? 0,
      connection: wx ? (this.plugin.hasWechatCredentials() ? '已配置接口，实际连接请在设置中测试。' : '未配置接口，可复制图文到公众号编辑器。')
        : (this.relayOnline ? (this.plugin.settings.openXAfterPush
          ? '中继在线。入队后会打开 X，扩展可自动上传。请先核对浏览器登录账号。'
          : '中继在线。入队后请到 X 编辑器确认草稿。') : '中继未连接，请启动服务并核对地址。'),
      choose: image => {
        if (file !== this.currentFile || file !== this.app.workspace.getActiveFile()) return;
        this.setCover(image && makeCoverAsset(image.bytes, image.mime, image.fileName,
          new Set(this.resolved?.assets.map(a => a.fileName))));
      },
      upload: () => { if (file === this.currentFile) this.coverInput.click(); },
      settings: () => this.openSettings(),
      rules: () => {
        this.xRulePopoverOpen = true;
        this.xRuleTab = 'issues';
        this.setContext(this.currentFile);
      },
    });
  }

  private scheduleRefresh(delay = 250): void {
    window.clearTimeout(this.refreshTimer);
    this.refreshTimer = window.setTimeout(() => void this.refresh(), delay);
  }

  private resetEdits(): void {
    this.edits = new Map();
    this.headline = undefined;
    this.polished = undefined;
    this.undo = [];
    this.redo = [];
    this.wechatWorking = undefined;
  }

  private parkSession(): void {
    if (!this.currentFile || !this.rawNote || !(this.hasDraftOverrides(this.currentFile) ||
      this.wechatWorking || this.undo.length || this.redo.length)) return;
    const kept = this.sessions.save(this.currentFile, {
      source: this.rawNote.sourceKey, layout: structuredClone(this.getWechatLayout()),
      body: this.wechatWorking?.body, polished: this.polished, headline: this.headline,
      cover: this.coverOverride, edits: this.edits, undo: this.undo, redo: this.redo,
    });
    if (!kept) new Notice('临时稿超过 48 MB，未在内存中保留。');
  }

  private async refresh(): Promise<void> {
    if (this.busy) {
      this.scheduleRefresh(200);
      return;
    }
    const active = this.app.workspace.getActiveFile();
    const file = active?.extension === 'md' ? active : null;
    const fileChanged = file !== this.currentFile;
    if (fileChanged) {
      this.parkSession();
      this.currentFile = file;
      this.rawNote = undefined;
      this.resolved = null;
      this.report = null;
      this.xRulePopoverOpen = false;
      this.coverOverride = undefined;
      this.resetEdits();
      this.wechatTheme = this.plugin.settings.wechatDefaultTheme;
      this.wechatFormat = this.plugin.settings.wechatDefaultFormat;
    }
    if (!file) {
      this.revokeUrls();
      this.resetMermaid('');
      this.setContext(null);
      this.renderEmpty();
      return;
    }
    this.busy = true;
    try {
      const raw = await resolveActiveNote(this.app, file);
      if (this.app.workspace.getActiveFile() !== file) { this.scheduleRefresh(); return; }
      if (!this.rawNote) {
        const draft = this.sessions.take(file, raw.sourceKey);
        if (draft) {
          this.edits = draft.edits;
          this.headline = draft.headline;
          this.coverOverride = draft.cover;
          this.polished = draft.polished;
          this.undo = draft.undo;
          this.redo = draft.redo;
          if (draft.body !== undefined) this.wechatWorking = { body: draft.body };
          this.applyWechatLayout(draft.layout);
          new Notice('已恢复本次会话中的临时稿，请在发送前核对。');
        } else if (draft === null) new Notice('原稿已变化，已跳过旧临时稿。');
      } else if (this.rawNote.sourceKey !== raw.sourceKey) {
        if (this.edits.size || this.headline || this.wechatWorking) new Notice('原稿已变化，已重置临时图片、标题和公众号正文。');
        this.resetEdits();
      }
      this.rawNote = raw;
      const resolved = withImages(raw, this.edits);
      this.resolved = resolved;
      this.report = this.channelId === 'x'
        ? checkMarkdownStyle(resolved.body, { assetMap: resolved.assetMap }) : null;
      this.rebuildUrls();
      this.resetMermaid(resolved.body);
      this.renderBody(!fileChanged);
      this.maybeRenderMermaids();
      if (this.channelId === 'wechat') void this.renderWechatFormulas(resolved.body, this.renderGen);
    } catch (e) {
      this.resolved = null;
      this.report = null;
      this.resetMermaid('');
      this.setContext(file);
      this.renderError(errMsg(e));
    } finally {
      this.busy = false;
    }
  }

  /** 换文件/解析后重置 mermaid 状态：作废在途渲染、撤旧图、重新提取围栏。 */
  private resetMermaid(body: string): void {
    this.renderGen++;
    this.revokeMermaidUrls();
    this.mermaidUrls = {};
    this.formulaUrls.clear();
    this.articleHostEl = null;
    const { markdown, blocks } = extractMermaidBlocks(body, true);
    this.previewMarkdown = markdown;
    this.mermaidBlocks = blocks;
  }

  private revokeMermaidUrls(): void {
    for (const u of this.mermaidObjectUrls) URL.revokeObjectURL(u);
    this.mermaidObjectUrls = [];
  }

  /** 用当前 resolved 的字节重建 blob URL（先撤销旧的）。 */
  private rebuildUrls(): void {
    this.revokeUrls();
    this.imgUrlBySrc = {};
    if (!this.resolved) return;
    for (const a of this.resolved.assets) {
      const url = bytesToBlobUrl(a.bytes, a.mime);
      this.imgUrlBySrc[a.src] = url;
      this.objectUrls.push(url);
    }
    const cover = this.effectiveCover();
    if (cover) {
      this.coverUrl = bytesToBlobUrl(cover.bytes, cover.mime);
      this.objectUrls.push(this.coverUrl);
    } else {
      this.coverUrl = undefined;
    }
  }

  private revokeUrls(): void {
    for (const u of this.objectUrls) URL.revokeObjectURL(u);
    this.objectUrls = [];
  }

  /** 生效封面：用户覆盖优先（null = 主动移除），否则用 frontmatter 解析出的。 */
  private effectiveCover(): DraftAssetInput | undefined {
    if (this.coverOverride !== undefined) return this.coverOverride ?? undefined;
    return this.resolved?.cover;
  }

  private setContext(file: TFile | null): void {
    this.ctxEl.empty();
    this.contentEl.toggleClass('gd-no-note', !this.resolved);
    this.contentEl.querySelector('.gd-queue-label')?.setText(
      this.plugin.settings.openXAfterPush ? '入队并打开 X' : '加入本地队列',
    );
    const icon = this.ctxEl.createSpan({ cls: 'kx-ic' });
    setIcon(icon, 'file-text');
    if (!file) {
      this.ctxEl.createSpan({ text: '未打开 Markdown 笔记' });
      return;
    }
    this.ctxEl.createSpan({ cls: 'kx-ctx-note', text: file.basename, attr: { title: file.path } });
    if (!this.resolved) return;
    const note = this.channelId === 'wechat' ? this.getWechatNote(this.resolved) : this.resolved;
    const { count, minutes } = readingStats(note.body);
    this.ctxEl.createSpan({ cls: 'kx-ctx-count', text: '约 ' + count.toLocaleString() + ' 字 · ' + minutes + ' 分钟',
      attr: { title: '按每分钟 400 字估算阅读时间' } });
    const adjusted = this.hasDraftOverrides(file);
    const tools = this.ctxEl.createEl('button', { cls: 'gd-check gd-launch', attr: {
      title: adjusted ? '有临时调整，发稿前请核对标题和图片' : '创作工具',
    } });
    tools.toggleClass('gd-adjusted', adjusted);
    setIcon(tools.createSpan('kx-ic'), 'layout-grid');
    tools.createSpan({ text: '创作工具' });
    tools.onclick = () => this.openTools();
    if (this.channelId === 'wechat') {
      const templates = this.ctxEl.createEl('button', { cls: 'gd-check gd-quick-template', text: '模板库' });
      templates.onclick = () => this.openTemplates();
      for (const back of [true, false]) {
        const label = back ? '撤销排版' : '重做排版';
        const b = this.ctxEl.createEl('button', { cls: 'gd-check gd-' + (back ? 'undo' : 'redo'),
          attr: { title: label, 'aria-label': label } });
        setIcon(b.createSpan('kx-ic'), back ? 'undo-2' : 'redo-2');
        b.onclick = () => this.restoreLayout(back);
      }
      this.updateUndo();
    }
    const missing = unresolvedRefs(note, this.coverOverride).length;
    const check = this.ctxEl.createEl('button', {
      cls: 'gd-check' + (missing ? ' gd-warning' : ''),
      attr: { title: '发稿检查 · 查看正文附件、选择封面、复制标题' },
    });
    setIcon(check.createSpan({ cls: 'kx-ic' }), missing ? 'alert-triangle' : 'list-checks');
    check.createSpan({ text: missing ? missing + ' 个引用异常' : '发稿检查' });
    check.onclick = () => this.review();
    if (this.channelId === 'x') {
      this.renderXContextRule(this.ctxEl);
    }
  }

  /** X 文章右上角兼容注释与悬浮规则说明（不影响正文居中排版）。 */
  private renderXContextRule(parent: HTMLElement): void {
    const wrap = parent.createDiv({ cls: 'kx-x-ctx-wrap' });
    const issues = this.report?.issues ?? [];
    const counts = this.report?.counts ?? { error: 0, warning: 0, info: 0 };
    const badCount = counts.error + counts.warning;

    const pillCls = badCount > 0 ? 'is-bad' : counts.info > 0 ? 'is-info' : 'is-ok';
    const label = badCount > 0
      ? `格式 · ${badCount} 处待查`
      : counts.info > 0
        ? `格式 · ${counts.info} 条提示`
        : '格式规则';

    const btn = wrap.createEl('button', {
      cls: `kx-x-rule-pill ${pillCls}`,
      attr: {
        type: 'button',
        'aria-expanded': String(this.xRulePopoverOpen),
        title: '查看当前文稿 X 平台兼容性与格式规则说明',
      },
    });
    btn.createSpan({ text: label });
    btn.createSpan({ cls: 'kx-x-caret', text: this.xRulePopoverOpen ? '▴' : '▾' });
    btn.onclick = (event) => {
      event.stopPropagation();
      if (!this.xRulePopoverOpen) {
        this.xRuleTab = issues.length > 0 ? 'issues' : 'guide';
      }
      this.xRulePopoverOpen = !this.xRulePopoverOpen;
      this.setContext(this.currentFile);
    };

    if (!this.xRulePopoverOpen) return;

    const pop = wrap.createDiv({ cls: 'kx-x-popover', attr: { role: 'dialog', 'aria-label': 'X 平台格式兼容说明' } });
    pop.onclick = (e) => e.stopPropagation();

    const head = pop.createDiv({ cls: 'kx-x-pop-head' });
    const tabBar = head.createDiv({ cls: 'kx-seg kx-x-pop-tabs' });
    const addTab = (key: 'issues' | 'guide', text: string) => {
      const tb = tabBar.createEl('button', {
        cls: `kx-seg-btn${this.xRuleTab === key ? ' is-on' : ''}`,
        text,
        attr: { type: 'button' },
      });
      tb.onclick = () => {
        this.xRuleTab = key;
        this.setContext(this.currentFile);
      };
    };
    if (issues.length > 0) addTab('issues', `本篇检测 (${issues.length})`);
    addTab('guide', 'X 平台规则说明');

    const closeBtn = head.createEl('button', { cls: 'kx-x-pop-close', text: '✕', attr: { type: 'button', 'aria-label': '关闭' } });
    closeBtn.onclick = () => {
      this.xRulePopoverOpen = false;
      this.setContext(this.currentFile);
    };

    const body = pop.createDiv({ cls: 'kx-x-pop-body' });

    if (this.xRuleTab === 'issues' && issues.length > 0) {
      body.createDiv({
        cls: 'kx-x-compat-note',
        text: '以下位置在正文预览中已标红/标黄提示；点击条目可跳转到对应位置，推送时可勾选自动兼容清理（不改原笔记）。',
      });
      for (const [idx, issue] of issues.entries()) {
        const isRed = issue.severity === 'error' || issue.severity === 'warning';
        const row = body.createEl('button', {
          cls: `kx-x-issue-row is-clickable is-${issue.severity}`,
          attr: { type: 'button' },
        });
        const msgRow = row.createDiv({ cls: 'kx-x-issue-msg' });
        msgRow.createSpan({
          cls: `kx-review-tag is-${isRed ? 'error' : 'info'}`,
          text: issue.severity === 'error' ? '错误' : issue.severity === 'warning' ? '不支持' : '提示',
        });
        msgRow.createSpan({ text: issue.message });
        const meta: string[] = [];
        if (issue.line) meta.push(`第 ${issue.line} 行`);
        if (issue.suggestion) meta.push(issue.suggestion);
        if (meta.length) row.createDiv({ cls: 'kx-x-issue-meta', text: meta.join(' · ') });
        row.onclick = () => {
          this.xRulePopoverOpen = false;
          this.setContext(this.currentFile);
          this.scrollToXIssue(idx, issue.line);
        };
      }
      return;
    }

    body.createDiv({
      cls: 'kx-x-compat-note',
      text: 'X 文章采用平台统一固定样式（与公众号自由排版不同）。不支持的内容会在正文预览里直接标红提醒：',
    });
    const renderGroup = (title: string, tone: 'error' | 'warn' | 'ok', items: typeof X_ARTICLE_FORMAT_GUIDE.unsupported) => {
      const grp = body.createDiv({ cls: 'kx-x-guide-group' });
      grp.createDiv({ cls: `kx-x-guide-head is-${tone}`, text: title });
      for (const item of items) {
        const row = grp.createDiv({ cls: 'kx-x-guide-item' });
        const top = row.createDiv({ cls: 'kx-x-guide-top' });
        top.createEl('strong', { text: item.name });
        top.createEl('code', { cls: 'kx-x-guide-syntax', text: item.syntax });
        row.createDiv({ cls: 'kx-x-guide-desc', text: item.behavior });
      }
    };
    renderGroup('✕ 不支持 / 会丢内容或原样露馅（正文中标红）', 'error', X_ARTICLE_FORMAT_GUIDE.unsupported);
    renderGroup('⚠ 有局限 / 会降级（留意表格与行内代码）', 'warn', X_ARTICLE_FORMAT_GUIDE.limited);
    renderGroup('✓ 原生完美支持', 'ok', X_ARTICLE_FORMAT_GUIDE.supported);
  }

  private scrollToXIssue(issueIdx: number, line?: number): void {
    const host = this.articleHostEl;
    if (!host) return;
    let target = host.querySelector<HTMLElement>(`[data-kx-issue-idx="${issueIdx}"]`);
    if (!target && line !== undefined) {
      const anchor = (line - 1) + (this.resolved?.sourceLineOffset ?? 0);
      target = host.querySelector<HTMLElement>(`[data-kx-line="${anchor}"]`);
    }
    if (!target) return;
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    target.classList.remove('kx-x-issue-pulse');
    void target.offsetWidth;
    target.classList.add('kx-x-issue-pulse');
  }

  // -------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------

  private renderBody(preserveScroll = true): void {
    if (!this.resolved) {
      this.renderEmpty();
      return;
    }
    const previous = preserveScroll ? this.bodyEl.querySelector<HTMLElement>('.kx-wechat-article') ?? this.bodyEl : null;
    const priorLine = previous && previous.scrollTop > 1 ? domArticleScroll(previous).lineAt(previous.scrollTop) : undefined;
    const priorTop = previous?.scrollTop ?? 0;
    this.scrollLink?.dispose();
    this.wechatStudio?.dispose();
    this.wechatStudio = undefined;
    this.bodyEl.empty();
    this.setContext(this.currentFile);
    this.renderPreview();
    this.bindProgress();
    this.bindScroll();
    if (priorLine !== undefined) this.restorePreviewLine(priorLine);
    else if (priorTop > 1) this.previewScroller().scrollTop = priorTop;
    else this.scrollLink?.alignToSource();
  }

  private previewScroller(): HTMLElement {
    return this.channelId === 'wechat' && this.articleHostEl ? this.articleHostEl : this.bodyEl;
  }

  private bindScroll(): void {
    this.scrollLink?.dispose();
    this.scrollLink = undefined;
    const host = this.articleHostEl;
    const file = this.currentFile;
    if (!this.scrollLinkEnabled || !host?.isConnected || !file) return;
    const workspace = this.app.workspace;
    const recent = workspace.getMostRecentLeaf()?.view;
    const candidates = [workspace.getActiveViewOfType(MarkdownView), recent,
      ...workspace.getLeavesOfType('markdown').map(({ view }) => view)];
    for (const view of candidates) {
      if (!(view instanceof MarkdownView) || view.file?.path !== file.path) continue;
      const source = noteScrollSide(view);
      if (!source?.scroller.isConnected || !source.scroller.clientHeight) continue;
      this.scrollLink = linkArticleScroll(source, domArticleScroll(this.previewScroller(), host));
      break;
    }
  }

  private restorePreviewLine(line: number): void {
    if (this.scrollLink) this.scrollLink.restorePreviewLine(line);
    else {
      const element = this.previewScroller();
      const top = domArticleScroll(element).topAt(line);
      if (top !== undefined) element.scrollTop = top;
    }
  }

  private renderPreview(): void {
    if (this.channelId === 'wechat') {
      this.renderWechatWorkspace();
      return;
    }
    const wrap = this.bodyEl.createDiv({ cls: 'kx-preview-wrap' });
    const card = wrap.createDiv({ cls: 'kx-card' });

    // cover hero
    const hero = card.createDiv({ cls: 'kx-cover-hero' });
    if (this.coverUrl) {
      hero.createEl('img', { cls: 'kx-cover-img', attr: { src: this.coverUrl, alt: '' } });
      const replace = hero.createEl('button', { cls: 'kx-cover-btn kx-cover-replace', text: '更换封面' });
      replace.onclick = () => this.coverInput.click();
      const remove = hero.createEl('button', { cls: 'kx-cover-btn kx-cover-remove', text: '移除封面' });
      remove.onclick = () => this.setCover(null);
    } else {
      const add = hero.createEl('button', { cls: 'kx-cover-add' });
      const ic = add.createSpan({ cls: 'kx-ic' });
      setIcon(ic, 'image-plus');
      add.createSpan({ text: '本地选图' });
      hero.createSpan({ cls: 'gd-ratio', text: '封面  5∶2' });
      if (this.resolved?.assets.some(canUseWechatImage)) {
        hero.createEl('button', { cls: 'kx-cover-add', text: '从正文选' }).onclick = () => this.review();
      }
      add.onclick = () => this.coverInput.click();
    }

    // article (WYSIWYG X preview)
    const host = card.createDiv({ cls: 'kx-article-host' });
    this.articleHostEl = host;
    this.setArticleHtml(host);
  }

  private getWechatLayout(): WechatLayout {
    return this.wechatWorking?.layout ?? { theme: this.wechatTheme, format: this.wechatFormat };
  }

  private applyWechatLayout(layout: WechatLayout): void {
    this.wechatTheme = layout.theme;
    this.wechatFormat = normalizeWechatFormat(layout.format);
    if (this.wechatWorking) this.wechatWorking.layout = { ...layout, format: this.wechatFormat };
    else if ((layout.sections?.length || layout.accents?.length) && this.resolved) {
      this.wechatWorking = { body: this.resolved.body, layout: { ...layout, format: this.wechatFormat } };
    }
  }

  private getWechatNote(note: Resolved): Resolved {
    return this.wechatWorking ? { ...note, body: this.wechatWorking.body } : note;
  }

  private getFormulaAsset(formula: WechatFormula, index: number): Promise<DraftAssetInput> {
    const existing = this.formulaAssets.get(formula.source);
    if (existing) return existing;
    const promise = import('./wechat-math-engine.js').then(async ({ wechatFormulaPng }) => ({
      key: formula.source, src: formula.source, fileName: `formula-${index + 1}.png`,
      mime: 'image/png', bytes: await wechatFormulaPng(formula.tex, formula.display),
    })).catch(() => {
      if (this.formulaAssets.get(formula.source) === promise) this.formulaAssets.delete(formula.source);
      throw new Error(`第 ${index + 1} 个公式无法转成图片，请检查 LaTeX 语法。`);
    });
    this.formulaAssets.set(formula.source, promise);
    return promise;
  }

  private async renderWechatFormulas(body: string, generation: number): Promise<void> {
    const formulas = extractWechatFormulas(body);
    const used = new Set(formulas.map((formula) => formula.source));
    for (const key of this.formulaAssets.keys()) {
      if (!used.has(key)) this.formulaAssets.delete(key);
    }
    for (const [index, formula] of formulas.entries()) {
      if (this.formulaUrls.has(formula.source)) continue;
      try {
        const asset = await this.getFormulaAsset(formula, index);
        if (generation !== this.renderGen) return;
        const url = bytesToBlobUrl(asset.bytes, asset.mime);
        this.formulaUrls.set(formula.source, url);
        this.mermaidObjectUrls.push(url);
        this.refreshArticleHtml();
      } catch {
        if (generation !== this.renderGen) return;
        // Keep TeX visible in the preview if a formula cannot be rendered.
      }
    }
  }

  private async withWechatGraphics(note: Resolved): Promise<Resolved> {
    const { blocks } = extractMermaidBlocks(note.body);
    const formulas = extractWechatFormulas(note.body);
    if (!blocks.length && !formulas.length) return note;
    const assets = [...note.assets];
    for (const [index, block] of blocks.entries()) {
      try {
        const { bytes, mimeType } = await renderMermaidPng(block.code);
        assets.push({
          key: block.src, src: block.src, fileName: `mermaid-${index + 1}.png`, mime: mimeType, bytes,
        });
      } catch {
        throw new Error(`第 ${index + 1} 个 Mermaid 图表无法转成图片，请检查图表语法。`);
      }
    }
    for (const [index, formula] of formulas.entries()) {
      assets.push(await this.getFormulaAsset(formula, index));
    }
    return { ...note, assets };
  }

  private renderWechatWorkspace(): void {
    const toolbar = this.bodyEl.createDiv({ cls: 'kx-wechat-tools kx-v4-topband' });
    const row = toolbar.createDiv({ cls: 'kx-wechat-tools-row kx-v4-tools-row' });
    const modes = row.createDiv({ cls: 'kx-seg', attr: { role: 'group', 'aria-label': '公众号预览尺寸' } });
    const phone = modes.createEl('button', { cls: 'kx-seg-btn', text: '手机' });
    const wide = modes.createEl('button', { cls: 'kx-seg-btn', text: '宽屏' });
    row.createSpan({ cls: 'kx-v4-sep', attr: { 'aria-hidden': 'true' } });

    const quickbarSlot = row.createDiv({ cls: 'kx-v4-quickbar-slot' });

    const rightTools = row.createDiv({ cls: 'kx-v4-right-tools' });
    this.renderWechatDraftTools(toolbar, rightTools);
    const layoutButton = rightTools.createEl('button', {
      cls: 'kx-v4-studio-btn',
      attr: { type: 'button', 'aria-expanded': String(this.wechatLayoutOpen) },
    });
    setIcon(layoutButton.createSpan({ cls: 'kx-ic' }), 'sliders-horizontal');
    const layoutBtnLabel = layoutButton.createSpan({ text: this.wechatLayoutOpen ? '收起排版' : '排版设置' });

    const workspace = this.bodyEl.createDiv({ cls: 'kx-wechat-workspace' });

    const canvas = workspace.createDiv({ cls: 'kx-wechat-canvas' });
    const page = canvas.createDiv({ cls: 'kx-wechat-page' });
    const { article: host, chrome } = mountWechatPhoneFrame(page);
    this.articleHostEl = host;
    this.setArticleHtml(host);

    const scrim = workspace.createDiv({ cls: 'kx-v4-scrim' });
    const drawer = workspace.createEl('aside', {
      cls: 'kx-wechat-layout kx-v4-drawer',
      attr: { 'aria-label': '公众号排版设置' },
    });
    const note = this.resolved && this.getWechatNote(this.resolved);
    this.wechatStudio = mountWechatStudio({
      app: this.app,
      quickbarEl: quickbarSlot,
      drawerEl: drawer,
      scrimEl: scrim,
      initial: this.getWechatLayout(),
      initialOpen: this.wechatLayoutOpen,
      chapters: note ? readWechatChapters(note.body, note.title) : [],
      actions: {
        change: (layout) => {
          this.rememberLayout();
          this.applyWechatLayout(layout);
          window.cancelAnimationFrame(this.wechatLayoutFrame);
          this.wechatLayoutFrame = window.requestAnimationFrame(() => this.refreshArticleHtml());
        },
        setDefault: (layout, name) => this.saveWechatDefault(layout, name),
        defaultLayoutName: () => this.plugin.settings.wechatDefaultLayoutName ?? '',
        defaultTheme: () => this.plugin.settings.wechatDefaultTheme,
        defaultFormat: () => this.plugin.settings.wechatDefaultFormat,
        savedLayouts: () => this.plugin.settings.wechatSavedLayouts,
        saveSavedLayout: (name, layout, options) => this.plugin.updateWechatSavedLayout(name, layout, options),
        renameSavedLayout: (oldName, newName) => this.plugin.renameWechatSavedLayout(oldName, newName),
        deleteSavedLayout: (name) => this.plugin.updateWechatSavedLayout(name),
        onDrawerOpenChange: (open) => {
          this.wechatLayoutOpen = open;
          layoutButton.setAttr('aria-expanded', String(open));
          layoutBtnLabel.setText(open ? '收起排版' : '排版设置');
        },
      },
    });
    layoutButton.onclick = () => this.wechatStudio?.setOpen(!this.wechatLayoutOpen);

    const setPreviewMode = (narrow: boolean) => {
      const line = host.scrollTop > 1 ? domArticleScroll(host).lineAt(host.scrollTop) : undefined;
      this.wechatNarrow = narrow;
      canvas.toggleClass('is-phone', narrow);
      page.toggleClass('is-phone', narrow);
      for (const part of chrome) part.hidden = !narrow;
      for (const [button, active] of [[phone, narrow], [wide, !narrow]] as const) {
        button.toggleClass('is-on', active);
        button.setAttr('aria-pressed', String(active));
      }
      if (line !== undefined) this.restorePreviewLine(line);
    };
    phone.onclick = () => setPreviewMode(true);
    wide.onclick = () => setPreviewMode(false);
    setPreviewMode(this.wechatNarrow);

    const footer = this.bodyEl.createDiv({ cls: 'kx-wechat-footer' });
    const ai = footer.createDiv({ cls: 'kx-wechat-footer-group' });
    const review = ai.createEl('button', {
      cls: 'kx-ai-review-btn',
      attr: { type: 'button', title: '检查错别字、漏字、标点、病句与合规提醒' },
    });
    setIcon(review.createSpan({ cls: 'kx-ic' }), 'check-circle');
    review.createSpan({ text: 'AI 检阅' });
    review.onclick = () => void this.openWechatAi('review');
    const polish = ai.createEl('button', { text: 'AI 润色', attr: { type: 'button' } });
    polish.onclick = () => void this.openWechatAi('polish');
    const aiLayout = ai.createEl('button', { cls: 'kx-ai-action', attr: { type: 'button' } });
    setIcon(aiLayout.createSpan({ cls: 'kx-ic' }), 'sparkles');
    aiLayout.createSpan({ text: 'AI 排版' });
    aiLayout.onclick = () => void this.openWechatAi('layout');
    const output = footer.createDiv({ cls: 'kx-wechat-footer-group kx-wechat-output' });
    output.createEl('button', { text: '复制图文' }).onclick = () => void this.copyWechatArticle();
    const draft = output.createEl('button', { cls: 'kx-wechat-send' });
    setIcon(draft.createSpan({ cls: 'kx-ic' }), 'send');
    draft.createSpan({ text: '发送到草稿箱' });
    draft.onclick = () => void this.openPush();
    if (!this.plugin.hasWechatCredentials()) {
      const status = footer.createDiv({ cls: 'kx-wechat-account-status' });
      const connection = status.createSpan({ cls: 'kx-connection-status' });
      connection.createSpan({ cls: 'kx-dot is-off' });
      connection.createSpan({ text: '公众号未连接' });
      status.createEl('button', { text: '配置接口' }).onclick = () => this.openSettings();
    }
  }

  private renderWechatDraftTools(toolbar: HTMLElement, row: HTMLElement): void {
    const toggle = row.createEl('button', {
      cls: 'kx-wechat-tool-button kx-wechat-draft-toggle kx-v4-draft-btn',
      attr: { type: 'button', 'aria-expanded': String(this.wechatDraftToolsOpen), 'aria-label': '稿件与封面', title: '稿件与封面' },
    });
    setIcon(toggle.createSpan({ cls: 'kx-ic' }), 'folder-open');
    toggle.createSpan({ cls: 'kx-draft-label', text: '稿件与封面' });
    const tools = toolbar.createDiv({ cls: 'kx-wechat-draft-tools' });
    tools.hidden = !this.wechatDraftToolsOpen;
    toggle.onclick = () => {
      this.wechatDraftToolsOpen = !this.wechatDraftToolsOpen;
      toggle.setAttr('aria-expanded', String(this.wechatDraftToolsOpen));
      tools.hidden = !this.wechatDraftToolsOpen;
    };
    if (this.coverUrl) {
      tools.createEl('img', { attr: { src: this.coverUrl, alt: '当前封面' } });
      tools.createEl('button', { text: '移除封面' }).onclick = () => this.setCover(null);
    }
    tools.createEl('button', { text: this.coverUrl ? '更换封面' : '选择本地封面' }).onclick = () => this.coverInput.click();
    tools.createEl('button', { text: '检查与选图' }).onclick = () => this.review();
    tools.createEl('button', { text: '保存公众号稿', attr: { title: '本地保存正文、标题、摘要和版式。图片调整和封面仅在本次会话暂存' } }).onclick = () => void this.saveWechatWorking();
    if (this.currentFile && this.plugin.getWechatEdition(this.currentFile.path)) {
      tools.createEl('button', { text: '载入已保存稿' }).onclick = () => void this.loadWechatWorking();
    }
    if (this.wechatWorking) {
      tools.createEl('button', { text: '恢复原稿排版' }).onclick = () => {
        this.rememberLayout();
        this.wechatWorking = undefined;
        this.wechatTheme = this.plugin.settings.wechatDefaultTheme;
        this.wechatFormat = this.plugin.settings.wechatDefaultFormat;
        this.renderBody();
      };
    }
  }

  private async saveWechatDefault(targetLayout = this.getWechatLayout(), defaultName = ''): Promise<void> {
    const settings = this.plugin.settings;
    const previousTheme = settings.wechatDefaultTheme;
    const previousFormat = settings.wechatDefaultFormat;
    const previousName = settings.wechatDefaultLayoutName;
    settings.wechatDefaultTheme = targetLayout.theme;
    settings.wechatDefaultFormat = normalizeWechatFormat(targetLayout.format);
    settings.wechatDefaultLayoutName = defaultName;
    try {
      await this.plugin.saveSettings();
      const label = defaultName || WECHAT_PRESETS[settings.wechatDefaultFormat.preset].label;
      new Notice(`后续新笔记默认使用「${label}」。`);
    } catch {
      settings.wechatDefaultTheme = previousTheme;
      settings.wechatDefaultFormat = previousFormat;
      settings.wechatDefaultLayoutName = previousName;
      new Notice('默认格式保存失败，请检查笔记库的写入权限。');
    }
  }

  private async refreshSameNote(): Promise<void> {
    const file = this.currentFile;
    const key = this.rawNote?.sourceKey;
    await this.refreshNow();
    if (!file || this.currentFile !== file || this.app.workspace.getActiveFile() !== file ||
        !this.resolved || this.resolved.sourceKey !== key) {
      throw new Error('笔记已切换或原稿刚刚变更，请核对最新预览后重试。');
    }
  }

  private async saveWechatWorking(): Promise<void> {
    try {
      await this.refreshSameNote();
      const original = this.resolved;
      const file = this.currentFile;
      if (!original || !file || this.channelId !== 'wechat') return;
      const layout = this.getWechatLayout();
      const body = this.getWechatNote(original).body;
      const sourceHash = await wechatSourceHash(original.title, original.body);
      if (this.resolved !== original || file !== this.app.workspace.getActiveFile()) throw new Error('预览发生变化，请重试。');
      await this.plugin.saveWechatEdition(file.path, { body, layout, sourceHash, headline: this.headline ?? null });
      if (this.currentFile === file && this.channelId === 'wechat') this.renderBody();
      new Notice('已保存公众号稿和版式。临时封面及图片调整不随稿件保存。');
    } catch (error) {
      new Notice(`保存公众号稿失败：${errMsg(error)}`, 8000);
    }
  }

  private async loadWechatWorking(): Promise<void> {
    try {
      await this.refreshSameNote();
      const original = this.resolved;
      const file = this.currentFile;
      if (!original || !file || this.channelId !== 'wechat') return;
      const saved = this.plugin.getWechatEdition(file.path);
      if (!saved) return;
      const sourceHash = await wechatSourceHash(original.title, original.body);
      if (this.resolved !== original || this.currentFile !== file || this.channelId !== 'wechat') return;
      if (saved.sourceHash !== sourceHash) {
        new Notice('源笔记已修改，已保留旧的公众号稿。请用当前笔记重新生成或恢复对应的原稿版本。', 9000);
        return;
      }
      this.rememberLayout();
      if ('headline' in saved) this.headline = saved.headline ? { ...saved.headline } : undefined;
      this.wechatTheme = saved.layout.theme;
      this.wechatFormat = normalizeWechatFormat(saved.layout.format);
      this.wechatWorking = { body: saved.body, layout: { ...saved.layout, format: this.wechatFormat } };
      this.renderBody();
      new Notice(saved.headline ? '已载入公众号稿，临时标题也会用于 X。' : '已载入保存的公众号稿。');
    } catch (error) {
      new Notice(`载入公众号稿失败：${errMsg(error)}`, 8000);
    }
  }

  private async openWechatAi(mode: WechatAiMode): Promise<void> {
    try {
      await this.refreshSameNote();
      const file = this.currentFile;
      if (!file || !this.resolved || this.channelId !== 'wechat') return;
      const note = this.getWechatNote(this.resolved);
      const { title, body } = note;
      const before = this.getWechatLayout();
      const config = this.plugin.getWechatAiConfig();
      const endpoint = resolveWechatAiUrl(config.baseUrl);
      const promptControl = {
        defaultPrompt: mode === 'layout'
          ? DEFAULT_WECHAT_AI_LAYOUT_PROMPT
          : mode === 'review'
            ? DEFAULT_WECHAT_AI_REVIEW_PROMPT
            : DEFAULT_WECHAT_AI_POLISH_PROMPT,
        savedPrompt: this.plugin.getWechatAiCustomPrompt(mode),
        savePrompt: (value: string) => this.plugin.saveWechatAiCustomPrompt(mode, value),
      };
      new WechatAiModal(this.app, mode, endpoint.host, body, promptControl,
        (request, keepTheme, intensity, customPrompt) => this.plugin.generateWechatAi(mode, { title, body }, config, {
          request, lockedTheme: keepTheme ? before.theme : undefined, intensity, customPrompt,
        }),
        async (result) => {
          const { assets } = await this.withWechatGraphics(note).catch(() => note);
          const supported = new Map(assets.filter(canUseWechatImage).map((asset) => [asset.src, asset]));
          const urls = new Map<string, string>();
          const image = (id: string) => {
            const asset = supported.get(id);
            if (!asset) return undefined;
            let url = urls.get(id);
            if (!url) {
              url = bytesToBlobUrl(asset.bytes, asset.mime);
              urls.set(id, url);
            }
            return url;
          };
          const dispose = () => { for (const url of urls.values()) URL.revokeObjectURL(url); };
          try {
            const suggested = getSuggestedWechatEdition(body, before, result);
            const chapters = readWechatChapters(body, title).map((c) => ({ id: c.id, title: c.heading.text }));
            const paragraphExcerpts = collectWechatParagraphExcerpts(body);
            return {
              originalHtml: renderWechatPreviewArticle(body, title, image, before),
              suggestedHtml: renderWechatPreviewArticle(suggested.body, title, image, suggested.layout, undefined, result.mode === 'layout'),
              layoutDescription: result.mode === 'layout' ? describeWechatAiLayout(suggested.layout) : '',
              layoutDiffRows: result.mode === 'layout' ? describeWechatLayoutDiff(before, suggested.layout, chapters) : undefined,
              beforeLayout: before,
              chapters,
              paragraphExcerpts,
              renderDynamicHtml: (nextBody, nextLayout, markAi = false) =>
                renderWechatPreviewArticle(nextBody, title, image, nextLayout, undefined, markAi),
              dispose,
            };
          } catch (error) {
            dispose();
            throw error;
          }
        },
        async (result) => {
          await this.refreshSameNote();
          if (this.currentFile !== file || !this.resolved || this.channelId !== 'wechat') return false;
          const current = this.getWechatNote(this.resolved);
          if (current.title !== title || current.body !== body ||
              JSON.stringify(this.getWechatLayout()) !== JSON.stringify(before)) return false;
          const suggested = result.mode === 'layout'
            ? { body, layout: result.layout }
            : getSuggestedWechatEdition(body, before, result);
          this.rememberLayout();
          if (result.mode === 'polish') this.polished = suggested.body;
          this.wechatWorking = suggested;
          this.applyWechatLayout(suggested.layout);
          this.renderBody();
          return true;
        }).open();
    } catch (error) {
      new Notice(errMsg(error), 7000);
    }
  }

  private async copyWechatArticle(): Promise<void> {
    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
        throw new Error('当前 Obsidian 版本不支持富文本剪贴板。');
      }
      const source = this.refreshSameNote().then(async () => {
        if (!this.resolved || this.channelId !== 'wechat') throw new Error('请先打开要复制的公众号笔记。');
        const layout = this.getWechatLayout();
        const note = await this.withWechatGraphics(this.getWechatNote(this.resolved));
        const assets = new Map(note.assets.filter(canUseWechatImage).map((asset) => [asset.src, asset]));
        const references = new Set<string>();
        const validation = renderWechatArticle(note.body, note.title, (id) => {
          if (!assets.has(id)) return undefined;
          references.add(id);
          return 'detected';
        }, layout);
        if (validation.missingImages.length) {
          throw new Error(`请先处理这些图片：${validation.missingImages.join('、')}`);
        }
        const urls = new Map<string, string>();
        for (const id of references) {
          const asset = await prepareWechatImage(assets.get(id)!, false);
          urls.set(id, `data:${asset.mime};base64,${bytesToBase64(asset.bytes)}`);
        }
        const rendered = renderWechatArticle(note.body, note.title, (id) => urls.get(id), layout);
        return { text: note.body, html: rendered.html };
      });
      const text = source.then((article) => new Blob([article.text], { type: 'text/plain' }));
      const html = source.then((article) => new Blob([article.html], { type: 'text/html' }));
      // ClipboardItem accepts promises so the write begins during the user's click.
      // Observe all promises even if the host rejects the clipboard operation immediately.
      const write = async () => navigator.clipboard.write([new ClipboardItem({
        'text/html': html, 'text/plain': text,
      })]);
      const [written, rendered] = await Promise.allSettled([write(), source, text, html]);
      if (rendered.status === 'rejected') throw rendered.reason;
      if (written.status === 'rejected') throw written.reason;
    } catch (error) {
      new Notice(`复制失败：${errMsg(error)}`, 8000);
      return;
    }
    new Notice('已复制公众号图文，粘贴后请在微信编辑器检查图片。');
  }

  /**
   * 把预览 HTML 灌进 host——不走 innerHTML（Obsidian 社区插件规范禁用 innerHTML/
   * outerHTML/insertAdjacentHTML）。renderPreviewHtml 的输出文本与属性已全部转义，
   * 这里解析成节点后原样接管。用 DOMParser 而非 sanitizeHTMLToDom，是为了保住图片的
   * blob: URL——sanitizer 会把它当不安全协议剥掉，预览图就全白了。
   */
  private setArticleHtml(host: HTMLElement): void {
    const doc = new DOMParser().parseFromString(this.buildArticleHtml(), 'text/html');
    host.empty();
    host.append(...Array.from(doc.body.childNodes));
    if (this.channelId === 'x') {
      this.annotateXPreviewIssues(host);
    }
  }

  /** 在 X 预览正文里直接把不支持/易出问题的区块标红，并附上简明原因。 */
  private annotateXPreviewIssues(host: HTMLElement): void {
    const issues = this.report?.issues;
    if (!issues?.length) return;
    const article = host.querySelector<HTMLElement>('.xp-article');
    if (!article) return;

    const lineOffset = this.resolved?.sourceLineOffset ?? 0;
    const anchored = Array.from(article.querySelectorAll<HTMLElement>('[data-kx-line]'))
      .map((el) => ({ el, line: Number(el.dataset.kxLine) }))
      .filter((entry) => Number.isFinite(entry.line));

    const findAnchorTarget = (targetLine: number): HTMLElement | undefined => {
      let best: { el: HTMLElement; line: number } | undefined;
      for (const item of anchored) {
        if (item.line === targetLine) return item.el;
        if (item.line < targetLine && (!best || item.line > best.line)) best = item;
      }
      return best?.el;
    };

    const insertPointBefore = (targetLine: number): HTMLElement | null => {
      for (const item of anchored) {
        if (item.line > targetLine) {
          return item.el.tagName === 'LI' && item.el.parentElement ? item.el.parentElement : item.el;
        }
      }
      return null;
    };

    for (const [idx, issue] of issues.entries()) {
      const isUnsupported = issue.severity === 'error' || issue.severity === 'warning';
      const isTableInfo = issue.rule === 'table';
      if (!isUnsupported && !isTableInfo) continue;

      const targetLine = issue.line !== undefined ? (issue.line - 1) + lineOffset : undefined;
      const toneCls = isUnsupported ? 'is-red' : 'is-amber';
      const prefix = isUnsupported ? '✕ X 不支持' : '⚠ X 表格提示';

      // HTML / <video> 块会被转换器整段丢弃，预览里本来没有对应节点，按行号插回原位标红！
      if ((issue.rule === 'html-block' || issue.rule === 'video-html') && targetLine !== undefined) {
        const dropBox = document.createElement('div');
        dropBox.className = 'kx-x-dropped-block';
        dropBox.dataset.kxIssueIdx = String(idx);
        const badge = document.createElement('div');
        badge.className = 'kx-x-inline-flag is-red';
        badge.textContent = `${prefix}（第 ${issue.line} 行 · 发送时此块会被丢弃）：${issue.message}`;
        dropBox.appendChild(badge);
        if (issue.excerpt) {
          const code = document.createElement('div');
          code.className = 'kx-x-dropped-excerpt';
          code.textContent = issue.excerpt;
          dropBox.appendChild(code);
        }
        const beforeEl = insertPointBefore(targetLine);
        if (beforeEl && beforeEl.parentElement) beforeEl.parentElement.insertBefore(dropBox, beforeEl);
        else article.appendChild(dropBox);
        continue;
      }

      if (targetLine === undefined) continue;
      let targetEl = findAnchorTarget(targetLine);
      if (!targetEl) continue;

      // 嵌套列表问题标在整个 <ul>/<ol> 容器上更直观
      if (issue.rule === 'nested-list' && targetEl.tagName === 'LI' && targetEl.parentElement) {
        targetEl = targetEl.parentElement;
      }

      targetEl.classList.add(isUnsupported ? 'kx-x-block-unsupported' : 'kx-x-block-caution');
      if (!targetEl.dataset.kxIssueIdx) targetEl.dataset.kxIssueIdx = String(idx);

      const flag = document.createElement('div');
      flag.className = `kx-x-inline-flag ${toneCls}`;
      flag.dataset.kxIssueIdx = String(idx);
      const hintText = issue.suggestion ? `（${issue.suggestion}）` : '';
      flag.textContent = `${prefix}：${issue.message}${hintText}`;

      if (targetEl.tagName === 'LI') {
        targetEl.prepend(flag);
      } else if (targetEl.parentElement) {
        targetEl.parentElement.insertBefore(flag, targetEl);
      }
    }
  }

  /** 正文 HTML：mermaid 提取后的 markdown + 图片/mermaid src 解析（与扩展预览一致）。 */
  private buildArticleHtml(channel = this.channelId): string {
    if (channel === 'wechat' && this.resolved) {
      const { body, title, assets } = this.getWechatNote(this.resolved);
      const layout = this.getWechatLayout();
      const images = new Set(assets.filter(canUseWechatImage).map((asset) => asset.src));
      return renderWechatPreviewArticle(body, title, (source) => {
        if (source.startsWith(MERMAID_SRC_PREFIX)) return this.mermaidUrls[source] ?? undefined;
        if (source.startsWith(WECHAT_MATH_PREFIX)) return this.formulaUrls.get(source);
        return images.has(source) ? this.imgUrlBySrc[source] : undefined;
      }, layout, { body: this.resolved.body, lineOffset: this.resolved.sourceLineOffset }, false, this.headline?.title);
    }
    return renderPreviewHtml(this.previewMarkdown, {
      sourceLineOffset: this.resolved?.sourceLineOffset ?? 0,
      title: this.headline?.title ?? this.resolved?.title,
      resolveImage: (src) => {
        // mermaid：缺键=渲染中（加载中占位），string=就绪，null=渲染失败（跳过占位）。
        if (src.startsWith(MERMAID_SRC_PREFIX)) return this.mermaidUrls[src];
        // 普通图片：找不到=未打包（上传时跳过）。Obsidian 端字节已同步解析，无「加载中」态。
        return this.imgUrlBySrc[src] ?? null;
      },
      isVideo: (src) => {
        const asset = this.resolved?.assets.find((a) => a.src === src);
        return !!asset && mediaKindFromMime(asset.mime) === 'video';
      },
    });
  }

  /** mermaid 就绪后就地重渲染正文（容器仍在文档里才动）。 */
  private refreshArticleHtml(): void {
    const host = this.articleHostEl;
    if (!host?.isConnected) return;
    const scroller = this.previewScroller();
    const scrollTop = scroller.scrollTop;
    const line = scrollTop > 1 ? domArticleScroll(scroller, host).lineAt(scrollTop) : undefined;
    this.setArticleHtml(host);
    if (line !== undefined) this.restorePreviewLine(line);
    else scroller.scrollTop = scrollTop;
  }

  /** 有未渲染的 mermaid 块时，异步渲染成图。 */
  private maybeRenderMermaids(): void {
    if (this.mermaidRenderingGen === this.renderGen) return; // 同代已有循环在跑
    if (this.mermaidBlocks.length === 0) return;
    if (this.mermaidBlocks.every((b) => b.src in this.mermaidUrls)) return;
    void this.renderMermaids(this.renderGen);
  }

  /**
   * 逐个把 mermaid 块渲染成 SVG blob URL，就绪一个就地换掉「加载中」占位。
   * gen 变了（换了笔记）就作废剩余渲染，撤掉已生成的 URL，避免旧图落到新预览。
   */
  private async renderMermaids(gen: number): Promise<void> {
    this.mermaidRenderingGen = gen;
    try {
      for (const b of this.mermaidBlocks) {
        if (b.src in this.mermaidUrls) continue;
        let url: string | null;
        try {
          url = await renderMermaidSvgUrl(b.code);
        } catch {
          url = null; // 渲染失败：与扩展一致，落成「上传时将被跳过」占位
        }
        if (gen !== this.renderGen) {
          if (url) URL.revokeObjectURL(url);
          return;
        }
        this.mermaidUrls[b.src] = url;
        if (url) this.mermaidObjectUrls.push(url);
        this.refreshArticleHtml();
      }
    } finally {
      // 仅清自己这一代；换代时新循环已接管，别把它的标记抹掉。
      if (this.mermaidRenderingGen === gen) this.mermaidRenderingGen = null;
    }
  }

  private renderEmpty(): void {
    this.scrollLink?.dispose();
    this.scrollLink = undefined;
    this.progressCleanup?.();
    this.wechatStudio?.dispose();
    this.wechatStudio = undefined;
    this.articleHostEl = null;
    this.bodyEl.empty();
    const box = this.bodyEl.createDiv({ cls: 'kx-empty' });
    const ic = box.createSpan({ cls: 'kx-empty-ic' });
    setIcon(ic, 'file-text');
    box.createDiv({ cls: 'kx-empty-title', text: '打开一篇 Markdown 笔记' });
    box.createDiv({
      cls: 'kx-empty-sub',
      text: this.channelId === 'wechat' ? '这里会预览公众号文章排版' : '这里会实时预览它作为 X 文章的样子',
    });
    box.createEl('button', { text: '环境诊断' }).onclick = () => setup(this.plugin, () => this.openSettings());
    box.createEl('button', { text: '发稿历史' }).onclick = () => historyDialog(this.plugin);
    box.createEl('button', { text: '查看使用指南' }).onclick = () => this.guide();
  }

  private renderError(msg: string): void {
    this.scrollLink?.dispose();
    this.scrollLink = undefined;
    this.progressCleanup?.();
    this.wechatStudio?.dispose();
    this.wechatStudio = undefined;
    this.articleHostEl = null;
    this.bodyEl.empty();
    const box = this.bodyEl.createDiv({ cls: 'kx-empty' });
    const ic = box.createSpan({ cls: 'kx-empty-ic' });
    setIcon(ic, 'alert-triangle');
    box.createDiv({ cls: 'kx-empty-title', text: '解析失败' });
    box.createDiv({ cls: 'kx-empty-sub', text: msg });
    box.createEl('button', { text: '重新读取' }).onclick = () => void this.refreshNow();
  }

  // -------------------------------------------------------------------------
  // Interactions
  // -------------------------------------------------------------------------

  private setChannel(id: ChannelId): void {
    if (id === this.channelId) return;
    this.xRulePopoverOpen = false;
    this.channelId = id;
    for (const b of Array.from(this.contentEl.querySelectorAll<HTMLButtonElement>('.kx-seg-btn'))) {
      const selected = b.dataset.channel === id;
      b.toggleClass('is-on', selected);
      b.setAttr('aria-pressed', String(selected));
    }
    this.contentEl.toggleClass('kx-wechat-channel', id === 'wechat');
    void this.refresh();
  }

  private openSettings(): void {
    const setting = (this.app as any).setting;
    if (setting?.open) {
      setting.open();
      setting.openTabById?.(this.plugin.manifest.id);
    } else {
      new Notice(`在「设置 → 第三方插件 → ${product.name}」里配置。`);
    }
  }

  private async onCoverFile(): Promise<void> {
    const file = this.currentFile;
    const f = this.coverInput.files?.[0];
    this.coverInput.value = '';
    if (!f) return;
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await f.arrayBuffer());
      if (!bytes.length) throw new Error('文件为空');
    } catch (error) {
      new Notice('封面读取失败，请重新选择。' + errMsg(error));
      return;
    }
    if (!file || file !== this.currentFile || file !== this.app.workspace.getActiveFile()) return;
    const taken = new Set(this.resolved?.assets.map((a) => a.fileName) ?? []);
    this.setCover(makeCoverAsset(bytes, f.type || 'image/png', f.name || 'cover', taken));
  }

  private setCover(cover: DraftAssetInput | null | undefined): void {
    this.coverOverride = cover;
    this.rebuildUrls();
    this.renderBody();
  }

  /** Waits out an in-flight refresh, then resolves the note again. */
  private async refreshNow(): Promise<void> {
    window.clearTimeout(this.refreshTimer);
    while (this.busy) await new Promise((r) => window.setTimeout(r, 50));
    await this.refresh();
  }

  hasDraftOverrides(file: TFile): boolean {
    return this.sessions.has(file) || this.currentFile === file && (!!this.headline || !!this.edits.size || this.coverOverride !== undefined);
  }

  async openPush(channel = this.channelId): Promise<void> {
    if (this.openingPush) return;
    this.openingPush = true;
    try { await this.preparePush(channel); }
    finally { this.openingPush = false; }
  }

  private async preparePush(channel: ChannelId): Promise<void> {
    // Push what the note says now, not the last debounced parse (a just-pasted embed
    // would otherwise be missing from the draft).
    const target = this.app.workspace.getActiveFile();
    const sourceKey = this.rawNote?.sourceKey;
    const switching = target !== this.currentFile;
    await this.refreshNow();
    if (target !== this.currentFile || target !== this.app.workspace.getActiveFile() || switching || sourceKey !== this.rawNote?.sourceKey) {
      new Notice('原稿已变化，请核对最新预览后再推送。');
      return;
    }
    if (!this.resolved || !this.currentFile) {
      new Notice('请先打开一篇 Markdown 笔记。');
      return;
    }
    if (channel === 'wechat') {
      const file = this.currentFile;
      const note = this.getWechatNote(this.resolved);
      const layout = this.getWechatLayout();
      const cover = this.effectiveCover();
      try {
        const ready = await this.withWechatGraphics(note);
        if (this.currentFile !== file || this.app.workspace.getActiveFile() !== file || this.channelId !== 'wechat' || this.resolved?.sourceKey !== note.sourceKey) return;
        new WechatModal(this.app, this.plugin, this.plugin.settings.wechatAppId,
          file.path, ready, cover, layout, this.headline).open();
      } catch (error) {
        new Notice(errMsg(error), 8000);
      }
      return;
    }
    new PushModal(this.app, this.plugin, {
      kind: 'x-article',
      channelLabel: 'X 文章',
      adjusted: this.hasDraftOverrides(this.currentFile),
      title: this.headline?.title ?? this.resolved.title,
      body: this.resolved.body,
      assets: this.resolved.assets,
      cover: this.effectiveCover(),
      report: this.report ?? checkMarkdownStyle(this.resolved.body, { assetMap: this.resolved.assetMap }),
      unresolved: unresolvedRefs(this.resolved, this.coverOverride),
      notePath: this.currentFile.path,
      vault: this.app.vault.getName(),
    }).open();
  }

  // -------------------------------------------------------------------------
  // Health
  // -------------------------------------------------------------------------

  private async pingHealth(): Promise<void> {
    let ok = false;
    try {
      const res = await this.plugin.makeClient().health();
      ok = !!res?.ok;
    } catch {
      ok = false;
    }
    if (ok === this.relayOnline && this.dotEl.hasClass(ok ? 'is-on' : 'is-off')) return;
    this.relayOnline = ok;
    this.dotEl.toggleClass('is-on', ok);
    this.dotEl.toggleClass('is-off', !ok);
    this.relayLabel.setText(ok ? '本地中继已连接' : '本地中继未连接');
  }
}

/** 打开 x.com 文章编辑器；传入 draftId 时带一次性自动上传参数。 */
export function openXComposer(draftId?: string): void {
  window.open(xArticleComposeUrl(draftId), '_blank');
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
