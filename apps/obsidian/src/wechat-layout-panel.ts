import { chooseAccent } from './accent.js';
import { Notice, type App } from 'obsidian';
import {
  isWechatDividerStyle, isWechatFontPair, isWechatH3Style, isWechatHeadingStyle, isWechatHighlightStyle,
  isWechatNumberFont, isWechatNumberStyle, isWechatPreset, isWechatTheme,
  normalizeWechatFormat, resolveWechatFormat, resolveWechatPalette, sanitizeHexColor,
  WECHAT_DIVIDER_STYLES, WECHAT_FONT_PAIRS, WECHAT_H3_STYLES, WECHAT_HEADING_STYLES,
  WECHAT_HIGHLIGHT_STYLES, WECHAT_NUMBER_FONTS, WECHAT_NUMBER_STYLES, WECHAT_PRESETS,
  WECHAT_SURFACES, WECHAT_THEMES,
  type SavedWechatLayout, type WechatCaptionStyle, type WechatDividerStyle, type WechatFontPair,
  type WechatFormat, type WechatH3Style, type WechatHeadingStyle, type WechatHighlightStyle,
  type WechatLayout, type WechatNumberFont, type WechatNumberStyle, type WechatPreset,
  type WechatQuoteStyle, type WechatSurface, type WechatTableMode, type WechatTableStyle, type WechatTheme,
} from './wechat-layout.js';
import {
  isWechatSectionStyle, suggestWechatSectionStyles, WECHAT_SECTION_STYLES,
  type WechatSection, type WechatSectionLayout,
} from './wechat-sections.js';

export interface WechatStudioActions {
  change(layout: WechatLayout): void;
  setDefault(layout: WechatLayout, name?: string): Promise<void>;
  defaultLayoutName(): string;
  defaultTheme(): WechatTheme;
  defaultFormat(): WechatFormat;
  savedLayouts(): SavedWechatLayout[];
  saveSavedLayout(name: string, layout: WechatLayout, options?: { overwrite?: boolean; setDefault?: boolean }): Promise<void>;
  renameSavedLayout(oldName: string, newName: string): Promise<void>;
  deleteSavedLayout(name: string): Promise<void>;
  onDrawerOpenChange(open: boolean): void;
}

export interface WechatStudioMount {
  app: App;
  quickbarEl: HTMLElement;
  drawerEl: HTMLElement;
  scrimEl: HTMLElement;
  initial: WechatLayout;
  initialOpen: boolean;
  chapters: WechatSection[];
  actions: WechatStudioActions;
}

interface BuiltinEntry {
  id: string;
  preset: WechatPreset;
  theme: WechatTheme;
  name: string;
}

const BUILTIN_ENTRIES: BuiltinEntry[] = [
  { id: 'builtin:longform', preset: 'longform', theme: 'classic', name: WECHAT_PRESETS.longform.label },
  { id: 'builtin:tutorial', preset: 'tutorial', theme: 'slate', name: WECHAT_PRESETS.tutorial.label },
  { id: 'builtin:review', preset: 'review', theme: 'journal', name: WECHAT_PRESETS.review.label },
  { id: 'builtin:brief', preset: 'brief', theme: 'mono', name: WECHAT_PRESETS.brief.label },
];

const CHAPTER_PILLS: { key: '' | keyof typeof WECHAT_SECTION_STYLES; label: string }[] = [
  { key: '', label: '默认' },
  { key: 'steps', label: '步骤' },
  { key: 'case', label: '案例' },
  { key: 'summary', label: '结论' },
];

function layoutFingerprint(theme: WechatTheme, format: WechatFormat): string {
  return JSON.stringify({ theme, format: normalizeWechatFormat(format) });
}

function sliderPercent(value: number, min: number, max: number): string {
  const pct = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  return `${pct.toFixed(1)}%`;
}

function defaultFontPairFor(theme: WechatTheme, format: WechatFormat): WechatFontPair {
  if (format.fontPair) return format.fontPair;
  if (theme === 'paper') return 'serif';
  const resolved = resolveWechatFormat(format);
  return resolved.headings === 'rule' ? 'editorial' : 'sans';
}

