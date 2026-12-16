import type { WechatSectionLayout } from './wechat-sections.js';

export const WECHAT_THEMES = {
  classic: { label: '经典绿', ink: '#17271f', accent: '#176743', border: '#dce9e0', tint: '#f0f8f3', line: '#28a36a' },
  journal: { label: '暖调杂志', ink: '#33231a', accent: '#884b28', border: '#eddccb', tint: '#fcf3e9', line: '#b9703c' },
  slate: { label: '技术蓝', ink: '#18283f', accent: '#294d88', border: '#dbe6f7', tint: '#f0f5fc', line: '#477bc1' },
  mono: { label: '黑白简报', ink: '#202020', accent: '#333333', border: '#dfdfdf', tint: '#f5f5f5', line: '#555555' },
  paper: { label: '纸感蓝', ink: '#382f25', accent: '#0754c9', border: '#dce3ed', tint: '#edf3ff', line: '#2070df', background: '#fdfaf5' },
  sspai: { label: '少数派红', ink: '#262626', accent: '#c92a2a', border: '#f1d4d4', tint: '#fdf4f4', line: '#e03131' },
  indigo: { label: '墨蓝刊物', ink: '#1e2433', accent: '#1d4ed8', border: '#d6e1fb', tint: '#f2f6ff', line: '#3b82f6', background: '#fafcff' },
  ochre: { label: '复古焦糖', ink: '#32261c', accent: '#9a5b13', border: '#ebdecb', tint: '#fcf6ec', line: '#c27824', background: '#fdfaf4' },
} as const;

export type WechatTheme = keyof typeof WECHAT_THEMES;
export type ParagraphEmphasis = 'lead' | 'highlight';

export interface ResolvedWechatPalette {
  label: string;
  ink: string;
  accent: string;
  border: string;
  tint: string;
  line: string;
  background?: string;
}

export function sanitizeHexColor(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(trimmed) ? trimmed : undefined;
}

function mixHexWithWhite(hex: string, whiteRatio: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const mix = (c: number) => Math.round(c * (1 - whiteRatio) + 255 * whiteRatio).toString(16).padStart(2, '0');
  return `#${mix(r)}${mix(g)}${mix(b)}`;
}

export function resolveWechatPalette(theme: WechatTheme, customAccent?: string): ResolvedWechatPalette {
  const base = WECHAT_THEMES[theme];
  const hex = sanitizeHexColor(customAccent);
  const bg = 'background' in base ? base.background : undefined;
  if (!hex) return { ...base, background: bg };
  return {
    label: `${base.label}·自定义`,
    ink: base.ink,
    accent: hex,
    line: mixHexWithWhite(hex, 0.16),
    border: mixHexWithWhite(hex, 0.78),
    tint: mixHexWithWhite(hex, 0.93),
    background: bg,
  };
}

