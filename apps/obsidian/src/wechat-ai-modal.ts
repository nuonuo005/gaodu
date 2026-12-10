import { Modal, Notice, Setting, type App } from 'obsidian';
import {
  applySelectedPolishChanges, applySelectedReviewIssues, applySelectedWechatLayout,
  createFullWechatLayoutSelection, diffWechatText,
  WECHAT_AI_POLISH_LEVELS, WECHAT_AI_PROMPT_PRESETS, WECHAT_REVIEW_CATEGORIES,
  type WechatAiMode, type WechatAiPolishIntensity, type WechatAiResult, type WechatLayoutDiffKey,
  type WechatLayoutDiffRow, type WechatLayoutSelection,
} from './wechat-ai.js';
import type { WechatLayout } from './wechat-layout.js';

export interface WechatAiPromptControl {
  defaultPrompt: string;
  savedPrompt: string;
  savePrompt: (value: string) => Promise<void>;
}

export interface WechatAiComparison {
  originalHtml: string;
  suggestedHtml: string;
  layoutDescription: string;
  layoutDiffRows?: WechatLayoutDiffRow[];
  beforeLayout: WechatLayout;
  chapters?: { id: number; title: string }[];
  paragraphExcerpts?: Map<number, string>;
  renderDynamicHtml: (body: string, layout: WechatLayout, markAi?: boolean) => string;
  dispose(): void;
}

const SECTION_STYLE_LABELS: Record<string, string> = {
  steps: '操作步骤（左竖线）',
  case: '案例对比（浅底卡片）',
  summary: '结论要点（顶底强调）',
};

const GLOBAL_DIFF_KEYS: readonly WechatLayoutDiffKey[] = [
  'preset', 'theme', 'fontPair', 'headings', 'h3Style', 'numberStyle',
  'highlightStyle', 'dividerStyle', 'surface', 'quote', 'numberedHeadings',
];

const MODE_TITLES: Record<WechatAiMode, string> = {
  polish: 'AI 润色',
  layout: 'AI 排版',
  review: 'AI 检阅（错别字与合规校对）',
};

export class WechatAiModal extends Modal {
  private closed = false;
  private comparison?: WechatAiComparison;

