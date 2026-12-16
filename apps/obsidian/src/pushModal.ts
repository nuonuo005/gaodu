/**
 * 「推送到草稿箱」。点击后：若样式检查有任何问题（含 info 提示）或未设置封面，先弹出
 * 一份确认清单，用户点「仍然推送」后再把草稿 POST 到本地 relay 队列；一切正常则直接推送。
 * 推送完成即展示成功态。Chrome 扩展随后在已登录的 x.com 会话里接力创建草稿。这里不做
 * 账号选择/服务端定时（架构不支持）。
 */
import { Modal, Notice, setIcon, type App } from 'obsidian';
import { receipt } from './x-receipt.js';
import { collectImageSources, sanitizeForXArticle, toPlaintextMarkdown } from '@kaitox/x-article';
import type { DraftAssetInput, DraftKind, DraftMode, StyleReport } from '@kaitox/relay-protocol';
import type KaitoxPlugin from './main.js';
import { compareVersions } from './studio.js';
import { openXComposer } from './view.js';

const AUTO_FIX_WARNING_RULES = new Set([
  'nested-list', 'html-block', 'obsidian-callout', 'obsidian-highlight', 'obsidian-wikilink', 'table-wide',
]);
const AUTO_FIX_ANY_RULES = new Set([...AUTO_FIX_WARNING_RULES, 'table', 'task-list']);

const sending = new WeakMap<KaitoxPlugin, Set<string>>();

export interface PushContext {
  adjusted?: boolean;
  kind: DraftKind;
  channelLabel: string;
  title: string;
  body: string;
  assets: DraftAssetInput[];
  cover?: DraftAssetInput;
  report?: StyleReport;
  unresolved: string[];
  notePath: string;
  vault: string;
}

export class PushModal extends Modal {
  private watch?: number;
  private closed = false;
  private acknowledgedId?: string;
  private recent() {
    return this.plugin.settings.draftEvents?.find(event =>
      event.channel === 'X' && event.title === this.ctx.title && event.id &&
      Date.now() >= event.time && Date.now() - event.time < 10 * 60_000);
  }

  private mode: DraftMode = 'rich';
  private autoSanitize = false;
  private convertAllTables = false;

  constructor(
    app: App,
    private plugin: KaitoxPlugin,
    private ctx: PushContext,
  ) {
    super(app);
    const rules = new Set((ctx.report?.issues ?? []).map((i) => i.rule));
    this.autoSanitize = [...AUTO_FIX_WARNING_RULES].some((r) => rules.has(r));
  }

  onOpen(): void {
    this.modalEl.addClass('kx-modal');
    // 样式检查有问题或未设置封面时，先让用户过一遍确认清单；否则直接推送。
    if (this.needsConfirm()) this.renderConfirm();
    else void this.doPush();
  }

  onClose(): void {
    window.clearTimeout(this.watch);
    this.closed = true;
    this.contentEl.empty();
  }

  /** 是否需要推送前确认：样式检查有任何问题（含 info），或没有封面。 */
  private needsConfirm(): boolean {
    const hasIssues = (this.ctx.report?.issues.length ?? 0) > 0;
    const noCover = !this.ctx.cover;
    return hasIssues || noCover || this.ctx.unresolved.length > 0 || !!this.ctx.adjusted || !!this.recent();
  }