export const WECHAT_FONT_PAIRS = {
  sans: {
    label: '现代黑体', glyph: '永 Aa', desc: '清爽利落', mix: false,
    heading: "-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif",
    body: "-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif",
    caption: "-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif",
    numFont: "-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif",
  },
  serif: {
    label: '纸感宋体', glyph: '书 韵', desc: '经典书刊', mix: false,
    heading: "Georgia,'Songti SC','Noto Serif CJK SC',SimSun,serif",
    body: "Georgia,'Songti SC','Noto Serif CJK SC',SimSun,serif",
    caption: "Georgia,'Songti SC','Noto Serif CJK SC',SimSun,serif",
    numFont: "Georgia,'Songti SC',serif",
  },
  editorial: {
    label: '杂志混排', glyph: '刊 Aa', desc: '衬线题·黑体文', mix: true,
    heading: "Georgia,'Songti SC','Noto Serif CJK SC',SimSun,serif",
    body: "-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif",
    caption: "Georgia,'Songti SC','Noto Serif CJK SC',serif",
    numFont: "Georgia,serif",
  },
  booklet: {
    label: '书刊小字', glyph: '清 细', desc: '黑体题·仿宋细文', mix: true,
    heading: "-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif",
    body: "'STFangsong','FangSong','Songti SC','Noto Serif CJK SC',Georgia,serif",
    caption: "-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif",
    numFont: "Georgia,serif",
  },
  geek: {
    label: '极客周刊', glyph: '01 码', desc: '黑体·等宽数字注', mix: true,
    heading: "-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif",
    body: "-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif",
    caption: "Menlo,Consolas,'PingFang SC',monospace",
    numFont: 'Menlo,Consolas,monospace',
  },
  compact: {
    label: '精排研报', glyph: '报 14', desc: '粗衬线·精致小字', mix: true,
    heading: "Georgia,'Songti SC','Noto Serif CJK SC',SimSun,serif",
    body: "-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif",
    caption: "Menlo,Consolas,'PingFang SC',sans-serif",
    numFont: 'Menlo,Consolas,monospace',
  },
  kaiti: {
    label: '文人楷韵', glyph: '楷 笺', desc: '楷体题·黑体文', mix: true,
    heading: "'Kaiti SC','STKaiti','KaiTi','LXGW WenKai','Songti SC',serif",
    body: "-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif",
    caption: "'Kaiti SC','STKaiti','KaiTi',serif",
    numFont: "Georgia,'Kaiti SC',serif",
  },
  humanist: {
    label: '少数派风', glyph: '派 01', desc: '极简黑·紧凑刊号', mix: true,
    heading: "-apple-system,BlinkMacSystemFont,'PingFang SC','Helvetica Neue',sans-serif",
    body: "-apple-system,BlinkMacSystemFont,'PingFang SC','Helvetica Neue',sans-serif",
    caption: "'SFMono-Regular',Menlo,Consolas,'PingFang SC',monospace",
    numFont: "'Avenir Next Condensed','DIN Alternate','Helvetica Neue',sans-serif",
  },
  songkai: {
    label: '书卷宋楷', glyph: '卷 韵', desc: '宋体文·楷体图注', mix: true,
    heading: "'Songti SC','Noto Serif CJK SC',Georgia,serif",
    body: "Georgia,'Songti SC','Noto Serif CJK SC',SimSun,serif",
    caption: "'Kaiti SC','STKaiti','KaiTi',serif",
    numFont: "Didot,Georgia,'Times New Roman',serif",
  },
  mono_mix: {
    label: '终端手记', glyph: '>_ 01', desc: '黑体文·等宽题号', mix: true,
    heading: "'SFMono-Regular',Menlo,Consolas,'PingFang SC',monospace",
    body: "-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif",
    caption: "'SFMono-Regular',Menlo,Consolas,monospace",
    numFont: "'SFMono-Regular',Menlo,Consolas,monospace",
  },
} as const;

export type WechatFontPair = keyof typeof WECHAT_FONT_PAIRS;

export const WECHAT_NUMBER_FONTS = {
  auto: { label: '跟随字体搭配', family: undefined, italic: false },
  sans: { label: '现代无衬线（SF / 苹方）', family: "-apple-system,BlinkMacSystemFont,'Helvetica Neue','PingFang SC',sans-serif", italic: false },
  serif: { label: '杂志衬线（Georgia / Didot）', family: "Didot,Georgia,'Times New Roman',serif", italic: false },
  italic_serif: { label: '斜体期刊号（Georgia Italic）', family: "Georgia,'Times New Roman',serif", italic: true },
  mono: { label: '等宽代码号（Menlo / Consolas）', family: "'SFMono-Regular',Menlo,Consolas,monospace", italic: false },
  condensed: { label: '高瘦刊号（DIN / Condensed）', family: "'DIN Alternate','Avenir Next Condensed','Arial Narrow',sans-serif", italic: false },
} as const;

export type WechatNumberFont = keyof typeof WECHAT_NUMBER_FONTS;

export const WECHAT_NUMBER_STYLES = {
  plain: '01 简洁数字',
  slash: '01 / 杂志斜杠',
  pill: '[01] 胶囊徽章',
  badge: '01 实心色块',
  cn: '一、中文序号',
  watermark: '01 大号水印叠印',
} as const;

export type WechatNumberStyle = keyof typeof WECHAT_NUMBER_STYLES;

export const WECHAT_SURFACES = {
  auto: { label: '随配色', color: undefined },
  white: { label: '纯白', color: '#ffffff' },
  warm: { label: '暖纸', color: '#fdfaf5' },
  mist: { label: '浅雾', color: '#f7f9fb' },
} as const;