  constructor(
    app: App,
    private readonly mode: WechatAiMode,
    private readonly provider: string,
    private readonly body: string,
    private readonly promptControl: WechatAiPromptControl,
    private readonly generate: (
      request?: string,
      keepTheme?: boolean,
      intensity?: WechatAiPolishIntensity,
      customPrompt?: string,
    ) => Promise<WechatAiResult>,
    private readonly prepareComparison: (result: WechatAiResult) => Promise<WechatAiComparison>,
    private readonly apply: (result: WechatAiResult) => Promise<boolean>,
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass('kx-wechat-ai-modal');
    this.setTitle(MODE_TITLES[this.mode]);
    this.contentEl.createEl('p', {
      cls: 'kx-ai-modal-lead',
      text: `点「${this.mode === 'review' ? '开始检阅' : '生成建议'}」后，标题和可处理的文字段落将发送给 ${this.provider}。`,
    });
    let request: HTMLTextAreaElement | undefined;
    let keepTheme: HTMLInputElement | undefined;
    let intensity: WechatAiPolishIntensity = 'light';

    if (this.mode === 'layout') {
      const guidance = this.contentEl.createEl('label', { cls: 'kx-wechat-ai-guidance' });
      guidance.createSpan({ text: '本次排版要求（选填）' });
      request = guidance.createEl('textarea', {
        attr: { maxlength: '400', rows: '2', placeholder: '例如：写给新手，突出部署步骤和实测结论，想要暖纸杂志质感。' },
      });
      const lock = this.contentEl.createEl('label', { cls: 'kx-wechat-ai-lock' });
      keepTheme = lock.createEl('input', { type: 'checkbox' });
      lock.createSpan({ text: '沿用当前配色' });
    } else if (this.mode === 'polish') {
      const levelWrap = this.contentEl.createDiv({ cls: 'kx-wechat-ai-levels' });
      levelWrap.createSpan({ cls: 'kx-wechat-ai-level-label', text: '润色幅度' });
      const seg = levelWrap.createDiv({
        cls: 'kx-wechat-ai-tabs kx-seg',
        attr: { role: 'radiogroup', 'aria-label': '润色幅度' },
      });
      const levelHint = levelWrap.createEl('p', {
        cls: 'kx-wechat-ai-level-hint',
        text: WECHAT_AI_POLISH_LEVELS.light.hint,
      });
      const buttons = (Object.entries(WECHAT_AI_POLISH_LEVELS) as [WechatAiPolishIntensity, typeof WECHAT_AI_POLISH_LEVELS.light][])
        .map(([key, item]) => {
          const btn = seg.createEl('button', {
            cls: 'kx-seg-btn',
            text: item.label,
            attr: { type: 'button', role: 'radio', 'aria-checked': String(key === intensity) },
          });
          if (key === intensity) btn.addClass('is-on');
          btn.onclick = () => {
            intensity = key;
            levelHint.setText(item.hint);
            for (const entry of buttons) {
              const active = entry.key === key;
              entry.btn.toggleClass('is-on', active);
              entry.btn.setAttr('aria-checked', String(active));
            }
          };
          return { key, btn };
        });

      const guidance = this.contentEl.createEl('label', { cls: 'kx-wechat-ai-guidance' });
      guidance.createSpan({ text: '本次润色偏好（选填）' });
      request = guidance.createEl('textarea', {
        attr: { maxlength: '400', rows: '2', placeholder: '例如：保持口语克制，少用感叹号，保留原有小标题语气。' },
      });
    } else {
      const guidance = this.contentEl.createEl('label', { cls: 'kx-wechat-ai-guidance' });
      guidance.createSpan({ text: '本次重点检阅说明（选填）' });
      request = guidance.createEl('textarea', {
        attr: { maxlength: '400', rows: '2', placeholder: '例如：重点检查“的/地/得”、英文产品名大小写和公众号极限词。' },
      });
    }

    // Always-visible Preset Prompt Dropdown + Direct Prompt Editor
    const promptCard = this.contentEl.createDiv({ cls: 'kx-ai-prompt-card' });
    const promptTop = promptCard.createDiv({ cls: 'kx-ai-prompt-top' });
    const titleWrap = promptTop.createDiv({ cls: 'kx-ai-prompt-title-wrap' });
    titleWrap.createSpan({ cls: 'kx-ai-prompt-title', text: '系统提示词（默认可见 · 支持切换与自改）' });
    const promptBadge = titleWrap.createSpan({ cls: 'kx-setting-prompt-badge' });

    const presetRow = promptCard.createDiv({ cls: 'kx-ai-preset-row' });
    presetRow.createSpan({ cls: 'kx-v4-select-label', text: '提示词模板' });
    const presetSelect = presetRow.createEl('select', {
      cls: 'kx-v4-select',
      attr: { 'aria-label': '选择提示词模板' },
    });

    const presets = WECHAT_AI_PROMPT_PRESETS[this.mode];
    const defaultPrompt = this.promptControl.defaultPrompt.trim();
    const initialSaved = this.promptControl.savedPrompt.trim();

    const rebuildSelectOptions = (selectedId: string) => {
      presetSelect.empty();
      if (this.promptControl.savedPrompt.trim()) {
        const opt = presetSelect.createEl('option', { value: '__saved__', text: '★ 我的已保存默认提示词' });
        if (selectedId === '__saved__') opt.selected = true;
      }
      for (const p of presets) {
        const opt = presetSelect.createEl('option', { value: p.id, text: p.label });
        if (selectedId === p.id) opt.selected = true;
      }
      const customOpt = presetSelect.createEl('option', { value: '__edited__', text: '当前临时自定义（未保存）' });
      customOpt.hidden = selectedId !== '__edited__';
      if (selectedId === '__edited__') customOpt.selected = true;
    };

    const promptArea = promptCard.createEl('textarea', {
      cls: 'kx-setting-prompt-area is-compact',
      attr: { rows: '5', spellcheck: 'false', 'aria-label': '系统提示词内容' },
    });

    const promptFoot = promptCard.createDiv({ cls: 'kx-ai-prompt-actions' });
    const savePromptBtn = promptFoot.createEl('button', {
      cls: 'kx-inline-copy-btn',
      text: '保存为我的默认',
      attr: { type: 'button' },
    });
    const resetPromptBtn = promptFoot.createEl('button', {
      cls: 'kx-inline-copy-btn',
      text: '恢复内置默认',
      attr: { type: 'button' },
    });
    const expandBtn = promptFoot.createEl('button', {
      cls: 'kx-inline-copy-btn',
      text: '展开更大编辑区',
      attr: { type: 'button' },
    });
    let expanded = false;
    expandBtn.onclick = () => {
      expanded = !expanded;
      promptArea.toggleClass('is-expanded', expanded);
      expandBtn.setText(expanded ? '收起高度' : '展开更大编辑区');
    };

    promptArea.value = initialSaved || defaultPrompt;
    rebuildSelectOptions(initialSaved ? '__saved__' : 'default');

    const syncPromptBadge = (updateSelect = false) => {
      const current = promptArea.value.trim();
      const matchedPreset = presets.find((p) => p.prompt.trim() === current);
      const isSaved = !!this.promptControl.savedPrompt.trim() && current === this.promptControl.savedPrompt.trim();
      const isDefault = !current || current === defaultPrompt;

      if (isSaved) {
        promptBadge.setText('已存默认');
        promptBadge.addClass('is-custom');
        if (updateSelect) rebuildSelectOptions('__saved__');
      } else if (matchedPreset && matchedPreset.id !== 'default') {
        promptBadge.setText(matchedPreset.label.split('（')[0]);
        promptBadge.addClass('is-custom');
        if (updateSelect) rebuildSelectOptions(matchedPreset.id);
      } else if (!isDefault) {
        promptBadge.setText('临时自定义');
        promptBadge.addClass('is-custom');
        if (updateSelect) rebuildSelectOptions('__edited__');
      } else {
        promptBadge.setText('内置默认');
        promptBadge.removeClass('is-custom');
        if (updateSelect) rebuildSelectOptions('default');
      }
      resetPromptBtn.disabled = isDefault && !this.promptControl.savedPrompt.trim();
    };
    syncPromptBadge(false);

    presetSelect.onchange = () => {
      const val = presetSelect.value;
      if (val === '__saved__') {
        promptArea.value = this.promptControl.savedPrompt.trim() || defaultPrompt;
      } else {
        const found = presets.find((p) => p.id === val);
        if (found) promptArea.value = found.prompt;
      }
      syncPromptBadge(false);
    };

    promptArea.addEventListener('input', () => syncPromptBadge(true));

    savePromptBtn.onclick = async () => {
      const val = promptArea.value.trim();
      const toSave = !val || val === defaultPrompt ? '' : val;
      await this.promptControl.savePrompt(toSave);
      this.promptControl.savedPrompt = toSave;
      syncPromptBadge(true);
      new Notice(toSave ? '已保存为你的默认提示词。' : '已恢复为内置默认提示词。');
    };
    resetPromptBtn.onclick = async () => {
      promptArea.value = defaultPrompt;
      await this.promptControl.savePrompt('');
      this.promptControl.savedPrompt = '';
      syncPromptBadge(true);
      new Notice('已恢复内置默认提示词。');
    };

    this.contentEl.createEl('p', {
      cls: 'kx-wechat-ai-guard-note',
      text: this.mode === 'polish'
        ? 'JSON 协议与数字零改动校验由插件自动附加；采纳时支持逐段勾选或「仅采纳此段」，原笔记保留。'
        : this.mode === 'review'
          ? 'AI 检阅不改变你的文风，只排查错别字、漏字、标点、病句、前后一致性与合规词，并支持一键修正已选问题。'
          : 'JSON 协议由插件自动附加，绝不改动原文任何文字；结果页支持逐项/逐段勾选与预览定位。',
    });
    const status = this.contentEl.createDiv({ attr: { role: 'status' } });
    new Setting(this.contentEl).addButton((button) => button
      .setButtonText(this.mode === 'review' ? '开始检阅' : '生成建议').setCta()
      .onClick(async () => {
        button.setDisabled(true);
        status.setText(this.mode === 'review' ? '正在逐段检阅错别字与标点…' : '正在生成建议…');
        const editedPrompt = promptArea.value.trim();
        const customPrompt = editedPrompt && editedPrompt !== defaultPrompt ? editedPrompt : undefined;
        try {
          const result = await this.generate(request?.value, keepTheme?.checked, intensity, customPrompt);
          if (this.closed) return;
          const needsComparison = result.mode === 'layout' ||
            (result.mode === 'polish' && result.changed > 0) ||
            (result.mode === 'review' && result.fixableCount > 0);
          if (needsComparison) {
            status.setText('正在渲染前后对照…');
            const comparison = await this.prepareComparison(result);
            if (this.closed) {
              comparison.dispose();
              return;
            }
            this.comparison = comparison;
          }
          this.showResult(result);
        } catch (error) {
          if (!this.closed) {
            status.setText(error instanceof Error ? error.message : '请求失败，请稍后重试。');
            button.setDisabled(false);
          }
        }
      }));
  }