  /** 推送前确认清单：逐条列出样式问题、缺封面、未解析引用，让用户确认后再推送。 */
  private renderConfirm(): void {
    const { contentEl } = this;
    contentEl.empty();
    const box = contentEl.createDiv({ cls: 'kx-confirm' });

    const head = box.createDiv({ cls: 'kx-confirm-head' });
    const hic = head.createSpan({ cls: 'kx-ic kx-confirm-ic' });
    const recent = this.recent();
    this.acknowledgedId = recent?.id;
    setIcon(hic, recent ? 'history' : 'list-checks');
    const htxt = head.createDiv();
    htxt.createDiv({ cls: 'kx-confirm-title', text: '推送前确认' });
    htxt.createDiv({
      cls: 'kx-confirm-sub',
      text: this.plugin.settings.openXAfterPush
        ? '入队后将打开 X，浏览器扩展可能自动上传。请核对登录账号。'
        : '确认后加入本地队列，稍后可在 X 编辑器中上传。',
    });

    const scroll = box.createDiv({ cls: 'kx-confirm-body' });

    const summary = scroll.createDiv('gd-push-note');
    summary.createEl('strong', { text: this.ctx.title });
    summary.createDiv({ text: this.ctx.assets.length + ' 个正文附件 · ' +
      (this.ctx.cover ? '封面 ' + this.ctx.cover.fileName : '无封面') });
    if (this.ctx.assets.length) {
      const files = summary.createEl('details');
      const bytes = this.ctx.assets.reduce((n,a) => n + a.bytes.length, 0);
      files.createEl('summary',{ text: '核对正文素材 · ' + (bytes / 1048576).toFixed(2) + ' MB' });
      this.ctx.assets.forEach((a,i) => files.createDiv({ text: (i+1) + '. ' + a.fileName + ' · ' + Math.ceil(a.bytes.length/1024) + ' KB' }));
    }
    if (this.ctx.adjusted) summary.createDiv({ text: '本次包含工作台临时调整。' });
    if (recent) summary.createDiv({ cls: 'gd-repeat', text: '同名文章在 ' + new Date(recent.time).toLocaleTimeString() +
      ' 已入队。继续会创建另一份队列记录，可先返回查看发稿历史。' });
    const c = this.ctx.report?.counts ?? { error: 0, warning: 0, info: 0 };
    const chips = scroll.createDiv({ cls: 'kx-chips' });
    if (!this.ctx.cover) chips.createSpan({ cls: 'kx-chip is-warn', text: '未设置封面' });
    if (c.error) chips.createSpan({ cls: 'kx-chip is-error', text: `${c.error} 处错误` });
    if (c.warning) chips.createSpan({ cls: 'kx-chip is-warn', text: `${c.warning} 处提示` });
    if (c.info) chips.createSpan({ cls: 'kx-chip is-info', text: `${c.info} 条信息` });

    const list = scroll.createDiv({ cls: 'kx-issues' });

    if (!this.ctx.cover) {
      const row = list.createDiv({ cls: 'kx-issue is-warning' });
      const ic = row.createSpan({ cls: 'kx-ic kx-issue-ic' });
      setIcon(ic, 'image-off');
      const txt = row.createDiv({ cls: 'kx-issue-txt' });
      txt.createDiv({ cls: 'kx-issue-msg', text: '未设置封面' });
      txt.createDiv({
        cls: 'kx-issue-meta',
        text: '没有封面也能推送，X 文章会用默认样式；可在预览面板顶部上传封面',
      });
    }

    for (const issue of this.ctx.report?.issues ?? []) {
      const sev = issue.severity; // error | warning | info
      const row = list.createDiv({ cls: `kx-issue is-${sev}` });
      const ic = row.createSpan({ cls: 'kx-ic kx-issue-ic' });
      setIcon(ic, sev === 'error' ? 'x-circle' : sev === 'warning' ? 'alert-triangle' : 'info');
      const txt = row.createDiv({ cls: 'kx-issue-txt' });
      txt.createDiv({ cls: 'kx-issue-msg', text: issue.message });
      const meta: string[] = [];
      if (issue.suggestion) meta.push(issue.suggestion);
      if (issue.line) meta.push(`第 ${issue.line} 行`);
      if (meta.length) txt.createDiv({ cls: 'kx-issue-meta', text: meta.join(' · ') });
    }

    if (this.ctx.unresolved.length) {
      const row = list.createDiv({ cls: 'kx-issue is-error' });
      const ic = row.createSpan({ cls: 'kx-ic kx-issue-ic' });
      setIcon(ic, 'image-off');
      const txt = row.createDiv({ cls: 'kx-issue-txt' });
      txt.createDiv({
        cls: 'kx-issue-msg',
        text: `${this.ctx.unresolved.length} 个引用未解析，请修复正文缺图后再入队`,
      });
      txt.createDiv({ cls: 'kx-issue-meta', text: this.ctx.unresolved.map(ref => ref.split(/[?#]/)[0]).join(' · ') });
    }

    const rules = new Set((this.ctx.report?.issues ?? []).map((i) => i.rule));
    const hasFixable = [...AUTO_FIX_ANY_RULES].some((r) => rules.has(r));
    const hasTable = rules.has('table') || rules.has('table-wide');

    if (hasFixable) {
      const compatBox = scroll.createDiv({ cls: 'kx-push-compat-box' });
      const mainOpt = compatBox.createEl('label', { cls: 'kx-push-compat-opt' });
      const mainCb = mainOpt.createEl('input', { type: 'checkbox' });
      mainCb.checked = this.autoSanitize;
      const mainText = mainOpt.createDiv();
      mainText.createDiv({ cls: 'kx-push-compat-title', text: '推送前自动兼容清理（不修改原笔记）' });
      mainText.createDiv({
        cls: 'kx-push-compat-desc',
        text: '自动拍平嵌套列表、清理 HTML / Callout 标记 / ==高亮== / [[双链]]、保留 ☐☑ 任务符，并把 ≥4 列宽表转为要点列表。',
      });

      let tableCb: HTMLInputElement | undefined;
      if (hasTable) {
        const tblOpt = compatBox.createEl('label', { cls: 'kx-push-compat-subopt' });
        tableCb = tblOpt.createEl('input', { type: 'checkbox' });
        tableCb.checked = this.convertAllTables;
        tableCb.disabled = !this.autoSanitize;
        tblOpt.createSpan({ text: '同时把所有表格（含 2–3 列）转为要点列表，彻底避免手机端挤压' });
        tableCb.onchange = () => { this.convertAllTables = tableCb!.checked; };
      }

      const inspect = compatBox.createEl('button', { text: '对照清理前后', attr: { type: 'button' } });
      inspect.onclick = () => compareVersions(this.app, [
        ['原稿', this.ctx.body], ['兼容清理后', this.cleanedBody()],
      ]);
      mainCb.onchange = () => {
        this.autoSanitize = mainCb.checked;
        if (tableCb) tableCb.disabled = !this.autoSanitize;
        syncConfirmLabel();
      };
    }

    const actions = box.createDiv({ cls: 'kx-modal-actions' });
    const cancel = actions.createEl('button', { cls: 'kx-ghost', text: '返回修改' });
    cancel.onclick = () => this.close();
    const confirm = actions.createEl('button', { cls: 'kx-primary kx-grow' });
    const confirmText = confirm.createSpan();
    const cic = confirm.createSpan({ cls: 'kx-ic' });
    setIcon(cic, 'send');
    const syncConfirmLabel = () => {
      confirmText.setText(recent ? '确认再次入队' : this.autoSanitize ? '清理格式并入队' : '确认加入队列');
    };
    syncConfirmLabel();
    confirm.onclick = () => void this.doPush();
  }

  private renderPushing(): void {
    const { contentEl } = this;
    contentEl.empty();
    const box = contentEl.createDiv({ cls: 'kx-success' });
    const spin = box.createDiv({ cls: 'kx-success-check kx-success-check-pending' });
    const ic = spin.createSpan({ cls: 'kx-spin' });
    setIcon(ic, 'loader-2');
    box.createDiv({ cls: 'kx-success-title', text: '推送中…' });
    box.createDiv({ cls: 'kx-success-sub', text: '正在加入本地队列' });
  }

  private async doPush(): Promise<void> {
    const active = sending.get(this.plugin) ?? new Set<string>();
    const key = this.ctx.notePath;
    if (active.has(key)) {
      new Notice('这篇笔记正在入队，请勿重复操作。');
      this.close();
      return;
    }
    const id = this.recent()?.id;
    if (id && id !== this.acknowledgedId) { this.renderConfirm(); return; }
    sending.set(this.plugin, active);
    active.add(key);
    try { await this.enqueue(); }
    finally { active.delete(key); }
  }

  private cleanedBody(): string {
    return sanitizeForXArticle(this.ctx.body, { convertWideTables: true, convertAllTables: this.convertAllTables });
  }

  private async enqueue(): Promise<void> {
    this.renderPushing();
    try {
      const markdown = this.autoSanitize
        ? this.cleanedBody()
        : this.mode === 'plaintext' ? toPlaintextMarkdown(this.ctx.body) : this.ctx.body;
      const sources = collectImageSources(markdown);
      const assets = new Set(this.ctx.assets.map(a => a.src));
      const missing = sources.filter(src => !assets.has(src));
      if (missing.length) {
        this.renderConfirm();
        const note = this.contentEl.querySelector<HTMLElement>('.gd-push-note');
        note?.createDiv({ cls: 'gd-repeat', text: '未入队，请修复正文素材后再试：' +
          missing.slice(0,5).map(src => src.split(/[?#]/)[0].split('/').pop()).join('、') });
        return;
      }
      const client = this.plugin.makeClient();
      await client.health();
      if (this.closed) return;
      const { id } = await client.postDraft({
        kind: this.ctx.kind,
        title: this.ctx.title,
        markdown,
        mode: this.mode,
        source: 'obsidian',
        sourceMeta: { notePath: this.ctx.notePath, vault: this.ctx.vault },
        styleReport: this.ctx.report,
        assets: this.ctx.assets,
        cover: this.ctx.cover,
      });
      try {
        await this.plugin.recordDraft({ time: Date.now(), channel: 'X', title: this.ctx.title, id, state: '曾加入本地队列' });
      } catch { new Notice('稿件已入队，本机历史记录保存失败。请勿重复入队。'); }
      let pending: number | undefined;
      try {
        const list = await client.listDrafts();
        pending = list.filter((d) => d.status === 'pending').length;
      } catch {
        /* 列表失败不影响成功态 */
      }
      if (this.closed) { new Notice('稿件已加入本地队列，未打开 X。'); return; }
      this.renderSuccess(pending, id);
      if (this.plugin.settings.openXAfterPush) openXComposer(id);
    } catch (e) {
      if (!this.closed) this.renderError(errMsg(e));
      else new Notice('未确认入队结果，请先检查发稿历史。');
    }
  }

  private renderError(msg: string): void {
    const { contentEl } = this;
    contentEl.empty();
    const box = contentEl.createDiv({ cls: 'kx-success' });
    const check = box.createDiv({ cls: 'kx-success-check kx-success-check-error' });
    setIcon(check, 'alert-triangle');
    box.createDiv({ cls: 'kx-success-title', text: '推送失败' });
    box.createDiv({
      cls: 'kx-success-sub',
      text: `${msg}。请先启动稿渡本地中继服务（在项目目录执行 npm run relay，或运行兼容的本地中继 127.0.0.1:8765）后重试。`,
    });

    const actions = box.createDiv({ cls: 'kx-modal-actions' });
    const cancel = actions.createEl('button', { cls: 'kx-ghost', text: '取消' });
    cancel.onclick = () => this.close();
    const retry = actions.createEl('button', { cls: 'kx-primary kx-grow', text: '重试' });
    retry.onclick = () => void this.doPush();
  }

  private renderSuccess(pending: number | undefined, draftId: string): void {
    const { contentEl } = this;
    contentEl.empty();
    const box = contentEl.createDiv({ cls: 'kx-success' });
    const check = box.createDiv({ cls: 'kx-success-check' });
    setIcon(check, 'check');
    const title = box.createDiv({ cls: 'kx-success-title', text: '已加入本地队列', attr: { role: 'status' } });
    const hint = box.createDiv({ cls: 'kx-success-sub', text: '等待浏览器回执，关闭窗口不会取消队列任务。' });
    const queue = box.createDiv({ cls: 'kx-success-queue', text: pending === undefined ? '待处理数量暂不可用' : '队列中 · ' + pending + ' 篇待处理' });
    const stages = box.createDiv('gd-x-track');
    const steps = ['本地入队','浏览器上传','X 草稿'].map(text => stages.createSpan({ text }));
    steps[0].addClass('is-on');

    const actions = box.createDiv({ cls: 'kx-modal-actions' });
    const done = actions.createEl('button', { cls: 'kx-ghost', text: '完成' });
    done.onclick = () => this.close();
    const refresh = actions.createEl('button', { cls: 'kx-ghost', text: '刷新状态' });
    const open = actions.createEl('button', { cls: 'kx-primary kx-grow', text: '打开 X 编辑器' });
    open.onclick = () => openXComposer(draftId);
    let tries = 0;
    const poll = async () => {
      window.clearTimeout(this.watch);
      refresh.disabled = true;
      try {
        const draft = await this.plugin.makeClient().getDraft(draftId);
        if (this.closed) return;
        const info = receipt(draft);
        title.setText(info.title);
        hint.setText(info.hint);
        queue.setText('本地队列编号 · ' + draftId);
        open.setText(info.label);
        open.onclick = () => window.open(info.url, '_blank');
        steps[1].toggleClass('is-on', draft.status === 'uploading' || draft.status === 'done');
        steps[2].toggleClass('is-on', draft.status === 'done' && !!draft.restId);
        check.toggleClass('kx-success-check-error',draft.status === 'failed');
        setIcon(check, draft.status === 'failed' ? 'alert-triangle' : draft.status === 'done' ? 'check' : 'clock');
        if (draft.status === 'done' || draft.status === 'failed') return;
      } catch {
        if (this.closed) return;
        hint.setText('已入队，暂时无法获取回执。请检查中继后刷新，无需重新入队。');
      } finally { refresh.disabled = false; }
      if (++tries < 40) this.watch = window.setTimeout(poll, 3000);
      else queue.setText('自动刷新已暂停，可手动刷新状态');
    };
    refresh.onclick = () => { tries = 0; void poll(); };
    this.watch = window.setTimeout(poll, 1800);
  }
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