export type WechatSurface = keyof typeof WECHAT_SURFACES;
export type WechatHeadingStyle = 'rule' | 'bar' | 'band' | 'quiet' | 'magazine' | 'pill' | 'underline_accent';
export type WechatH3Style = 'plain' | 'dot' | 'bar' | 'tag';
export type WechatDividerStyle = 'line' | 'dots' | 'stars' | 'gradient';
export type WechatHighlightStyle = 'card' | 'quote' | 'note' | 'soft';
export type WechatQuoteStyle = 'open' | 'box';
export type WechatCaptionStyle = 'center' | 'left-tag' | 'italic';
export type WechatTableMode = 'auto' | 'table' | 'cards';
export type WechatTableStyle = 'zebra' | 'grid' | 'minimal';

export const WECHAT_HEADING_STYLES: Record<WechatHeadingStyle, string> = {
  rule: '底线',
  bar: '左竖条',
  band: '色块带',
  quiet: '极简',
  magazine: '杂志双线',
  pill: '胶囊徽章',
  underline_accent: '强调短线',
};

export const WECHAT_H3_STYLES: Record<WechatH3Style, string> = {
  plain: '纯色加粗（默认）',
  dot: '圆点引导（● 标题）',
  bar: '轻左短竖条',
  tag: '浅底胶囊条',
};

export const WECHAT_DIVIDER_STYLES: Record<WechatDividerStyle, string> = {
  line: '极简细线',
  dots: '杂志三点（· · ·）',
  stars: '书刊星标（✦ ✦ ✦）',
  gradient: '渐隐细线',
};

export const WECHAT_HIGHLIGHT_STYLES: Record<WechatHighlightStyle, string> = {
  card: '左粗条浅底卡',
  quote: '大引号金句卡',
  note: '顶部微标要点卡',
  soft: '虚线柔和提示框',
};

export const WECHAT_PRESETS = {
  longform: {
    label: '深度长文', hint: '观点、复盘、调查。大字号和留白，弱化装饰。',
    fontSize: 17, lineHeight: 1.9, paragraphGap: 17, numberedHeadings: false,
    headings: 'rule' as WechatHeadingStyle, quote: 'open' as WechatQuoteStyle, codeLabel: false,
  },
  tutorial: {
    label: '技术教程', hint: '安装、配置、代码教程。章节编号、提示框和语言标注。',
    fontSize: 16, lineHeight: 1.8, paragraphGap: 14, numberedHeadings: true,
    headings: 'bar' as WechatHeadingStyle, quote: 'box' as WechatQuoteStyle, codeLabel: true,
  },
  review: {
    label: '产品评测', hint: '实测和选型。色块标题、强调结论，宽对比表改为卡片。',
    fontSize: 16, lineHeight: 1.82, paragraphGap: 16, numberedHeadings: false,
    headings: 'band' as WechatHeadingStyle, quote: 'box' as WechatQuoteStyle, codeLabel: true,
  },
  brief: {
    label: '快讯简报', hint: '新闻、清单、更新日志。小标题轻量，段落更紧凑。',
    fontSize: 16, lineHeight: 1.7, paragraphGap: 10, numberedHeadings: false,
    headings: 'quiet' as WechatHeadingStyle, quote: 'open' as WechatQuoteStyle, codeLabel: false,
  },
} as const;

export type WechatPreset = keyof typeof WECHAT_PRESETS;

export interface WechatFormat {
  preset: WechatPreset;
  fontSize?: number;
  smallSize?: number;
  lineHeight?: number;
  paragraphGap?: number;
  letterSpacing?: number;
  pageMargin?: number;
  firstIndent?: boolean;
  fontPair?: WechatFontPair;
  numberFont?: WechatNumberFont;
  numberStyle?: WechatNumberStyle;
  surface?: WechatSurface;
  headings?: WechatHeadingStyle;
  h3Style?: WechatH3Style;
  dividerStyle?: WechatDividerStyle;
  highlightStyle?: WechatHighlightStyle;
  quote?: WechatQuoteStyle;
  codeLabel?: boolean;
  numberedHeadings?: boolean;
  captions?: boolean;
  captionStyle?: WechatCaptionStyle;
  imageRadius?: number;
  tableMode?: WechatTableMode;
  tableStyle?: WechatTableStyle;
  customAccent?: string;
  customHeadingFont?: string;
  customBodyFont?: string;
}