  onClose(): void {
    this.closed = true;
    this.comparison?.dispose();
    this.comparison = undefined;
    this.contentEl.empty();
  }

  private async submitFinalResult(finalResult: WechatAiResult): Promise<void> {
    try {
      if (await this.apply(finalResult)) {
        if (!this.closed) this.close();
        return;
      }
      new Notice('当前笔记或稿件已变化，请重新生成建议。');
    } catch (error) {
      new Notice(error instanceof Error ? error.message : '应用建议失败。');
    }
  }

  private showResult(result: WechatAiResult): void {
    this.contentEl.empty();
    this.modalEl.addClass('is-wide');

    if (result.mode === 'review') {
      this.showReviewResult(result);
      return;
    }

    if (result.mode === 'polish') {
      this.contentEl.createEl('p', {
        cls: 'kx-ai-summary-line',
        text: `检查了 ${result.reviewed} 段文字，共建议调整 ${result.changed} 处（红线为删去，绿底为新增，支持多选或「仅采纳此段」）。` +
          (result.reviewed < result.eligible ? ' 其余段落超出本次处理范围，已保留。' : ''),
      });
    } else if (this.comparison) {
      this.contentEl.createEl('p', { cls: 'kx-ai-summary-line', text: this.comparison.layoutDescription });
    }

    const selectedPolishIds = new Set<number>(result.mode === 'polish' ? result.changes.map((c) => c.id) : []);
    const layoutSelection: WechatLayoutSelection | undefined = result.mode === 'layout'
      ? createFullWechatLayoutSelection(result.layout)
      : undefined;

    const changedGlobalKeys = new Set<WechatLayoutDiffKey>(
      (this.comparison?.layoutDiffRows ?? [])
        .filter((r) => r.changed && GLOBAL_DIFF_KEYS.includes(r.key))
        .map((r) => r.key),
    );

    const countLayoutSelected = (): { selected: number; total: number } => {
      if (result.mode !== 'layout' || !layoutSelection) return { selected: 0, total: 0 };
      let total = 0;
      let selected = 0;
      for (const k of changedGlobalKeys) {
        total++;
        if ((layoutSelection as unknown as Record<string, boolean>)[k] !== false) selected++;
      }
      for (const s of result.layout.sections ?? []) {
        total++;
        if (layoutSelection.sectionIds.has(s.id)) selected++;
      }
      for (const a of result.layout.accents ?? []) {
        total++;
        if (layoutSelection.accentIds.has(a.id)) selected++;
      }
      return { selected, total };
    };

    const getEffectiveLayout = (): WechatLayout => {
      if (result.mode !== 'layout' || !layoutSelection || !this.comparison) {
        return this.comparison?.beforeLayout ?? { theme: 'classic' };
      }
      return applySelectedWechatLayout(this.comparison.beforeLayout, result.layout, layoutSelection);
    };

    const diffSummaryHost = result.mode === 'layout' ? this.contentEl.createDiv() : undefined;

    let applyBtn: HTMLButtonElement | undefined;
    let refreshDynamicPreview: (() => void) | undefined;

    const syncUi = () => {
      if (result.mode === 'polish' && applyBtn) {
        applyBtn.disabled = selectedPolishIds.size === 0;
        applyBtn.setText(`采纳已选改动（${selectedPolishIds.size}/${result.changes.length}）`);
      } else if (result.mode === 'layout' && applyBtn) {
        const { selected, total } = countLayoutSelected();
        applyBtn.disabled = total > 0 && selected === 0;
        applyBtn.setText(total > 0 ? `采纳已选排版（${selected}/${total} 项）` : '采纳到公众号预览');
      }
      if (diffSummaryHost && result.mode === 'layout' && this.comparison?.layoutDiffRows?.length && layoutSelection) {
        this.renderLayoutDiffSummary(diffSummaryHost, this.comparison.layoutDiffRows, layoutSelection, () => {
          syncUi();
          refreshDynamicPreview?.();
        });
      }
    };

    if (this.comparison) {
      refreshDynamicPreview = this.showComparison(
        this.comparison,
        result,
        selectedPolishIds,
        layoutSelection,
        changedGlobalKeys,
        getEffectiveLayout,
        syncUi,
      );
    }

    const actions = new Setting(this.contentEl);
    actions.addButton((button) => button.setButtonText('关闭').onClick(() => this.close()));
    if (result.mode === 'polish' && result.changed === 0) return;
    actions.addButton((button) => {
      applyBtn = button.buttonEl;
      button.setCta().onClick(async () => {
        button.setDisabled(true);
        try {
          const finalResult: WechatAiResult = result.mode === 'polish'
            ? {
              ...result,
              body: applySelectedPolishChanges(this.body, result.changes, selectedPolishIds),
              changed: selectedPolishIds.size,
            }
            : {
              mode: 'layout',
              layout: getEffectiveLayout(),
            };
          await this.submitFinalResult(finalResult);
        } finally {
          if (!this.closed) {
            button.setDisabled(false);
            syncUi();
          }
        }
      });
    });

    syncUi();
  }