export function mountWechatStudio(config: WechatStudioMount): {
  setOpen(open: boolean): void;
  isOpen(): boolean;
  dispose(): void;
} {
  const { quickbarEl, drawerEl, scrimEl, initial, chapters, actions } = config;

  let theme: WechatTheme = isWechatTheme(initial.theme) ? initial.theme : 'classic';
  let format: WechatFormat = normalizeWechatFormat(initial.format);
  let sections: WechatSectionLayout[] = initial.sections ? initial.sections.slice() : [];

  let drawerOpen = config.initialOpen;
  let drawerTab: 'details' | 'formats' = 'details';
  let popoverOpen = false;
  let formatFilter: 'all' | 'custom' | 'builtin' = 'all';
  let searchQuery = '';
  let renamingName: string | null = null;
  let pending = false;

  const initialMatch = actions.savedLayouts().find(
    (entry) => layoutFingerprint(entry.theme, entry.format) === layoutFingerprint(theme, format),
  );
  let activeCustomName: string | null = initialMatch?.name ?? null;
  let baseline = layoutFingerprint(theme, format);
  let baselineState: { theme: WechatTheme; format: WechatFormat } = { theme, format: { ...format } };

  const isModified = () => layoutFingerprint(theme, format) !== baseline;

  function activeMeta(): { name: string; isCustom: boolean; isDefault: boolean } {
    const defName = actions.defaultLayoutName();
    if (activeCustomName) {
      const exists = actions.savedLayouts().some((entry) => entry.name === activeCustomName);
      if (exists) {
        return { name: activeCustomName, isCustom: true, isDefault: defName === activeCustomName };
      }
      activeCustomName = null;
    }
    const presetLabel = WECHAT_PRESETS[format.preset].label;
    const matchesDef = !defName &&
      actions.defaultTheme() === theme &&
      layoutFingerprint(actions.defaultTheme(), actions.defaultFormat()) === layoutFingerprint(theme, format);
    return { name: presetLabel, isCustom: false, isDefault: matchesDef };
  }

  function emitChange(): void {
    actions.change({
      ...initial,
      theme,
      format: normalizeWechatFormat(format),
      sections: sections.slice(),
    });
  }

  function updateState(patch: Partial<WechatFormat>, nextTheme?: WechatTheme): void {
    if (nextTheme) theme = nextTheme;
    format = normalizeWechatFormat({ ...format, ...patch });
    emitChange();
    renderAll();
  }

  function applyCustomLayout(entry: SavedWechatLayout): void {
    theme = entry.theme;
    format = normalizeWechatFormat(entry.format);
    activeCustomName = entry.name;
    baseline = layoutFingerprint(theme, format);
    baselineState = { theme, format: { ...format } };
    popoverOpen = false;
    emitChange();
    renderAll();
    new Notice(`已套用「${entry.name}」`);
  }

  function applyBuiltinLayout(entry: BuiltinEntry): void {
    theme = entry.theme;
    format = normalizeWechatFormat({ preset: entry.preset });
    activeCustomName = null;
    baseline = layoutFingerprint(theme, format);
    baselineState = { theme, format: { ...format } };
    popoverOpen = false;
    emitChange();
    renderAll();
    new Notice(`已套用内置模板「${entry.name}」`);
  }

  function setDrawerOpen(next: boolean, tab?: 'details' | 'formats'): void {
    drawerOpen = next;
    if (tab) drawerTab = tab;
    drawerEl.hidden = !drawerOpen;
    scrimEl.toggleClass('is-open', drawerOpen);
    actions.onDrawerOpenChange(drawerOpen);
    renderAll();
  }

  // Drawer persistent chrome
  drawerEl.empty();
  const drawerHead = drawerEl.createDiv({ cls: 'kx-v4-drawer-head' });
  const drawerTabs = drawerHead.createDiv({ cls: 'kx-v4-drawer-tabs', attr: { role: 'tablist', 'aria-label': '排版视图切换' } });
  const detailsTabBtn = drawerTabs.createEl('button', {
    cls: 'kx-v4-drawer-tab',
    text: '格式详情',
    attr: { type: 'button', role: 'tab', 'aria-selected': 'true' },
  });
  const formatsTabBtn = drawerTabs.createEl('button', {
    cls: 'kx-v4-drawer-tab',
    attr: { type: 'button', role: 'tab', 'aria-selected': 'false' },
  });
  formatsTabBtn.createSpan({ text: '我的格式' });
  const fmtBadge = formatsTabBtn.createSpan({ cls: 'kx-v4-tab-badge', text: '0' });
  const closeDrawerBtn = drawerHead.createEl('button', {
    cls: 'kx-v4-btn is-ghost',
    text: '收起',
    attr: { type: 'button' },
  });
  const drawerBody = drawerEl.createDiv({ cls: 'kx-v4-drawer-body' });
  const drawerFoot = drawerEl.createDiv({ cls: 'kx-v4-drawer-foot' });

  detailsTabBtn.onclick = () => setDrawerOpen(true, 'details');
  formatsTabBtn.onclick = () => setDrawerOpen(true, 'formats');
  closeDrawerBtn.onclick = () => setDrawerOpen(false);
  scrimEl.onclick = () => setDrawerOpen(false);

  const onDocClick = (event: MouseEvent) => {
    if (!popoverOpen) return;
    const target = event.target as HTMLElement | null;
    if (target && !target.closest('.kx-v4-fmt-wrap')) {
      popoverOpen = false;
      renderQuickbar();
    }
  };
  const onDocKeydown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    if (popoverOpen) {
      popoverOpen = false;
      renderQuickbar();
    } else if (drawerOpen) {
      setDrawerOpen(false);
    }
  };
  document.addEventListener('click', onDocClick);
  document.addEventListener('keydown', onDocKeydown);

  async function runSave(name: string, options?: { overwrite?: boolean; setDefault?: boolean }): Promise<boolean> {
    if (pending) return false;
    const clean = name.trim();
    if (!clean) return false;
    pending = true;
    try {
      await actions.saveSavedLayout(clean, { theme, format: normalizeWechatFormat(format) }, options);
      activeCustomName = clean;
      baseline = layoutFingerprint(theme, format);
      baselineState = { theme, format: { ...format } };
      popoverOpen = false;
      renderAll();
      new Notice(options?.overwrite
        ? `已更新「${clean}」`
        : `已保存格式「${clean}」${options?.setDefault ? '并设为默认' : ''}`);
      return true;
    } catch (error) {
      new Notice(error instanceof Error ? error.message : '保存格式失败。');
      return false;
    } finally {
      pending = false;
    }
  }

  function renderQuickbar(): void {
    quickbarEl.empty();
    const meta = activeMeta();
    const mod = isModified();
    const resolved = resolveWechatFormat(format);
    const palette = resolveWechatPalette(theme, resolved.customAccent);
    const fontPairKey = defaultFontPairFor(theme, format);
    const fontSpec = WECHAT_FONT_PAIRS[fontPairKey];

    // 1. Active Format Pill + Anchored Popover
    const fmtWrap = quickbarEl.createDiv({ cls: 'kx-v4-fmt-wrap' });
    const fmtBtn = fmtWrap.createEl('button', {
      cls: 'kx-v4-fmt-trigger',
      attr: { type: 'button', 'aria-expanded': String(popoverOpen), title: `当前格式：${meta.name}` },
    });
    const swatch = fmtBtn.createSpan({ cls: 'kx-v4-fmt-swatch', text: '永' });
    swatch.style.backgroundColor = palette.tint;
    swatch.style.color = palette.accent;
    swatch.style.fontFamily = fontSpec.heading;
    fmtBtn.createSpan({ cls: 'kx-v4-fmt-name', text: meta.name });
    if (mod) fmtBtn.createSpan({ cls: 'kx-v4-pill-warn', text: '已改' });
    else if (meta.isDefault) fmtBtn.createSpan({ cls: 'kx-v4-pill-gold', text: '默认' });
    fmtBtn.createSpan({ cls: 'kx-v4-caret', text: '▾' });
    fmtBtn.onclick = (event) => {
      event.stopPropagation();
      popoverOpen = !popoverOpen;
      renderQuickbar();
    };

    if (popoverOpen) {
      const pop = fmtWrap.createDiv({ cls: 'kx-v4-popover' });
      const saved = actions.savedLayouts();
      const head1 = pop.createDiv({ cls: 'kx-v4-pop-head' });
      head1.createSpan({ text: '我的格式（自定义）' });
      head1.createSpan({ text: `${saved.length} 套` });

      if (saved.length) {
        const list = pop.createDiv({ cls: 'kx-v4-pop-list' });
        for (const entry of saved) {
          const ep = resolveWechatPalette(entry.theme, entry.format.customAccent);
          const ef = WECHAT_FONT_PAIRS[defaultFontPairFor(entry.theme, entry.format)];
          const er = resolveWechatFormat(entry.format);
          const isActive = activeCustomName === entry.name;
          const isDef = actions.defaultLayoutName() === entry.name;
          const item = list.createEl('button', {
            cls: `kx-v4-pop-item${isActive ? ' is-active' : ''}`,
            attr: { type: 'button' },
          });
          const sw = item.createSpan({ cls: 'kx-v4-fmt-swatch', text: '永' });
          sw.style.backgroundColor = ep.tint;
          sw.style.color = ep.accent;
          sw.style.fontFamily = ef.heading;
          const main = item.createDiv({ cls: 'kx-v4-pop-main' });
          const titleRow = main.createDiv({ cls: 'kx-v4-pop-name' });
          titleRow.createSpan({ text: entry.name });
          if (isDef) titleRow.createSpan({ cls: 'kx-v4-pill-gold', text: '默认' });
          main.createDiv({ cls: 'kx-v4-pop-sub', text: `${ef.label} · ${ep.label} · ${er.fontSize}px` });
          if (isActive) item.createSpan({ cls: 'kx-v4-pill-live', text: '使用中' });
          item.onclick = () => applyCustomLayout(entry);
        }
      } else {
        const empty = pop.createDiv({ cls: 'kx-v4-pop-empty' });
        empty.createDiv({ text: '还没有保存自定义格式' });
        empty.createDiv({ text: '微调样式后在下方命名即可保存' });
      }

      const head2 = pop.createDiv({ cls: 'kx-v4-pop-head' });
      head2.createSpan({ text: '内置基础模板' });
      head2.createSpan({ text: '4 套' });
      const bGrid = pop.createDiv({ cls: 'kx-v4-pop-builtins' });
      for (const entry of BUILTIN_ENTRIES) {
        const bp = WECHAT_THEMES[entry.theme];
        const isActive = !activeCustomName && format.preset === entry.preset && theme === entry.theme;
        const btn = bGrid.createEl('button', {
          cls: `kx-v4-pop-builtin${isActive ? ' is-active' : ''}`,
          attr: { type: 'button' },
        });
        btn.createSpan({ cls: 'kx-v4-mini-dot' }).style.backgroundColor = bp.accent;
        btn.createSpan({ text: entry.name });
        btn.onclick = () => applyBuiltinLayout(entry);
      }

      const form = pop.createEl('form', { cls: 'kx-v4-pop-save' });
      const input = form.createEl('input', {
        cls: 'kx-v4-input',
        type: 'text',
        attr: { maxlength: '32', placeholder: '将当前样式存为新格式…', required: 'true', 'aria-label': '新格式名称' },
      });
      form.createEl('button', { cls: 'kx-v4-btn is-primary', text: '保存', attr: { type: 'submit' } });
      form.onsubmit = (event) => {
        event.preventDefault();
        void runSave(input.value, { overwrite: false, setDefault: false });
      };

      const foot = pop.createDiv({ cls: 'kx-v4-pop-foot' });
      const setDefBtn = foot.createEl('button', {
        cls: 'kx-v4-btn is-ghost',
        text: meta.isDefault ? '★ 当前为默认' : '☆ 设为默认',
        attr: { type: 'button' },
      });
      setDefBtn.disabled = meta.isDefault;
      setDefBtn.onclick = async () => {
        await actions.setDefault({ theme, format: normalizeWechatFormat(format) }, meta.isCustom ? meta.name : '');
        renderAll();
      };
      const openMgr = foot.createEl('button', {
        cls: 'kx-v4-btn is-ghost is-accent-link',
        text: '管理全部格式 →',
        attr: { type: 'button' },
      });
      openMgr.onclick = () => {
        popoverOpen = false;
        setDrawerOpen(true, 'formats');
      };
    }

    // 2. Quick themes and custom accent
    const dots = quickbarEl.createDiv({ cls: 'kx-v4-dots', attr: { role: 'group', 'aria-label': '快捷配色' } });
    for (const [id, pal] of Object.entries(WECHAT_THEMES)) {
      const dot = dots.createEl('button', {
        cls: 'kx-v4-dot-btn',
        attr: { type: 'button', title: pal.label, 'aria-label': pal.label, 'aria-pressed': String(theme === id && !resolved.customAccent) },
      });
      dot.style.backgroundColor = pal.accent;
      dot.onclick = () => {
        if (isWechatTheme(id)) updateState({ customAccent: undefined }, id);
      };
    }

    const choose = dots.createEl('button', {
      cls: 'gd-choose', text: '配色', attr: { type:'button', title:'试色、输入色值或恢复主题色' },
    });
    choose.createSpan().style.background = resolved.customAccent ?? '';
    choose.onclick = () => chooseAccent(config.app, theme, resolved.customAccent, customAccent => {
      if (choose.isConnected) updateState({ customAccent });
    });

    // 3. Quick Font Size Stepper (12–20px)
    const stepPill = quickbarEl.createDiv({ cls: 'kx-v4-stepper-pill', attr: { role: 'group', 'aria-label': '快捷字号' } });
    const dec = stepPill.createEl('button', { text: 'A−', attr: { type: 'button', title: '减小字号' } });
    stepPill.createSpan({ cls: 'kx-v4-stepper-val', text: `${resolved.fontSize}px` });
    const inc = stepPill.createEl('button', { text: 'A+', attr: { type: 'button', title: '增大字号' } });
    dec.onclick = () => updateState({ fontSize: Math.max(12, Number((resolved.fontSize - 0.5).toFixed(1))) });
    inc.onclick = () => updateState({ fontSize: Math.min(20, Number((resolved.fontSize + 0.5).toFixed(1))) });
  }

  function createSwitchRow(parent: HTMLElement, label: string, checked: boolean, onChange: (val: boolean) => void): void {
    const row = parent.createEl('label', { cls: 'kx-v4-switch-row' });
    row.createSpan({ text: label });
    const wrap = row.createSpan({ cls: 'kx-v4-switch' });
    const input = wrap.createEl('input', { type: 'checkbox', attr: { role: 'switch' } });
    input.checked = checked;
    wrap.createSpan({ cls: 'kx-v4-switch-track' });
    input.onchange = () => onChange(input.checked);
  }

  function createSegGroup<T extends string | number>(
    parent: HTMLElement,
    ariaLabel: string,
    items: { value: T; label: string }[],
    current: T,
    onSelect: (value: T) => void,
    compact = false,
  ): void {
    const seg = parent.createDiv({
      cls: `kx-v4-seg${compact ? ' is-compact' : ''}`,
      attr: { role: 'radiogroup', 'aria-label': ariaLabel },
    });
    for (const item of items) {
      const btn = seg.createEl('button', {
        text: item.label,
        attr: { type: 'button', role: 'radio', 'aria-checked': String(item.value === current) },
      });
      btn.onclick = () => onSelect(item.value);
    }
  }

  function createSliderBlock(
    parent: HTMLElement,
    label: string,
    value: number,
    min: number,
    max: number,
    step: number,
    unit: string,
    chips: number[],
    digits: number,
    onChange: (next: number) => void,
  ): void {
    const block = parent.createDiv({ cls: 'kx-v4-slider-block' });
    const top = block.createDiv({ cls: 'kx-v4-slider-top' });
    const left = top.createDiv({ cls: 'kx-v4-slider-label' });
    left.createSpan({ text: label });
    const readout = left.createSpan({
      cls: 'kx-v4-val-pill',
      text: `${digits ? value.toFixed(digits) : value}${unit}`,
    });
    const chipRow = top.createDiv({ cls: 'kx-v4-quick-chips' });
    for (const v of chips) {
      const chip = chipRow.createEl('button', {
        cls: `kx-v4-qchip${Math.abs(value - v) < 0.01 ? ' is-on' : ''}`,
        text: String(v),
        attr: { type: 'button' },
      });
      chip.onclick = () => onChange(v);
    }
    const range = block.createEl('input', {
      cls: 'kx-v4-range',
      type: 'range',
      attr: { min: String(min), max: String(max), step: String(step), 'aria-label': label },
    });
    range.value = String(value);
    range.style.setProperty('--pct', sliderPercent(value, min, max));
    range.oninput = () => {
      const next = digits ? Number(range.valueAsNumber.toFixed(digits)) : range.valueAsNumber;
      range.style.setProperty('--pct', sliderPercent(next, min, max));
      readout.setText(`${digits ? next.toFixed(digits) : next}${unit}`);
      onChange(next);
    };
  }

  const FEATURED_FONTS: WechatFontPair[] = ['sans', 'serif', 'editorial', 'kaiti', 'humanist', 'geek'];

  function createSelectRow<T extends string>(
    parent: HTMLElement,
    label: string,
    options: { value: T; label: string }[],
    current: T,
    onChange: (value: T) => void,
  ): void {
    const row = parent.createDiv({ cls: 'kx-v4-select-row' });
    row.createSpan({ cls: 'kx-v4-select-label', text: label });
    const select = row.createEl('select', { cls: 'kx-v4-select', attr: { 'aria-label': label } });
    for (const opt of options) {
      const el = select.createEl('option', { value: opt.value, text: opt.label });
      if (opt.value === current) el.selected = true;
    }
    select.onchange = () => onChange(select.value as T);
  }

  function renderDetailsTab(): void {
    drawerBody.empty();
    const resolved = resolveWechatFormat(format);
    const palette = resolveWechatPalette(theme, resolved.customAccent);
    const activeFontKey = defaultFontPairFor(theme, format);

    // Card 01: 字体搭配、序号与自定义字体
    const card1 = drawerBody.createEl('section', { cls: 'kx-v4-card' });
    const h1 = card1.createDiv({ cls: 'kx-v4-card-head' });
    const t1 = h1.createDiv({ cls: 'kx-v4-card-title' });
    t1.createSpan({ cls: 'kx-v4-card-num', text: '01' });
    t1.createSpan({ text: '字体搭配、序号与字号' });
    h1.createSpan({ cls: 'kx-v4-card-sub', text: WECHAT_FONT_PAIRS[activeFontKey].label });

    const fontGrid = card1.createDiv({ cls: 'kx-v4-grid-3', attr: { role: 'radiogroup', 'aria-label': '常用字体搭配' } });
    for (const key of FEATURED_FONTS) {
      const spec = WECHAT_FONT_PAIRS[key];
      const tile = fontGrid.createEl('button', {
        cls: 'kx-v4-font-tile',
        attr: { type: 'button', role: 'radio', 'aria-checked': String(activeFontKey === key) },
      });
      const top = tile.createDiv({ cls: 'kx-v4-font-specimen' });
      const glyph = top.createSpan({ cls: 'kx-v4-font-glyph', text: spec.glyph });
      glyph.style.fontFamily = spec.heading;
      if (spec.mix) top.createSpan({ cls: 'kx-v4-mix-tag', text: '混排' });
      tile.createSpan({ cls: 'kx-v4-tile-name', text: spec.label });
      tile.createSpan({ cls: 'kx-v4-tile-desc', text: spec.desc });
      tile.onclick = () => {
        const patch: Partial<WechatFormat> = { fontPair: key };
        if ((key === 'booklet' || key === 'compact') && resolved.fontSize > 15) {
          patch.fontSize = 14;
          patch.smallSize = 11.5;
        }
        updateState(patch);
      };
    }

    const selectGroup = card1.createDiv({ cls: 'kx-v4-select-stack' });
    createSelectRow<WechatFontPair>(
      selectGroup,
      '全部字体搭配',
      (Object.entries(WECHAT_FONT_PAIRS) as [WechatFontPair, typeof WECHAT_FONT_PAIRS.sans][]).map(([k, v]) => ({
        value: k,
        label: `${v.label}（${v.desc}）`,
      })),
      activeFontKey,
      (val) => {
        if (!isWechatFontPair(val)) return;
        const patch: Partial<WechatFormat> = { fontPair: val };
        if ((val === 'booklet' || val === 'compact') && resolved.fontSize > 15) {
          patch.fontSize = 14;
          patch.smallSize = 11.5;
        }
        updateState(patch);
      },
    );

    createSelectRow<WechatNumberFont>(
      selectGroup,
      '序号字体',
      (Object.entries(WECHAT_NUMBER_FONTS) as [WechatNumberFont, typeof WECHAT_NUMBER_FONTS.auto][]).map(([k, v]) => ({
        value: k,
        label: v.label,
      })),
      resolved.numberFont,
      (val) => {
        if (isWechatNumberFont(val)) updateState({ numberFont: val });
      },
    );

    createSelectRow<WechatNumberStyle>(
      selectGroup,
      '序号样式',
      (Object.entries(WECHAT_NUMBER_STYLES) as [WechatNumberStyle, string][]).map(([k, label]) => ({
        value: k,
        label,
      })),
      resolved.numberStyle,
      (val) => {
        if (isWechatNumberStyle(val)) updateState({ numberStyle: val, numberedHeadings: true });
      },
    );

    // Custom font-family override (collapsible)
    const customFontBox = card1.createEl('details', { cls: 'kx-v4-custom-box' });
    if (resolved.customHeadingFont || resolved.customBodyFont) customFontBox.open = true;
    const cfSum = customFontBox.createEl('summary', { cls: 'kx-v4-custom-sum' });
    cfSum.createSpan({ text: '自定义字体名称（选填）' });
    if (resolved.customHeadingFont || resolved.customBodyFont) {
      cfSum.createSpan({ cls: 'kx-v4-mix-tag', text: '已启用' });
    }
    const cfBody = customFontBox.createDiv({ cls: 'kx-v4-custom-body' });
    const addFontInput = (lbl: string, placeholder: string, value: string | undefined, onCommit: (val: string) => void) => {
      const row = cfBody.createDiv({ cls: 'kx-v4-custom-field' });
      row.createSpan({ cls: 'kx-v4-sublabel', text: lbl });
      const inp = row.createEl('input', {
        cls: 'kx-v4-input',
        type: 'text',
        attr: { placeholder, maxlength: '100' },
      });
      inp.value = value ?? '';
      inp.onchange = () => onCommit(inp.value.trim());
    };
    addFontInput('自定义标题字体', '如：LXGW WenKai, Source Han Serif SC', resolved.customHeadingFont,
      (v) => updateState({ customHeadingFont: v || undefined }));
    addFontInput('自定义正文字体', '如：PingFang SC, HarmonyOS Sans SC', resolved.customBodyFont,
      (v) => updateState({ customBodyFont: v || undefined }));
    if (resolved.customHeadingFont || resolved.customBodyFont) {
      const clr = cfBody.createEl('button', { cls: 'kx-v4-op-btn', text: '清空自定义字体', attr: { type: 'button' } });
      clr.onclick = () => updateState({ customHeadingFont: undefined, customBodyFont: undefined });
    }

    createSliderBlock(card1, '正文字号', resolved.fontSize, 12, 20, 0.5, 'px', [13, 14, 15, 16, 17], 0,
      (v) => updateState({ fontSize: v }));
    createSliderBlock(card1, '辅助小字', resolved.smallSize, 11, 14, 0.5, 'px', [11.5, 12, 13, 14], 0,
      (v) => updateState({ smallSize: v }));

    // Card 02: 间距与留白节奏
    const card2 = drawerBody.createEl('section', { cls: 'kx-v4-card' });
    const h2 = card2.createDiv({ cls: 'kx-v4-card-head' });
    const t2 = h2.createDiv({ cls: 'kx-v4-card-title' });
    t2.createSpan({ cls: 'kx-v4-card-num', text: '02' });
    t2.createSpan({ text: '间距与留白节奏' });
    h2.createSpan({ cls: 'kx-v4-card-sub', text: `${resolved.lineHeight.toFixed(2)}倍 · 边距 ${resolved.pageMargin ?? 20}px` });

    createSliderBlock(card2, '行距', resolved.lineHeight, 1.55, 2.2, 0.05, '倍', [1.7, 1.8, 1.9, 2.05], 2,
      (v) => updateState({ lineHeight: v }));
    createSliderBlock(card2, '段落间距', resolved.paragraphGap, 6, 28, 1, 'px', [10, 14, 17, 22], 0,
      (v) => updateState({ paragraphGap: v }));

    const spGrid = card2.createDiv({ cls: 'kx-v4-grid-2' });
    const lsCol = spGrid.createDiv();
    lsCol.createDiv({ cls: 'kx-v4-sublabel', text: '字间距' });
    createSegGroup(lsCol, '字间距', [
      { value: 0, label: '标准' }, { value: 0.03, label: '舒适' }, { value: 0.06, label: '舒朗' },
    ], resolved.letterSpacing, (v) => updateState({ letterSpacing: v }));

    const mgCol = spGrid.createDiv();
    mgCol.createDiv({ cls: 'kx-v4-sublabel', text: '左右留白' });
    createSegGroup(mgCol, '左右留白', [
      { value: 14, label: '窄' }, { value: 20, label: '标准' }, { value: 26, label: '宽' },
    ], resolved.pageMargin ?? 20, (v) => updateState({ pageMargin: v }));

    createSwitchRow(card2, '正文首行缩进两字', resolved.firstIndent, (val) => updateState({ firstIndent: val }));

    // Card 03: 文章版式与配色
    const card3 = drawerBody.createEl('section', { cls: 'kx-v4-card' });
    const h3 = card3.createDiv({ cls: 'kx-v4-card-head' });
    const t3 = h3.createDiv({ cls: 'kx-v4-card-title' });
    t3.createSpan({ cls: 'kx-v4-card-num', text: '03' });
    t3.createSpan({ text: '文章版式与配色' });
    h3.createSpan({ cls: 'kx-v4-card-sub', text: palette.label });

    const presetGrid = card3.createDiv({ cls: 'kx-v4-grid-2', attr: { role: 'radiogroup', 'aria-label': '文章版式' } });
    for (const [id, preset] of Object.entries(WECHAT_PRESETS)) {
      const tile = presetGrid.createEl('button', {
        cls: 'kx-v4-tile',
        attr: { type: 'button', role: 'radio', 'aria-checked': String(format.preset === id), title: preset.hint },
      });
      tile.createSpan({ cls: 'kx-v4-tile-name', text: preset.label });
      tile.createSpan({ cls: 'kx-v4-tile-desc', text: preset.hint.split('。')[0] });
      tile.onclick = () => {
        if (!isWechatPreset(id)) return;
        format = normalizeWechatFormat({ preset: id });
        emitChange();
        renderAll();
      };
    }

    const palGrid = card3.createDiv({ cls: 'kx-v4-pal-grid is-cols-4', attr: { role: 'radiogroup', 'aria-label': '配色方案' } });
    for (const [id, pal] of Object.entries(WECHAT_THEMES)) {
      const btn = palGrid.createEl('button', {
        cls: 'kx-v4-pal-btn',
        attr: { type: 'button', role: 'radio', 'aria-checked': String(theme === id && !resolved.customAccent), title: pal.label },
      });
      const chip = btn.createSpan({ cls: 'kx-v4-pal-chip', text: '文' });
      chip.style.backgroundColor = pal.tint;
      chip.style.color = pal.accent;
      chip.style.borderColor = pal.border;
      btn.createSpan({ text: pal.label });
      btn.onclick = () => {
        if (isWechatTheme(id)) updateState({ customAccent: undefined }, id);
      };
    }

    // Custom Brand Accent Color Picker
    const accentRow = card3.createDiv({ cls: 'kx-v4-custom-color-row' });
    accentRow.createSpan({ cls: 'kx-v4-select-label', text: '自定义品牌色' });
    const colorControls = accentRow.createDiv({ cls: 'kx-v4-color-controls' });
    const picker = colorControls.createEl('input', {
      cls: 'kx-v4-color-picker',
      type: 'color',
      attr: { 'aria-label': '选择自定义品牌色' },
    });
    picker.value = resolved.customAccent ?? palette.accent;
    const hexInput = colorControls.createEl('input', {
      cls: 'kx-v4-hex-input',
      type: 'text',
      attr: { placeholder: '#176743', maxlength: '7', 'aria-label': '自定义颜色色值' },
    });
    hexInput.value = resolved.customAccent ?? '';
    picker.onchange = () => {
      const hex = sanitizeHexColor(picker.value);
      if (hex) updateState({ customAccent: hex });
    };
    hexInput.onchange = () => {
      const val = hexInput.value.trim();
      if (!val) {
        updateState({ customAccent: undefined });
        return;
      }
      const hex = sanitizeHexColor(val.startsWith('#') ? val : `#${val}`);
      if (hex) updateState({ customAccent: hex });
      else new Notice('请输入 6 位十六进制色值，例如 #1d4ed8');
    };
    if (resolved.customAccent) {
      const resetColor = colorControls.createEl('button', {
        cls: 'kx-v4-op-btn',
        text: '还原',
        attr: { type: 'button' },
      });
      resetColor.onclick = () => updateState({ customAccent: undefined });
    }

    const surfBox = card3.createDiv();
    surfBox.createDiv({ cls: 'kx-v4-sublabel', text: '纸面底色' });
    createSegGroup<WechatSurface>(surfBox, '纸面底色', (Object.entries(WECHAT_SURFACES) as [WechatSurface, typeof WECHAT_SURFACES.auto][]).map(([k, v]) => ({
      value: k, label: v.label,
    })), resolved.surface, (v) => updateState({ surface: v }));

    // Card 04: 章节、视觉组件、图注与表格
    const card4 = drawerBody.createEl('section', { cls: 'kx-v4-card' });
    const h4 = card4.createDiv({ cls: 'kx-v4-card-head' });
    const t4 = h4.createDiv({ cls: 'kx-v4-card-title' });
    t4.createSpan({ cls: 'kx-v4-card-num', text: '04' });
    t4.createSpan({ text: '章节、组件与图表' });
    h4.createSpan({
      cls: 'kx-v4-card-sub',
      text: `${WECHAT_HEADING_STYLES[resolved.headings]}${sections.length ? ` · ${sections.length}节` : ''}`,
    });

    const styleSelects = card4.createDiv({ cls: 'kx-v4-select-stack' });
    createSelectRow<WechatHeadingStyle>(
      styleSelects,
      '二级标题（H2）',
      (Object.entries(WECHAT_HEADING_STYLES) as [WechatHeadingStyle, string][]).map(([k, label]) => ({ value: k, label })),
      resolved.headings,
      (v) => { if (isWechatHeadingStyle(v)) updateState({ headings: v }); },
    );
    createSelectRow<WechatH3Style>(
      styleSelects,
      '三级标题（H3）',
      (Object.entries(WECHAT_H3_STYLES) as [WechatH3Style, string][]).map(([k, label]) => ({ value: k, label })),
      resolved.h3Style,
      (v) => { if (isWechatH3Style(v)) updateState({ h3Style: v }); },
    );
    createSelectRow<WechatHighlightStyle>(
      styleSelects,
      '重点 / 金句卡片',
      (Object.entries(WECHAT_HIGHLIGHT_STYLES) as [WechatHighlightStyle, string][]).map(([k, label]) => ({ value: k, label })),
      resolved.highlightStyle,
      (v) => { if (isWechatHighlightStyle(v)) updateState({ highlightStyle: v }); },
    );
    createSelectRow<WechatDividerStyle>(
      styleSelects,
      '分割线样式',
      (Object.entries(WECHAT_DIVIDER_STYLES) as [WechatDividerStyle, string][]).map(([k, label]) => ({ value: k, label })),
      resolved.dividerStyle,
      (v) => { if (isWechatDividerStyle(v)) updateState({ dividerStyle: v }); },
    );

    createSwitchRow(card4, '二级标题自动编号（01 / 02）', resolved.numberedHeadings,
      (v) => updateState({ numberedHeadings: v }));

    createSegGroup<WechatQuoteStyle>(card4, '引用块样式', [
      { value: 'open', label: '引用：通透竖线' },
      { value: 'box', label: '引用：底色卡片' },
    ], resolved.quote, (v) => updateState({ quote: v }));

    const mediaDiv = card4.createDiv({ cls: 'kx-v4-divider-top' });
    createSwitchRow(mediaDiv, '显示图片说明（图注）', resolved.captions,
      (v) => updateState({ captions: v }));

    if (resolved.captions) {
      createSegGroup<WechatCaptionStyle>(card4, '图注样式', [
        { value: 'center', label: '居中灰字' },
        { value: 'left-tag', label: '左带前缀' },
        { value: 'italic', label: '书刊斜体' },
      ], resolved.captionStyle, (v) => updateState({ captionStyle: v }));
    }

    createSegGroup<number>(card4, '图片圆角', [
      { value: 0, label: '直角图' },
      { value: 8, label: '圆角 8px' },
      { value: 14, label: '卡片 14px' },
    ], resolved.imageRadius, (v) => updateState({ imageRadius: v }));

    const tblDiv = card4.createDiv({ cls: 'kx-v4-divider-top' });
    tblDiv.createDiv({ cls: 'kx-v4-sublabel', text: '宽表格与代码块' });
    createSegGroup<WechatTableMode>(card4, '表格适配模式', [
      { value: 'auto', label: '宽表转卡片' },
      { value: 'table', label: '保留表格' },
      { value: 'cards', label: '全部转卡片' },
    ], resolved.tableMode, (v) => updateState({ tableMode: v }));

    if (resolved.tableMode === 'table') {
      createSegGroup<WechatTableStyle>(card4, '表格外观', [
        { value: 'zebra', label: '斑马纹' },
        { value: 'grid', label: '全线框' },
        { value: 'minimal', label: '三线极简' },
      ], resolved.tableStyle, (v) => updateState({ tableStyle: v }));
    }

    createSwitchRow(card4, '代码块显示语言标头', resolved.codeLabel,
      (v) => updateState({ codeLabel: v }));

    // Per-chapter arrangement
    if (chapters.length) {
      const chBox = card4.createDiv({ cls: 'kx-v4-chapters-box' });
      const chHead = chBox.createDiv({ cls: 'kx-v4-card-head' });
      chHead.createSpan({ cls: 'kx-v4-ch-heading', text: '本篇逐章编排' });
      const chOps = chHead.createDiv({ cls: 'kx-v4-ch-ops' });
      const suggested = suggestWechatSectionStyles(chapters);
      const autoBtn = chOps.createEl('button', { cls: 'kx-v4-op-btn', text: '按内容编排', attr: { type: 'button' } });
      autoBtn.disabled = suggested.length === 0;
      autoBtn.onclick = () => {
        sections = suggested.slice();
        emitChange();
        renderAll();
        new Notice(`已按内容编排 ${sections.length} 个章节`);
      };
      const clrBtn = chOps.createEl('button', { cls: 'kx-v4-op-btn', text: '还原', attr: { type: 'button' } });
      clrBtn.disabled = sections.length === 0;
      clrBtn.onclick = () => {
        sections = [];
        emitChange();
        renderAll();
      };
      for (const ch of chapters) {
        const row = chBox.createDiv({ cls: 'kx-v4-ch-row' });
        row.createDiv({ cls: 'kx-v4-ch-title', text: `${ch.id}. ${ch.heading.text}`, attr: { title: ch.heading.text } });
        const cur = sections.find((s) => s.id === ch.id)?.style ?? '';
        createSegGroup(row, `章节样式 · ${ch.heading.text}`,
          CHAPTER_PILLS.map((p) => ({ value: p.key, label: p.label })),
          cur,
          (val) => {
            sections = sections.filter((s) => s.id !== ch.id);
            if (isWechatSectionStyle(val)) sections.push({ id: ch.id, style: val });
            emitChange();
            renderAll();
          },
          true,
        );
      }
    }
  }

  function renderFormatsTab(): void {
    drawerBody.empty();
    const saved = actions.savedLayouts();
    const q = searchQuery.trim().toLowerCase();
    const filteredCustom = saved.filter((entry) => !q || entry.name.toLowerCase().includes(q));
    const filteredBuiltin = BUILTIN_ENTRIES.filter((entry) => !q || entry.name.toLowerCase().includes(q));

    const search = drawerBody.createEl('input', {
      cls: 'kx-v4-search',
      type: 'search',
      attr: { placeholder: '搜索格式名称…', 'aria-label': '搜索格式名称' },
    });
    search.value = searchQuery;
    search.oninput = () => {
      searchQuery = search.value;
      renderFormatsTab();
      const nextInput = drawerBody.querySelector<HTMLInputElement>('.kx-v4-search');
      if (nextInput) {
        nextInput.focus();
        nextInput.setSelectionRange(searchQuery.length, searchQuery.length);
      }
    };

    const filterRow = drawerBody.createDiv({ cls: 'kx-v4-filter-row' });
    const filters: { key: 'all' | 'custom' | 'builtin'; label: string }[] = [
      { key: 'all', label: `全部 (${saved.length + BUILTIN_ENTRIES.length})` },
      { key: 'custom', label: `自定义 (${saved.length})` },
      { key: 'builtin', label: `内置 (${BUILTIN_ENTRIES.length})` },
    ];
    for (const f of filters) {
      const pill = filterRow.createEl('button', {
        cls: `kx-v4-filter-pill${formatFilter === f.key ? ' is-on' : ''}`,
        text: f.label,
        attr: { type: 'button' },
      });
      pill.onclick = () => {
        formatFilter = f.key;
        renderFormatsTab();
      };
    }

    const showCustom = formatFilter === 'all' || formatFilter === 'custom';
    const showBuiltin = formatFilter === 'all' || formatFilter === 'builtin';

    if (showCustom) {
      if (saved.length === 0) {
        const empty = drawerBody.createDiv({ cls: 'kx-v4-empty-card' });
        empty.createDiv({ cls: 'kx-v4-empty-title', text: '还没有保存自定义格式' });
        empty.createEl('p', {
          cls: 'kx-v4-empty-desc',
          text: '先在「格式详情」里调好字体混排与字号，再在下方起名保存你的第一份常用格式。',
        });
      } else {
        const head = drawerBody.createDiv({ cls: 'kx-v4-card-head' });
        head.createSpan({ cls: 'kx-v4-list-heading', text: '我的自定义格式' });
        head.createSpan({ cls: 'kx-v4-card-sub', text: '点击卡片即套用' });
        if (!filteredCustom.length) {
          drawerBody.createDiv({ cls: 'kx-v4-card-sub', text: '未找到匹配的自定义格式' });
        }
        for (const entry of filteredCustom) {
          renderCustomFormatCard(entry);
        }
      }
    }

    if (showBuiltin && filteredBuiltin.length) {
      const head = drawerBody.createDiv({ cls: 'kx-v4-card-head kx-v4-list-gap' });
      head.createSpan({ cls: 'kx-v4-list-heading', text: '内置基础模板' });
      head.createSpan({ cls: 'kx-v4-card-sub', text: '只读基线，可复制后自改' });
      for (const entry of filteredBuiltin) {
        renderBuiltinFormatCard(entry);
      }
    }
  }

  function renderCustomFormatCard(entry: SavedWechatLayout): void {
    const pal = resolveWechatPalette(entry.theme, entry.format.customAccent);
    const resolved = resolveWechatFormat(entry.format);
    const fontSpec = WECHAT_FONT_PAIRS[defaultFontPairFor(entry.theme, entry.format)];
    const isActive = activeCustomName === entry.name;
    const isDef = actions.defaultLayoutName() === entry.name;
    const isRenaming = renamingName === entry.name;

    const card = drawerBody.createDiv({ cls: `kx-v4-tpl-card${isActive ? ' is-active' : ''}` });
    const top = card.createDiv({ cls: 'kx-v4-tpl-top' });
    const mini = top.createDiv({ cls: 'kx-v4-tpl-mini' });
    mini.style.backgroundColor = pal.background ?? '#ffffff';
    mini.style.borderColor = pal.border;
    const glyph = mini.createSpan({ cls: 'kx-v4-tpl-mini-glyph', text: '永' });
    glyph.style.color = pal.accent;
    glyph.style.fontFamily = fontSpec.heading;
    mini.createSpan({ cls: 'kx-v4-tpl-mini-bar' }).style.backgroundColor = pal.line;
    const bar2 = mini.createSpan({ cls: 'kx-v4-tpl-mini-bar is-short' });
    bar2.style.backgroundColor = pal.border;

    const info = top.createDiv({ cls: 'kx-v4-tpl-info' });
    const titleRow = info.createDiv({ cls: 'kx-v4-tpl-title-row' });
    titleRow.createSpan({ cls: 'kx-v4-tpl-name', text: entry.name });
    if (isDef) titleRow.createSpan({ cls: 'kx-v4-pill-gold', text: '★ 默认' });
    if (isActive) titleRow.createSpan({ cls: 'kx-v4-pill-live', text: '使用中' });
    info.createDiv({
      cls: 'kx-v4-tpl-specs',
      text: `${fontSpec.label} · ${pal.label} · 正文 ${resolved.fontSize}px / 小字 ${resolved.smallSize}px`,
    });

    top.onclick = () => applyCustomLayout(entry);

    if (isRenaming) {
      const rForm = card.createEl('form', { cls: 'kx-v4-rename-form' });
      const rInput = rForm.createEl('input', {
        cls: 'kx-v4-input',
        type: 'text',
        attr: { maxlength: '32', required: 'true', 'aria-label': '重命名格式' },
      });
      rInput.value = entry.name;
      rForm.createEl('button', { cls: 'kx-v4-btn is-primary', text: '确定', attr: { type: 'submit' } });
      const cancel = rForm.createEl('button', { cls: 'kx-v4-btn is-ghost', text: '取消', attr: { type: 'button' } });
      cancel.onclick = () => {
        renamingName = null;
        renderFormatsTab();
      };
      rForm.onsubmit = async (event) => {
        event.preventDefault();
        try {
          const nextName = rInput.value.trim();
          await actions.renameSavedLayout(entry.name, nextName);
          if (activeCustomName === entry.name) activeCustomName = nextName;
          renamingName = null;
          renderAll();
          new Notice(`已重命名为「${nextName}」`);
        } catch (error) {
          new Notice(error instanceof Error ? error.message : '重命名失败。');
        }
      };
      window.setTimeout(() => rInput.focus(), 0);
      return;
    }

    const ops = card.createDiv({ cls: 'kx-v4-tpl-ops' });
    const defBtn = ops.createEl('button', {
      cls: `kx-v4-op-btn${isDef ? ' is-gold' : ''}`,
      text: isDef ? '★ 已为默认' : '设为默认',
      attr: { type: 'button' },
    });
    defBtn.onclick = async () => {
      await actions.setDefault({ theme: entry.theme, format: normalizeWechatFormat(entry.format) }, entry.name);
      renderAll();
    };
    const dupBtn = ops.createEl('button', { cls: 'kx-v4-op-btn', text: '复制一份', attr: { type: 'button' } });
    dupBtn.onclick = async () => {
      let candidate = `${entry.name} 副本`;
      let n = 2;
      const existing = new Set(actions.savedLayouts().map((x) => x.name));
      while (existing.has(candidate)) candidate = `${entry.name} 副本${n++}`;
      try {
        await actions.saveSavedLayout(candidate, { theme: entry.theme, format: normalizeWechatFormat(entry.format) });
        applyCustomLayout({ name: candidate, theme: entry.theme, format: normalizeWechatFormat(entry.format) });
      } catch (error) {
        new Notice(error instanceof Error ? error.message : '复制失败。');
      }
    };
    const renBtn = ops.createEl('button', { cls: 'kx-v4-op-btn', text: '重命名', attr: { type: 'button' } });
    renBtn.onclick = () => {
      renamingName = entry.name;
      renderFormatsTab();
    };
    const delBtn = ops.createEl('button', { cls: 'kx-v4-op-btn is-danger', text: '删除', attr: { type: 'button' } });
    delBtn.onclick = async () => {
      try {
        await actions.deleteSavedLayout(entry.name);
        if (activeCustomName === entry.name) activeCustomName = null;
        renderAll();
        new Notice(`已删除「${entry.name}」`);
      } catch (error) {
        new Notice(error instanceof Error ? error.message : '删除失败。');
      }
    };
  }

  function renderBuiltinFormatCard(entry: BuiltinEntry): void {
    const pal = WECHAT_THEMES[entry.theme];
    const fmt = normalizeWechatFormat({ preset: entry.preset });
    const resolved = resolveWechatFormat(fmt);
    const fontSpec = WECHAT_FONT_PAIRS[defaultFontPairFor(entry.theme, fmt)];
    const isActive = !activeCustomName && format.preset === entry.preset && theme === entry.theme;
    const isDef = !actions.defaultLayoutName() &&
      actions.defaultTheme() === entry.theme &&
      actions.defaultFormat().preset === entry.preset;

    const card = drawerBody.createDiv({ cls: `kx-v4-tpl-card is-builtin${isActive ? ' is-active' : ''}` });
    const top = card.createDiv({ cls: 'kx-v4-tpl-top' });
    const mini = top.createDiv({ cls: 'kx-v4-tpl-mini' });
    const miniBg = 'background' in pal && pal.background ? pal.background : '';
    if (miniBg) mini.setCssProps({ backgroundColor: miniBg });
    mini.setCssProps({ borderColor: pal.border });
    const glyph = mini.createSpan({ cls: 'kx-v4-tpl-mini-glyph', text: '永' });
    glyph.setCssProps({ color: pal.accent, fontFamily: fontSpec.heading });
    mini.createSpan({ cls: 'kx-v4-tpl-mini-bar' }).setCssProps({ backgroundColor: pal.line });
    const bar2 = mini.createSpan({ cls: 'kx-v4-tpl-mini-bar is-short' });
    bar2.setCssProps({ backgroundColor: pal.border });

    const info = top.createDiv({ cls: 'kx-v4-tpl-info' });
    const titleRow = info.createDiv({ cls: 'kx-v4-tpl-title-row' });
    titleRow.createSpan({ cls: 'kx-v4-tpl-name', text: entry.name });
    titleRow.createSpan({ cls: 'kx-v4-builtin-tag', text: '内置基线' });
    if (isDef) titleRow.createSpan({ cls: 'kx-v4-pill-gold', text: '★ 默认' });
    if (isActive) titleRow.createSpan({ cls: 'kx-v4-pill-live', text: '使用中' });
    info.createDiv({
      cls: 'kx-v4-tpl-specs',
      text: `${fontSpec.label} · ${pal.label} · 正文 ${resolved.fontSize}px / 行距 ${resolved.lineHeight}倍`,
    });

    top.onclick = () => applyBuiltinLayout(entry);

    const ops = card.createDiv({ cls: 'kx-v4-tpl-ops' });
    const defBtn = ops.createEl('button', {
      cls: `kx-v4-op-btn${isDef ? ' is-gold' : ''}`,
      text: isDef ? '★ 已为默认' : '设为默认',
      attr: { type: 'button' },
    });
    defBtn.onclick = async () => {
      await actions.setDefault({ theme: entry.theme, format: fmt }, '');
      renderAll();
    };
    const dupBtn = ops.createEl('button', { cls: 'kx-v4-op-btn', text: '复制为自定义', attr: { type: 'button' } });
    dupBtn.onclick = async () => {
      let candidate = `我的${entry.name}`;
      let n = 2;
      const existing = new Set(actions.savedLayouts().map((x) => x.name));
      while (existing.has(candidate)) candidate = `我的${entry.name}${n++}`;
      try {
        await actions.saveSavedLayout(candidate, { theme: entry.theme, format: fmt });
        applyCustomLayout({ name: candidate, theme: entry.theme, format: fmt });
      } catch (error) {
        new Notice(error instanceof Error ? error.message : '复制失败。');
      }
    };
  }

  function renderDrawerFoot(): void {
    drawerFoot.empty();
    const meta = activeMeta();
    const mod = isModified();
    if (drawerTab === 'formats') {
      const form = drawerFoot.createEl('form', { cls: 'kx-v4-dock-form' });
      const row = form.createDiv({ cls: 'kx-v4-dock-row' });
      const input = row.createEl('input', {
        cls: 'kx-v4-input',
        type: 'text',
        attr: { maxlength: '32', placeholder: '给当前排版起名（如：周刊深读）', required: 'true', 'aria-label': '保存格式名称' },
      });
      row.createEl('button', { cls: 'kx-v4-btn is-primary', text: '保存格式', attr: { type: 'submit' } });
      const defLabel = form.createEl('label', { cls: 'kx-v4-dock-check' });
      const defCb = defLabel.createEl('input', { type: 'checkbox' });
      defLabel.createSpan({ text: '保存后同时设为新笔记默认格式' });
      form.onsubmit = async (event) => {
        event.preventDefault();
        const saved = await runSave(input.value, { overwrite: false, setDefault: defCb.checked });
        if (saved) {
          input.value = '';
          defCb.checked = false;
        }
      };
      return;
    }

    const row = drawerFoot.createDiv({ cls: 'kx-v4-foot-row' });
    const resetBtn = row.createEl('button', {
      cls: 'kx-v4-btn is-ghost',
      text: '撤销微调',
      attr: { type: 'button' },
    });
    resetBtn.disabled = !mod;
    resetBtn.onclick = () => {
      theme = baselineState.theme;
      format = normalizeWechatFormat(baselineState.format);
      emitChange();
      renderAll();
      new Notice('已撤销未保存微调');
    };
    const rightGroup = row.createDiv({ cls: 'kx-v4-foot-right' });
    if (mod && meta.isCustom) {
      const updateBtn = rightGroup.createEl('button', {
        cls: 'kx-v4-btn is-primary',
        text: `覆盖更新「${meta.name}」`,
        attr: { type: 'button' },
      });
      updateBtn.onclick = () => void runSave(meta.name, { overwrite: true });
    } else {
      const saveBtn = rightGroup.createEl('button', {
        cls: 'kx-v4-btn is-primary',
        text: '存为新格式…',
        attr: { type: 'button' },
      });
      saveBtn.onclick = () => {
        setDrawerOpen(true, 'formats');
        window.setTimeout(() => drawerFoot.querySelector<HTMLInputElement>('input[type="text"]')?.focus(), 0);
      };
    }
  }

  function renderAll(): void {
    const prevScroll = drawerBody.scrollTop;
    fmtBadge.setText(String(actions.savedLayouts().length));
    detailsTabBtn.setAttr('aria-selected', String(drawerTab === 'details'));
    formatsTabBtn.setAttr('aria-selected', String(drawerTab === 'formats'));
    drawerEl.hidden = !drawerOpen;
    scrimEl.toggleClass('is-open', drawerOpen);
    renderQuickbar();
    if (drawerOpen) {
      if (drawerTab === 'details') renderDetailsTab();
      else renderFormatsTab();
      renderDrawerFoot();
      drawerBody.scrollTop = prevScroll;
    }
  }

  renderAll();

  return {
    setOpen(open: boolean) {
      setDrawerOpen(open);
    },
    isOpen() {
      return drawerOpen;
    },
    dispose() {
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('keydown', onDocKeydown);
    },
  };
}