export const DEFAULT_WECHAT_FORMAT: WechatFormat = { preset: 'longform' };

function hasKey(value: unknown, options: object): boolean {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(options, value);
}

export function isWechatPreset(value: unknown): value is WechatPreset {
  return hasKey(value, WECHAT_PRESETS);
}

export function isWechatFontPair(value: unknown): value is WechatFontPair {
  return hasKey(value, WECHAT_FONT_PAIRS);
}

export function isWechatNumberFont(value: unknown): value is WechatNumberFont {
  return hasKey(value, WECHAT_NUMBER_FONTS);
}

export function isWechatNumberStyle(value: unknown): value is WechatNumberStyle {
  return hasKey(value, WECHAT_NUMBER_STYLES);
}

export function isWechatSurface(value: unknown): value is WechatSurface {
  return hasKey(value, WECHAT_SURFACES);
}

export function isWechatHeadingStyle(value: unknown): value is WechatHeadingStyle {
  return hasKey(value, WECHAT_HEADING_STYLES);
}

export function isWechatH3Style(value: unknown): value is WechatH3Style {
  return hasKey(value, WECHAT_H3_STYLES);
}

export function isWechatDividerStyle(value: unknown): value is WechatDividerStyle {
  return hasKey(value, WECHAT_DIVIDER_STYLES);
}

export function isWechatHighlightStyle(value: unknown): value is WechatHighlightStyle {
  return hasKey(value, WECHAT_HIGHLIGHT_STYLES);
}

function sanitizeFontName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = value.replace(/[;"<>\\{}]/g, '').trim().slice(0, 120);
  return cleaned || undefined;
}

function inRange(value: unknown, min: number, max: number, digits = 0): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
    ? Number(value.toFixed(digits)) : undefined;
}

export function normalizeWechatFormat(value?: Partial<WechatFormat> | null): WechatFormat {
  const format: WechatFormat = {
    preset: isWechatPreset(value?.preset) ? value.preset : DEFAULT_WECHAT_FORMAT.preset,
    fontSize: inRange(value?.fontSize, 12, 20, 1),
    lineHeight: inRange(value?.lineHeight, 1.55, 2.2, 2),
    paragraphGap: inRange(value?.paragraphGap, 6, 28),
    numberedHeadings: typeof value?.numberedHeadings === 'boolean' ? value.numberedHeadings : undefined,
    captions: typeof value?.captions === 'boolean' ? value.captions : undefined,
    tableMode: value?.tableMode === 'cards' || value?.tableMode === 'table' ? value.tableMode : 'auto',
  };
  const smallSize = inRange(value?.smallSize, 11, 14, 1);
  if (smallSize !== undefined) format.smallSize = smallSize;
  const letterSpacing = inRange(value?.letterSpacing, 0, 0.1, 2);
  if (letterSpacing !== undefined) format.letterSpacing = letterSpacing;
  const pageMargin = inRange(value?.pageMargin, 10, 32);
  if (pageMargin !== undefined) format.pageMargin = pageMargin;
  if (typeof value?.firstIndent === 'boolean') format.firstIndent = value.firstIndent;
  if (isWechatFontPair(value?.fontPair)) format.fontPair = value.fontPair;
  if (isWechatNumberFont(value?.numberFont) && value.numberFont !== 'auto') format.numberFont = value.numberFont;
  if (isWechatNumberStyle(value?.numberStyle) && value.numberStyle !== 'plain') format.numberStyle = value.numberStyle;
  if (isWechatSurface(value?.surface) && value.surface !== 'auto') format.surface = value.surface;
  if (isWechatHeadingStyle(value?.headings)) format.headings = value.headings;
  if (isWechatH3Style(value?.h3Style) && value.h3Style !== 'plain') format.h3Style = value.h3Style;
  if (isWechatDividerStyle(value?.dividerStyle) && value.dividerStyle !== 'line') format.dividerStyle = value.dividerStyle;
  if (isWechatHighlightStyle(value?.highlightStyle) && value.highlightStyle !== 'card') format.highlightStyle = value.highlightStyle;
  if (value?.quote === 'open' || value?.quote === 'box') format.quote = value.quote;
  if (typeof value?.codeLabel === 'boolean') format.codeLabel = value.codeLabel;
  if (value?.captionStyle === 'center' || value?.captionStyle === 'left-tag' || value?.captionStyle === 'italic') {
    format.captionStyle = value.captionStyle;
  }
  const imageRadius = inRange(value?.imageRadius, 0, 20);
  if (imageRadius !== undefined) format.imageRadius = imageRadius;
  if (value?.tableStyle === 'zebra' || value?.tableStyle === 'grid' || value?.tableStyle === 'minimal') {
    format.tableStyle = value.tableStyle;
  }
  const customAccent = sanitizeHexColor(value?.customAccent);
  if (customAccent) format.customAccent = customAccent;
  const customHeadingFont = sanitizeFontName(value?.customHeadingFont);
  if (customHeadingFont) format.customHeadingFont = customHeadingFont;
  const customBodyFont = sanitizeFontName(value?.customBodyFont);
  if (customBodyFont) format.customBodyFont = customBodyFont;
  return format;
}