  private showReviewResult(result: Extract<WechatAiResult, { mode: 'review' }>): void {
    const counts = new Map<string, number>();
    for (const item of result.issues) {
      const label = WECHAT_REVIEW_CATEGORIES[item.category].label;
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }

    if (result.issues.length === 0) {
      const pass = this.contentEl.createDiv({ cls: 'kx-ai-review-pass' });
      pass.createDiv({ cls: 'kx-ai-review-pass-title', text: '✓ 全文检阅通过，未发现错别字或明显问题' });
      pass.createEl('p', {
        text: `共逐段检阅了 ${result.reviewed} 段正文${result.reviewed < result.eligible ? '（其余段落超出单次处理上限）' : ''}，可以放心发布。`,
      });
      new Setting(this.contentEl).addButton((b) => b.setButtonText('完成').setCta().onClick(() => this.close()));
      return;
    }

    const breakdown = [...counts.entries()].map(([k, v]) => `${k} ${v}`).join(' · ');
    this.contentEl.createEl('p', {
      cls: 'kx-ai-summary-line',
      text: `检阅了 ${result.reviewed} 段正文，共发现 ${result.issues.length} 处提示（${breakdown}），其中 ${result.fixableCount} 处支持勾选一键修正。`,
    });

    const selectedIndices = new Set<number>(
      result.issues.filter((i) => !!i.paragraphAfter).map((i) => i.issueIndex),
    );
    let applyBtn: HTMLButtonElement | undefined;

    const syncReviewBtn = () => {
      if (!applyBtn) return;
      applyBtn.disabled = selectedIndices.size === 0;
      applyBtn.setText(`一键修正已选问题（${selectedIndices.size}/${result.fixableCount}）`);
    };

    const tabs = this.contentEl.createDiv({ cls: 'kx-wechat-ai-tabs kx-seg', attr: { role: 'tablist' } });
    const stage = this.contentEl.createDiv({ cls: 'kx-ai-compare-stage' });
    type ReviewTab = 'list' | 'split';
    let activeTab: ReviewTab = 'list';
    const tabDefs: { key: ReviewTab; label: string }[] = [
      { key: 'list', label: `检阅问题清单 (${result.issues.length})` },
      ...(this.comparison ? [{ key: 'split' as const, label: '修正前后并排预览' }] : []),
    ];
    const tabBtns = tabDefs.map((d) => {
      const btn = tabs.createEl('button', {
        cls: 'kx-seg-btn',
        text: d.label,
        attr: { type: 'button', role: 'tab' },
      });
      btn.onclick = () => { activeTab = d.key; renderStage(); };
      return { key: d.key, btn };
    });

    const renderStage = () => {
      stage.empty();
      for (const t of tabBtns) {
        t.btn.toggleClass('is-on', t.key === activeTab);
        t.btn.setAttr('aria-selected', String(t.key === activeTab));
      }

      if (activeTab === 'split' && this.comparison) {
        const split = stage.createDiv({ cls: 'kx-ai-split' });
        const leftCol = split.createDiv({ cls: 'kx-ai-split-col' });
        leftCol.createDiv({ cls: 'kx-ai-split-label', text: '修正前（当前原文）' });
        const leftArt = leftCol.createEl('article', { cls: 'kx-wechat-ai-preview is-split', attr: { tabindex: '0' } });
        this.renderHtmlInto(leftArt, this.comparison.originalHtml);

        const rightCol = split.createDiv({ cls: 'kx-ai-split-col' });
        rightCol.createDiv({ cls: 'kx-ai-split-label is-after', text: '修正后（已选修正预览）' });
        const rightArt = rightCol.createEl('article', { cls: 'kx-wechat-ai-preview is-split', attr: { tabindex: '0' } });
        const fixedBody = applySelectedReviewIssues(this.body, result.issues, selectedIndices);
        this.renderHtmlInto(rightArt, this.comparison.renderDynamicHtml(fixedBody, this.comparison.beforeLayout, false));
        return;
      }

      if (result.fixableCount > 0) {
        const bar = stage.createDiv({ cls: 'kx-ai-pick-bar' });
        bar.createSpan({ cls: 'kx-ai-pick-count', text: `已勾选 ${selectedIndices.size} / ${result.fixableCount} 处可自动修正项` });
        const grp = bar.createDiv({ cls: 'kx-ai-pick-actions' });
        const bAll = grp.createEl('button', { cls: 'kx-inline-copy-btn', text: '全选可修正项', attr: { type: 'button' } });
        const bNone = grp.createEl('button', { cls: 'kx-inline-copy-btn', text: '全不选', attr: { type: 'button' } });
        bAll.onclick = () => {
          for (const i of result.issues) if (i.paragraphAfter) selectedIndices.add(i.issueIndex);
          syncReviewBtn();
          renderStage();
        };
        bNone.onclick = () => {
          selectedIndices.clear();
          syncReviewBtn();
          renderStage();
        };
      }

      const list = stage.createDiv({ cls: 'kx-ai-diff-list' });
      for (const issue of result.issues) {
        const fixable = !!issue.paragraphAfter;
        const checked = selectedIndices.has(issue.issueIndex);
        const card = list.createDiv({ cls: `kx-ai-diff-card${fixable && !checked ? ' is-skipped' : ''}` });
        const bar = card.createDiv({ cls: 'kx-ai-diff-card-bar' });
        const head = bar.createEl(fixable ? 'label' : 'div', { cls: 'kx-ai-diff-card-head' });

        if (fixable) {
          const cb = head.createEl('input', { type: 'checkbox' });
          cb.checked = checked;
          cb.onchange = () => {
            if (cb.checked) selectedIndices.add(issue.issueIndex);
            else selectedIndices.delete(issue.issueIndex);
            card.toggleClass('is-skipped', !cb.checked);
            syncReviewBtn();
          };
        }

        const catMeta = WECHAT_REVIEW_CATEGORIES[issue.category];
        head.createSpan({
          cls: `kx-review-tag is-${issue.severity}`,
          text: catMeta.label,
        });
        head.createSpan({ cls: 'kx-ai-diff-idx', text: `正文第 ${issue.paragraphId + 1} 段` });
        if (!fixable) {
          head.createSpan({ cls: 'kx-ai-diff-state', text: '人工复核提醒' });
        }

        if (fixable) {
          const onlyBtn = bar.createEl('button', {
            cls: 'kx-inline-copy-btn',
            text: '仅修正此项',
            attr: { type: 'button' },
          });
          onlyBtn.onclick = async () => {
            onlyBtn.disabled = true;
            await this.submitFinalResult({
              ...result,
              body: applySelectedReviewIssues(this.body, result.issues, new Set([issue.issueIndex])),
            });
          };
        }

        const fixLine = card.createDiv({ cls: 'kx-review-fix-line' });
        fixLine.createEl('del', { cls: 'kx-diff-del', text: issue.original });
        if (issue.suggestion) {
          fixLine.createSpan({ cls: 'kx-ai-arrow', text: ' → ' });
          fixLine.createEl('ins', { cls: 'kx-diff-ins', text: issue.suggestion });
        }
        card.createDiv({ cls: 'kx-review-reason', text: `原因：${issue.reason}` });
        card.createDiv({
          cls: 'kx-ai-excerpt',
          text: issue.paragraphBefore.length > 110 ? `${issue.paragraphBefore.slice(0, 110)}…` : issue.paragraphBefore,
        });
      }
    };

    renderStage();

    const actions = new Setting(this.contentEl);
    actions.addButton((b) => b.setButtonText('关闭').onClick(() => this.close()));
    if (result.fixableCount > 0) {
      actions.addButton((b) => {
        applyBtn = b.buttonEl;
        b.setCta().onClick(async () => {
          b.setDisabled(true);
          try {
            const fixed = applySelectedReviewIssues(this.body, result.issues, selectedIndices);
            await this.submitFinalResult({ ...result, body: fixed });
          } finally {
            if (!this.closed) {
              b.setDisabled(false);
              syncReviewBtn();
            }
          }
        });
      });
      syncReviewBtn();
    }
  }

  private renderLayoutDiffSummary(
    host: HTMLElement,
    rows: WechatLayoutDiffRow[],
    selection: WechatLayoutSelection,
    onToggle: () => void,
  ): void {
    host.empty();
    const grid = host.createDiv({ cls: 'kx-ai-diff-summary' });
    for (const row of rows) {
      const isGlobal = GLOBAL_DIFF_KEYS.includes(row.key);
      const isChecked = isGlobal
        ? (selection as unknown as Record<string, boolean>)[row.key] !== false
        : true;
      const card = grid.createDiv({
        cls: `kx-ai-diff-chip${row.changed ? ' is-changed' : ''}${row.changed && isGlobal ? ' is-interactive' : ''}${row.changed && isGlobal && !isChecked ? ' is-unchecked' : ''}`,
      });
      const head = card.createDiv({ cls: 'kx-ai-diff-chip-head' });
      const left = head.createDiv({ cls: 'kx-ai-diff-chip-left' });
      if (row.changed && isGlobal) {
        const cb = left.createEl('input', { type: 'checkbox' });
        cb.checked = isChecked;
        cb.onclick = (e) => e.stopPropagation();
        cb.onchange = () => {
          (selection as unknown as Record<string, boolean>)[row.key] = cb.checked;
          onToggle();
        };
        card.onclick = () => {
          const next = !cb.checked;
          cb.checked = next;
          (selection as unknown as Record<string, boolean>)[row.key] = next;
          onToggle();
        };
      }
      left.createSpan({ text: row.label });
      head.createSpan({
        cls: `kx-ai-diff-badge${row.changed ? (isChecked ? ' is-changed' : ' is-skipped') : ''}`,
        text: !row.changed ? '保持' : (isChecked ? '已选' : '跳过'),
      });
      const val = card.createDiv({ cls: 'kx-ai-diff-chip-val' });
      if (row.changed) {
        val.createSpan({ cls: 'kx-ai-before-val', text: row.before });
        val.createSpan({ cls: 'kx-ai-arrow', text: ' → ' });
        val.createSpan({ cls: 'kx-ai-after-val', text: row.after });
      } else {
        val.createSpan({ text: row.after });
      }
    }
  }

  private renderHtmlInto(target: HTMLElement, html: string): void {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    target.replaceChildren(...Array.from(doc.body.childNodes));
  }