export function resolveWechatFormat(value?: WechatFormat) {
  const options = normalizeWechatFormat(value);
  const preset = WECHAT_PRESETS[options.preset];
  return {
    ...preset,
    fontSize: options.fontSize ?? preset.fontSize,
    smallSize: options.smallSize ?? 13,
    lineHeight: options.lineHeight ?? preset.lineHeight,
    paragraphGap: options.paragraphGap ?? preset.paragraphGap,
    letterSpacing: options.letterSpacing ?? 0,
    pageMargin: options.pageMargin,
    firstIndent: options.firstIndent ?? false,
    fontPair: options.fontPair,
    numberFont: options.numberFont ?? ('auto' as WechatNumberFont),
    numberStyle: options.numberStyle ?? ('plain' as WechatNumberStyle),
    surface: options.surface ?? 'auto',
    headings: options.headings ?? preset.headings,
    h3Style: options.h3Style ?? ('plain' as WechatH3Style),
    dividerStyle: options.dividerStyle ?? ('line' as WechatDividerStyle),
    highlightStyle: options.highlightStyle ?? ('card' as WechatHighlightStyle),
    quote: options.quote ?? preset.quote,
    codeLabel: options.codeLabel ?? preset.codeLabel,
    numberedHeadings: options.numberedHeadings ?? preset.numberedHeadings,
    captions: options.captions ?? true,
    captionStyle: options.captionStyle ?? 'center',
    imageRadius: options.imageRadius ?? 0,
    tableMode: options.tableMode ?? 'auto',
    tableStyle: options.tableStyle ?? 'zebra',
    customAccent: options.customAccent,
    customHeadingFont: options.customHeadingFont,
    customBodyFont: options.customBodyFont,
  };
}

export interface WechatLayout {
  theme: WechatTheme;
  format?: WechatFormat;
  accents?: { id: number; style: ParagraphEmphasis }[];
  sections?: WechatSectionLayout[];
}

export interface SavedWechatLayout {
  name: string;
  theme: WechatTheme;
  format: WechatFormat;
}

export function makeSavedWechatLayout(name: string, layout: WechatLayout): SavedWechatLayout {
  const label = name.trim();
  if (label.length < 1 || label.length > 32) throw new Error('版式名称需为 1 至 32 个字符。');
  return { name: label, theme: layout.theme, format: normalizeWechatFormat(layout.format) };
}

export function normalizeSavedWechatLayouts(value: unknown): SavedWechatLayout[] {
  if (!Array.isArray(value)) return [];
  const layouts = new Map<string, SavedWechatLayout>();
  for (const item of value) {
    if (typeof item?.name !== 'string' || !isWechatTheme(item.theme)) continue;
    const name = item.name.trim();
    if (name.length < 1 || name.length > 32) continue;
    layouts.set(name, makeSavedWechatLayout(name, item));
  }
  return [...layouts.values()];
}

export interface SavedWechatEdition {
  headline?: { title: string; digest: string } | null;
  sourceHash: string;
  body: string;
  layout: WechatLayout;
}

export async function wechatSourceHash(title: string, body: string): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify([title, body]));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function isWechatTheme(value: unknown): value is WechatTheme {
  return hasKey(value, WECHAT_THEMES);
}