  private showComparison(
    comparison: WechatAiComparison,
    result: Extract<WechatAiResult, { mode: 'polish' | 'layout' }>,
    selectedPolishIds: Set<number>,
    layoutSelection: WechatLayoutSelection | undefined,
    changedGlobalKeys: Set<WechatLayoutDiffKey>,
    getEffectiveLayout: () => WechatLayout,
    onSelectionChange: () => void,
  ): () => void {
    const tabs = this.contentEl.createDiv({
      cls: 'kx-wechat-ai-tabs kx-seg',
      attr: { role: 'tablist', 'aria-label': '建议对照视图' },
    });

    const stage = this.contentEl.createDiv({ cls: 'kx-ai-compare-stage' });
    type ViewKey = 'diff' | 'pick' | 'split' | 'single';
    let activeView: ViewKey = result.mode === 'polish' ? 'diff' : 'split';
    let singleAfter = true;
    let jumpIndex = -1;
    let pendingJumpSelector: string | undefined;

    const layoutTotalItems = result.mode === 'layout'
      ? changedGlobalKeys.size + (result.layout.sections?.length ?? 0) + (result.layout.accents?.length ?? 0)
      : 0;

    const tabDefs: { key: ViewKey; label: string }[] = result.mode === 'polish'
      ? [
        { key: 'diff', label: `逐段改动明细 (${result.changes.length})` },
        { key: 'split', label: '并排预览' },
        { key: 'single', label: '单栏切换' },
      ]
      : [
        { key: 'split', label: '左右并排对照' },
        { key: 'pick', label: `按项 / 按段选配 (${layoutTotalItems})` },
        { key: 'single', label: '单栏切换' },
      ];

    const tabBtns = tabDefs.map((def) => {
      const btn = tabs.createEl('button', {
        cls: 'kx-seg-btn',
        text: def.label,
        attr: { type: 'button', role: 'tab', 'aria-selected': String(def.key === activeView) },
      });
      btn.onclick = () => {
        activeView = def.key;
        renderView();
      };
      return { key: def.key, btn };
    });

    const buildSuggestedHtml = (markAi: boolean): string => {
      if (result.mode === 'polish') {
        const partialBody = applySelectedPolishChanges(this.body, result.changes, selectedPolishIds);
        return comparison.renderDynamicHtml(partialBody, comparison.beforeLayout, false);
      }
      return comparison.renderDynamicHtml(this.body, getEffectiveLayout(), markAi);
    };

    const flashAndScrollTo = (container: HTMLElement, target: HTMLElement) => {
      const cRect = container.getBoundingClientRect();
      const tRect = target.getBoundingClientRect();
      const offset = tRect.top - cRect.top + container.scrollTop - 36;
      container.scrollTo({ top: Math.max(0, offset), behavior: 'smooth' });
      target.classList.remove('kx-ai-jump-flash');
      void target.offsetWidth;
      target.classList.add('kx-ai-jump-flash');
    };

    let currentRightPreview: HTMLElement | undefined;
    let currentJumpInfo: HTMLElement | undefined;

    const refreshPreviewInPlace = () => {
      if (activeView === 'split' && currentRightPreview) {
        const scroll = currentRightPreview.scrollTop;
        this.renderHtmlInto(currentRightPreview, buildSuggestedHtml(result.mode === 'layout'));
        currentRightPreview.scrollTop = scroll;
        if (currentJumpInfo) {
          const marks = currentRightPreview.querySelectorAll('[data-kx-ai-mark]');
          currentJumpInfo.setText(marks.length ? `已标记 ${marks.length} 处章节/重点` : '当前未启用章节/重点标注');
        }
      } else if (activeView === 'single' && currentRightPreview && singleAfter) {
        const scroll = currentRightPreview.scrollTop;
        this.renderHtmlInto(currentRightPreview, buildSuggestedHtml(false));
        currentRightPreview.scrollTop = scroll;
      }
    };

    const renderView = () => {
      stage.empty();
      currentRightPreview = undefined;
      currentJumpInfo = undefined;
      for (const t of tabBtns) {
        const on = t.key === activeView;
        t.btn.toggleClass('is-on', on);
        t.btn.setAttr('aria-selected', String(on));
      }

      if (activeView === 'diff' && result.mode === 'polish') {
        const bar = stage.createDiv({ cls: 'kx-ai-pick-bar' });
        const counter = bar.createSpan({ cls: 'kx-ai-pick-count', text: `已选 ${selectedPolishIds.size} / ${result.changes.length} 处改动` });
        const btnGroup = bar.createDiv({ cls: 'kx-ai-pick-actions' });
        const selAll = btnGroup.createEl('button', { cls: 'kx-inline-copy-btn', text: '全选', attr: { type: 'button' } });
        const selNone = btnGroup.createEl('button', { cls: 'kx-inline-copy-btn', text: '全不选', attr: { type: 'button' } });
        selAll.onclick = () => {
          for (const c of result.changes) selectedPolishIds.add(c.id);
          onSelectionChange();
          renderView();
        };
        selNone.onclick = () => {
          selectedPolishIds.clear();
          onSelectionChange();
          renderView();
        };

        const list = stage.createDiv({ cls: 'kx-ai-diff-list' });
        for (const [index, change] of result.changes.entries()) {
          const checked = selectedPolishIds.has(change.id);
          const card = list.createDiv({ cls: `kx-ai-diff-card${checked ? '' : ' is-skipped'}` });
          const headRow = card.createDiv({ cls: 'kx-ai-diff-card-bar' });
          const header = headRow.createEl('label', { cls: 'kx-ai-diff-card-head' });
          const cb = header.createEl('input', { type: 'checkbox' });
          cb.checked = checked;
          header.createSpan({ cls: 'kx-ai-diff-idx', text: `第 ${index + 1} 处改动 · 正文第 ${change.id + 1} 段` });
          const stateSpan = header.createSpan({ cls: 'kx-ai-diff-state', text: checked ? '将采纳' : '已跳过' });
          cb.onchange = () => {
            if (cb.checked) selectedPolishIds.add(change.id);
            else selectedPolishIds.delete(change.id);
            card.toggleClass('is-skipped', !cb.checked);
            stateSpan.setText(cb.checked ? '将采纳' : '已跳过');
            counter.setText(`已选 ${selectedPolishIds.size} / ${result.changes.length} 处改动`);
            onSelectionChange();
          };

          const onlyBtn = headRow.createEl('button', {
            cls: 'kx-inline-copy-btn',
            text: '仅采纳此段',
            attr: { type: 'button' },
          });
          onlyBtn.onclick = async () => {
            onlyBtn.disabled = true;
            await this.submitFinalResult({
              ...result,
              body: applySelectedPolishChanges(this.body, result.changes, new Set([change.id])),
              changed: 1,
            });
          };

          const body = card.createDiv({ cls: 'kx-ai-diff-inline' });
          for (const part of diffWechatText(change.before, change.after)) {
            if (part.type === 'del') body.createEl('del', { cls: 'kx-diff-del', text: part.text });
            else if (part.type === 'ins') body.createEl('ins', { cls: 'kx-diff-ins', text: part.text });
            else body.createSpan({ text: part.text });
          }
        }
        return;
      }

      if (activeView === 'pick' && result.mode === 'layout' && layoutSelection) {
        const bar = stage.createDiv({ cls: 'kx-ai-pick-bar' });
        bar.createSpan({ cls: 'kx-ai-pick-count', text: '勾选想要保留的排版改动，也可单独只采纳某一段重点或某个章节' });
        const btnGroup = bar.createDiv({ cls: 'kx-ai-pick-actions' });
        const addQuick = (label: string, fn: () => void) => {
          const b = btnGroup.createEl('button', { cls: 'kx-inline-copy-btn', text: label, attr: { type: 'button' } });
          b.onclick = () => { fn(); onSelectionChange(); renderView(); };
        };
        addQuick('全选', () => {
          for (const k of GLOBAL_DIFF_KEYS) (layoutSelection as unknown as Record<string, boolean>)[k] = true;
          for (const s of result.layout.sections ?? []) layoutSelection.sectionIds.add(s.id);
          for (const a of result.layout.accents ?? []) layoutSelection.accentIds.add(a.id);
        });
        addQuick('只采纳全局风格', () => {
          for (const k of GLOBAL_DIFF_KEYS) (layoutSelection as unknown as Record<string, boolean>)[k] = true;
          layoutSelection.sectionIds.clear();
          layoutSelection.accentIds.clear();
        });
        addQuick('只采纳重点段落', () => {
          for (const k of GLOBAL_DIFF_KEYS) (layoutSelection as unknown as Record<string, boolean>)[k] = false;
          layoutSelection.sectionIds.clear();
          layoutSelection.accentIds = new Set((result.layout.accents ?? []).map((a) => a.id));
        });
        addQuick('全不选', () => {
          for (const k of GLOBAL_DIFF_KEYS) (layoutSelection as unknown as Record<string, boolean>)[k] = false;
          layoutSelection.sectionIds.clear();
          layoutSelection.accentIds.clear();
        });

        const list = stage.createDiv({ cls: 'kx-ai-diff-list' });
        const chapterMap = new Map((comparison.chapters ?? []).map((c) => [c.id, c.title]));

        const accents = result.layout.accents ?? [];
        if (accents.length) {
          list.createDiv({ cls: 'kx-ai-pick-group-title', text: `重点段落标注（${accents.length} 段，可逐段勾选或单独采纳）` });
          for (const acc of accents) {
            const checked = layoutSelection.accentIds.has(acc.id);
            const card = list.createDiv({ cls: `kx-ai-diff-card${checked ? '' : ' is-skipped'}` });
            const headRow = card.createDiv({ cls: 'kx-ai-diff-card-bar' });
            const label = headRow.createEl('label', { cls: 'kx-ai-diff-card-head' });
            const cb = label.createEl('input', { type: 'checkbox' });
            cb.checked = checked;
            const kindLabel = acc.style === 'lead' ? '导语高亮' : '重点金句卡片';
            label.createSpan({ cls: 'kx-ai-diff-idx', text: `正文第 ${acc.id + 1} 段 · ${kindLabel}` });
            const stateSpan = label.createSpan({ cls: 'kx-ai-diff-state', text: checked ? '将采纳' : '已跳过' });
            cb.onchange = () => {
              if (cb.checked) layoutSelection.accentIds.add(acc.id);
              else layoutSelection.accentIds.delete(acc.id);
              card.toggleClass('is-skipped', !cb.checked);
              stateSpan.setText(cb.checked ? '将采纳' : '已跳过');
              onSelectionChange();
            };

            const actionsWrap = headRow.createDiv({ cls: 'kx-ai-pick-actions' });
            const locateBtn = actionsWrap.createEl('button', {
              cls: 'kx-inline-copy-btn',
              text: '在预览定位',
              attr: { type: 'button' },
            });
            locateBtn.onclick = () => {
              if (!layoutSelection.accentIds.has(acc.id)) {
                layoutSelection.accentIds.add(acc.id);
                onSelectionChange();
              }
              pendingJumpSelector = `[data-kx-ai-accent="${acc.id}"]`;
              activeView = 'split';
              renderView();
            };
            const onlyBtn = actionsWrap.createEl('button', {
              cls: 'kx-inline-copy-btn',
              text: '仅采纳此段',
              attr: { type: 'button' },
            });
            onlyBtn.onclick = async () => {
              onlyBtn.disabled = true;
              const emptySel: WechatLayoutSelection = {
                preset: false, theme: false, fontPair: false, headings: false,
                h3Style: false, numberStyle: false, highlightStyle: false, dividerStyle: false,
                surface: false, quote: false, numberedHeadings: false,
                sectionIds: new Set(), accentIds: new Set([acc.id]),
              };
              await this.submitFinalResult({
                mode: 'layout',
                layout: applySelectedWechatLayout(comparison.beforeLayout, result.layout, emptySel),
              });
            };

            const excerpt = comparison.paragraphExcerpts?.get(acc.id) ?? '（该段文字内容）';
            card.createDiv({ cls: 'kx-ai-excerpt', text: excerpt });
          }
        }

        const sections = result.layout.sections ?? [];
        if (sections.length) {
          list.createDiv({ cls: 'kx-ai-pick-group-title', text: `章节框架编排（${sections.length} 个章节）` });
          for (const sec of sections) {
            const checked = layoutSelection.sectionIds.has(sec.id);
            const card = list.createDiv({ cls: `kx-ai-diff-card${checked ? '' : ' is-skipped'}` });
            const headRow = card.createDiv({ cls: 'kx-ai-diff-card-bar' });
            const label = headRow.createEl('label', { cls: 'kx-ai-diff-card-head' });
            const cb = label.createEl('input', { type: 'checkbox' });
            cb.checked = checked;
            const title = chapterMap.get(sec.id) ?? `第 ${sec.id} 节`;
            label.createSpan({ cls: 'kx-ai-diff-idx', text: `章节「${title}」→ ${SECTION_STYLE_LABELS[sec.style] ?? sec.style}` });
            const stateSpan = label.createSpan({ cls: 'kx-ai-diff-state', text: checked ? '将采纳' : '已跳过' });
            cb.onchange = () => {
              if (cb.checked) layoutSelection.sectionIds.add(sec.id);
              else layoutSelection.sectionIds.delete(sec.id);
              card.toggleClass('is-skipped', !cb.checked);
              stateSpan.setText(cb.checked ? '将采纳' : '已跳过');
              onSelectionChange();
            };

            const actionsWrap = headRow.createDiv({ cls: 'kx-ai-pick-actions' });
            const locateBtn = actionsWrap.createEl('button', {
              cls: 'kx-inline-copy-btn',
              text: '在预览定位',
              attr: { type: 'button' },
            });
            locateBtn.onclick = () => {
              if (!layoutSelection.sectionIds.has(sec.id)) {
                layoutSelection.sectionIds.add(sec.id);
                onSelectionChange();
              }
              pendingJumpSelector = `[data-kx-ai-section="${sec.id}"]`;
              activeView = 'split';
              renderView();
            };
            const onlyBtn = actionsWrap.createEl('button', {
              cls: 'kx-inline-copy-btn',
              text: '仅采纳此章',
              attr: { type: 'button' },
            });
            onlyBtn.onclick = async () => {
              onlyBtn.disabled = true;
              const emptySel: WechatLayoutSelection = {
                preset: false, theme: false, fontPair: false, headings: false,
                h3Style: false, numberStyle: false, highlightStyle: false, dividerStyle: false,
                surface: false, quote: false, numberedHeadings: false,
                sectionIds: new Set([sec.id]), accentIds: new Set(),
              };
              await this.submitFinalResult({
                mode: 'layout',
                layout: applySelectedWechatLayout(comparison.beforeLayout, result.layout, emptySel),
              });
            };
          }
        }

        const globalRows = (comparison.layoutDiffRows ?? []).filter((r) => r.changed && GLOBAL_DIFF_KEYS.includes(r.key));
        if (globalRows.length) {
          list.createDiv({ cls: 'kx-ai-pick-group-title', text: `全局版式与视觉风格（${globalRows.length} 项变化）` });
          for (const row of globalRows) {
            const checked = (layoutSelection as unknown as Record<string, boolean>)[row.key] !== false;
            const card = list.createDiv({ cls: `kx-ai-diff-card${checked ? '' : ' is-skipped'}` });
            const headRow = card.createDiv({ cls: 'kx-ai-diff-card-bar' });
            const label = headRow.createEl('label', { cls: 'kx-ai-diff-card-head' });
            const cb = label.createEl('input', { type: 'checkbox' });
            cb.checked = checked;
            label.createSpan({ cls: 'kx-ai-diff-idx', text: `${row.label}：${row.before} → ${row.after}` });
            const stateSpan = label.createSpan({ cls: 'kx-ai-diff-state', text: checked ? '将采纳' : '已跳过' });
            cb.onchange = () => {
              (layoutSelection as unknown as Record<string, boolean>)[row.key] = cb.checked;
              card.toggleClass('is-skipped', !cb.checked);
              stateSpan.setText(cb.checked ? '将采纳' : '已跳过');
              onSelectionChange();
            };
          }
        }

        if (!accents.length && !sections.length && !globalRows.length) {
          list.createEl('p', { cls: 'kx-ai-summary-line', text: '本次 AI 建议与当前排版完全一致，没有额外改动项。' });
        }
        return;
      }

      if (activeView === 'split') {
        let jumpBtn: HTMLButtonElement | undefined;
        if (result.mode === 'layout') {
          const jumpBar = stage.createDiv({ cls: 'kx-ai-jump-bar' });
          currentJumpInfo = jumpBar.createSpan({ cls: 'kx-ai-pick-count' });
          jumpBtn = jumpBar.createEl('button', {
            cls: 'kx-inline-copy-btn',
            text: '定位下一处重点 ↓',
            attr: { type: 'button' },
          });
        }

        const split = stage.createDiv({ cls: 'kx-ai-split' });
        const leftCol = split.createDiv({ cls: 'kx-ai-split-col' });
        leftCol.createDiv({ cls: 'kx-ai-split-label', text: result.mode === 'polish' ? '润色前（当前原文）' : '排版前（当前效果）' });
        const leftArt = leftCol.createEl('article', { cls: 'kx-wechat-ai-preview is-split', attr: { tabindex: '0' } });
        this.renderHtmlInto(leftArt, comparison.originalHtml);

        const rightCol = split.createDiv({ cls: 'kx-ai-split-col' });
        rightCol.createDiv({ cls: 'kx-ai-split-label is-after', text: result.mode === 'polish' ? '润色后（已选改动预览）' : '排版后（已选方案预览）' });
        const rightArt = rightCol.createEl('article', { cls: 'kx-wechat-ai-preview is-split', attr: { tabindex: '0' } });
        this.renderHtmlInto(rightArt, buildSuggestedHtml(result.mode === 'layout'));
        currentRightPreview = rightArt;

        let syncing = false;
        const syncScroll = (from: HTMLElement, to: HTMLElement) => {
          if (syncing) return;
          syncing = true;
          const maxFrom = Math.max(1, from.scrollHeight - from.clientHeight);
          const ratio = from.scrollTop / maxFrom;
          to.scrollTop = ratio * Math.max(0, to.scrollHeight - to.clientHeight);
          window.requestAnimationFrame(() => { syncing = false; });
        };
        leftArt.addEventListener('scroll', () => syncScroll(leftArt, rightArt));
        rightArt.addEventListener('scroll', () => syncScroll(rightArt, leftArt));

        if (result.mode === 'layout' && currentJumpInfo && jumpBtn) {
          const activeJumpInfo = currentJumpInfo;
          const activeJumpBtn = jumpBtn;
          const updateJumpCount = () => {
            const marks = rightArt.querySelectorAll('[data-kx-ai-mark]');
            activeJumpInfo.setText(marks.length ? `已标记 ${marks.length} 处章节/重点（点击右侧快速跳转查看）` : '当前未启用章节/重点标注');
            activeJumpBtn.disabled = marks.length === 0;
          };
          updateJumpCount();
          activeJumpBtn.onclick = () => {
            const marks = Array.from(rightArt.querySelectorAll<HTMLElement>('[data-kx-ai-mark]'));
            if (!marks.length) return;
            jumpIndex = (jumpIndex + 1) % marks.length;
            flashAndScrollTo(rightArt, marks[jumpIndex]);
            activeJumpBtn.setText(`定位下一处重点 (${jumpIndex + 1}/${marks.length}) ↓`);
          };
          if (pendingJumpSelector) {
            const target = rightArt.querySelector<HTMLElement>(pendingJumpSelector);
            pendingJumpSelector = undefined;
            if (target) {
              window.requestAnimationFrame(() => flashAndScrollTo(rightArt, target));
            }
          }
        }
        return;
      }

      const toggleRow = stage.createDiv({ cls: 'kx-ai-single-toggle kx-seg' });
      const bBefore = toggleRow.createEl('button', { cls: 'kx-seg-btn', text: '当前效果', attr: { type: 'button' } });
      const bAfter = toggleRow.createEl('button', { cls: 'kx-seg-btn', text: 'AI 建议（已选）', attr: { type: 'button' } });
      const article = stage.createEl('article', { cls: 'kx-wechat-ai-preview', attr: { tabindex: '0' } });
      currentRightPreview = article;
      const syncSingle = () => {
        const scroll = article.scrollTop;
        this.renderHtmlInto(article, singleAfter ? buildSuggestedHtml(false) : comparison.originalHtml);
        article.scrollTop = scroll;
        bBefore.toggleClass('is-on', !singleAfter);
        bAfter.toggleClass('is-on', singleAfter);
      };
      bBefore.onclick = () => { singleAfter = false; syncSingle(); };
      bAfter.onclick = () => { singleAfter = true; syncSingle(); };
      syncSingle();
    };

    renderView();
    return refreshPreviewInPlace;
  }
}
