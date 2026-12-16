import { MERMAID_SRC_PREFIX, tokenSourceLines } from '@kaitox/x-article';
import type { Token, Tokens } from 'marked';
import {
  isWechatTheme, normalizeWechatFormat, resolveWechatFormat, resolveWechatPalette,
  WECHAT_FONT_PAIRS, WECHAT_NUMBER_FONTS, WECHAT_SURFACES, WECHAT_THEMES,
  type ParagraphEmphasis, type WechatLayout,
} from './wechat-layout.js';
import { createWechatMarkdown } from './wechat-math.js';
import { isWechatSectionStyle, splitWechatSections, stripWechatTitle, type WechatSectionStyle } from './wechat-sections.js';
import { prepareWechatExportHtml } from './vendor/wechat-converter/export-compat.js';

const BODY = "font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif";
const SERIF = "font-family:'Songti SC','Noto Serif CJK SC',SimSun,serif";
const PAPER = "font-family:Georgia,'Songti SC','Noto Serif CJK SC',SimSun,serif";
const MONO = 'font-family:Menlo,Consolas,monospace';
const CALLOUTS: Record<string, string> = {
  NOTE: '说明', TIP: '提示', IMPORTANT: '重点', WARNING: '注意', CAUTION: '风险', SUCCESS: '成功',
};
const NUMBERED = /^(?:第[一二三四五六七八九十\d]+[步章节]|[一二三四五六七八九十]+[、．.)）]|\d+(?:\.\d+)*[.．、)）:：\s])/;

interface PreviewSource {
  body: string;
  lineOffset: number;
}

export function escapeWechatHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]!);
}

function cnOrdinal(n: number): string {
  const digits = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  if (n <= 0) return String(n);
  if (n < 10) return digits[n];
  if (n === 10) return '十';
  if (n < 20) return `十${digits[n - 10]}`;
  if (n < 100) return `${digits[Math.floor(n / 10)]}十${n % 10 ? digits[n % 10] : ''}`;
  return String(n);
}

function resolveFonts(theme: keyof typeof WECHAT_THEMES, format: ReturnType<typeof resolveWechatFormat>) {
  let textFont: string;
  let headingFont: string;
  let captionFont: string;
  let numFont: string;
  if (format.fontPair) {
    const pair = WECHAT_FONT_PAIRS[format.fontPair];
    textFont = `font-family:${pair.body}`;
    headingFont = `font-family:${pair.heading}`;
    captionFont = `font-family:${pair.caption}`;
    numFont = `font-family:${pair.numFont}`;
  } else {
    textFont = theme === 'paper' ? PAPER : BODY;
    headingFont = theme === 'paper' ? PAPER : format.headings === 'rule' ? SERIF : BODY;
    captionFont = textFont;
    numFont = BODY;
  }
  if (format.customBodyFont) {
    textFont = `font-family:${format.customBodyFont},${textFont.replace(/^font-family:/, '')}`;
  }
  if (format.customHeadingFont) {
    headingFont = `font-family:${format.customHeadingFont},${headingFont.replace(/^font-family:/, '')}`;
  }
  if (format.numberFont !== 'auto') {
    const nf = WECHAT_NUMBER_FONTS[format.numberFont];
    if (nf.family) numFont = `font-family:${nf.family}${nf.italic ? ';font-style:italic' : ''}`;
  }
  return { textFont, headingFont, captionFont, numFont };
}

function resolveSurfaceColor(theme: keyof typeof WECHAT_THEMES, format: ReturnType<typeof resolveWechatFormat>): string | undefined {
  const palette = resolveWechatPalette(theme, format.customAccent);
  if (format.surface !== 'auto') return WECHAT_SURFACES[format.surface].color;
  return palette.background;
}

export function renderWechatPreviewArticle(
  body: string,
  title: string,
  resolveImage: (source: string) => string | undefined,
  layout: WechatLayout,
  source?: PreviewSource,
  markAi = false,
  displayTitle?: string,
): string {
  const preset = normalizeWechatFormat(layout.format).preset;
  const theme = isWechatTheme(layout.theme) ? layout.theme : 'classic';
  const format = resolveWechatFormat(layout.format);
  const palette = resolveWechatPalette(theme, format.customAccent);
  const surfaceColor = resolveSurfaceColor(theme, format);
  const readingStyles: string[] = [];
  if (surfaceColor) readingStyles.push(`background-color:${surfaceColor}`);
  if (format.pageMargin !== undefined) readingStyles.push(`padding-left:${format.pageMargin}px;padding-right:${format.pageMargin}px`);
  const surface = readingStyles.length ? ` style="${readingStyles.join(';')}"` : '';
  const baseTitleFont = format.fontPair ? WECHAT_FONT_PAIRS[format.fontPair].heading : (theme === 'paper' ? "Georgia,'Songti SC','Noto Serif CJK SC',SimSun,serif" : '');
  const titleFontStack = format.customHeadingFont
    ? (baseTitleFont ? `${format.customHeadingFont},${baseTitleFont}` : format.customHeadingFont)
    : baseTitleFont;
  const titleStyle = titleFontStack ? `font-family:${titleFontStack};color:${palette.ink}` : `color:${palette.ink}`;
  const { html } = renderWechatArticle(body, title, resolveImage, layout, source, markAi);
  return `<div class="kx-wechat-reading"${surface}><h1 class="kx-wechat-title" data-preset="${preset}" style="${titleStyle}">${escapeWechatHtml(displayTitle ?? title)}</h1>${html}</div>`;
}

/** Preview, clipboard and draft submission all use this output. */
export function renderWechatArticle(
  markdown: string,
  title: string,
  resolveImage: (source: string) => string | undefined,
  layout: WechatLayout = { theme: 'classic' },
  source?: PreviewSource,
  markAi = false,
): { html: string; missingImages: string[]; hasContent: boolean } {
  const theme = isWechatTheme(layout.theme) ? layout.theme : 'classic';
  const format = resolveWechatFormat(layout.format);
  const palette = resolveWechatPalette(theme, format.customAccent);
  const { textFont, headingFont, captionFont, numFont } = resolveFonts(theme, format);
  const surfaceColor = resolveSurfaceColor(theme, format);
  const tracking = format.letterSpacing ? `;letter-spacing:${format.letterSpacing}em` : '';
  const indent = format.firstIndent ? ';text-indent:2em' : '';
  const base = `${textFont};font-size:${format.fontSize}px;line-height:${format.lineHeight};color:${palette.ink}${tracking}`;
  const bodyStyle = `${base};margin:0 0 ${format.paragraphGap}px;overflow-wrap:break-word${indent}`;
  const smallSize = format.smallSize;
  const capColor = theme === 'paper' ? '#756f69' : '#596663';
  const capAlign = format.captionStyle === 'left-tag' ? 'left' : 'center';
  const capExtra = format.captionStyle === 'italic' ? ';font-style:italic' : '';
  const capFont = format.captionStyle === 'italic' ? PAPER : captionFont;
  const captionStyle = `${capFont};font-size:${smallSize}px;line-height:1.65;color:${capColor};text-align:${capAlign};margin:0 0 ${format.paragraphGap}px${capExtra}`;
  const headingBase = `${headingFont};font-weight:700;line-height:1.43;color:${palette.accent}`;
  const tableSize = format.smallSize !== 13 ? Math.max(12, Number((smallSize + 1).toFixed(1))) : Math.max(14, format.fontSize - 1);
  const tableText = `${textFont};font-size:${tableSize}px;line-height:1.55;color:${palette.ink};overflow-wrap:break-word`;
  const cellBorder = format.tableStyle === 'minimal'
    ? `border-bottom:1px solid ${palette.border}`
    : `border:1px solid ${palette.border}`;
  const cellStyle = `${tableText};padding:8px;${cellBorder}`;
  const codeSize = format.smallSize !== 13 ? Math.max(11.5, smallSize) : 14;
  const codeStyle = `${MONO};font-size:${codeSize}px;line-height:1.6;color:${palette.ink}`;
  const imgRadius = format.imageRadius ? `;border-radius:${format.imageRadius}px` : '';
  const missing = new Set<string>();
  const emphasis = new WeakMap<object, { id: number; style: ParagraphEmphasis }>();
  const diagrams = new WeakMap<object, string>();
  const chapter = new WeakMap<object, string>();
  const captionParagraphs = new WeakSet<object>();
  const nextIsCaption = new WeakSet<object>();

  const visibleInline = (tokens: Tokens.Paragraph['tokens'] = []) =>
    tokens.filter((item) => item.type !== 'text' || item.text.trim());

  const imageHtml = (href: string, alt: string): string => {
    const src = resolveImage(href);
    if (!src) {
      missing.add(href);
      return `<span style="${base}">〔图片待处理：${escapeWechatHtml(alt || href)}〕</span>`;
    }
    return `<img src="${escapeWechatHtml(src)}" alt="${escapeWechatHtml(alt)}" style="display:block;max-width:100%;height:auto;margin:12px auto${imgRadius};">`;
  };
  const renderCaptionText = (innerHtml: string): string => {
    const prefix = format.captionStyle === 'left-tag'
      ? `<span style="font-weight:700;color:${palette.accent};margin-right:5px;">图注</span>` : '';
    return `<p style="${captionStyle}">${prefix}${innerHtml}</p>\n`;
  };
  const renderer = createWechatMarkdown(({ source, tex, display }) => {
    const src = resolveImage(source);
    if (!src) {
      missing.add(source);
      return `<code style="${codeStyle}">${escapeWechatHtml(tex)}</code>`;
    }
    const style = display
      ? 'display:block;max-width:100%;max-height:12em;object-fit:contain;margin:14px auto;'
      : 'display:inline-block;height:1.45em;max-width:100%;object-fit:contain;vertical-align:-0.35em;';
    return `<img src="${escapeWechatHtml(src)}" alt="${escapeWechatHtml(tex)}" style="${style}">`;
  });
  renderer.use({
    breaks: true,
    renderer: {
      html({ text }) {
        return escapeWechatHtml(text);
      },
      paragraph(token) {
        if (captionParagraphs.has(token)) {
          return renderCaptionText(this.parser.parseInline(token.tokens));
        }
        const visible = visibleInline(token.tokens);
        if (visible.length === 1 && visible[0].type === 'image') {
          const { href, text, title: caption } = visible[0] as Tokens.Image;
          const label = caption?.trim() || (theme === 'paper' && !nextIsCaption.has(token) ? text.trim() : '');
          if (format.captions && label) {
            return `<section style="margin:0 0 ${format.paragraphGap}px;">${imageHtml(href, text)}${renderCaptionText(escapeWechatHtml(label)).trimEnd()}</section>\n`;
          }
        }
        let style = bodyStyle;
        const item = emphasis.get(token);
        const kind = item?.style;
        let markAttr = '';
        let innerPrefix = '';
        if (kind === 'lead') {
          style = `${base};margin:0 0 ${format.paragraphGap}px;overflow-wrap:break-word;font-size:${Math.max(18, format.fontSize + 1)}px;color:${palette.accent};border-left:3px solid ${palette.line};padding:8px 14px;background-color:${palette.tint};border-radius:0 6px 6px 0;font-weight:500`;
          if (markAi && item) markAttr = ` data-kx-ai-mark="1" data-kx-ai-accent="${item.id}"`;
        } else if (kind === 'highlight') {
          if (markAi && item) markAttr = ` data-kx-ai-mark="1" data-kx-ai-accent="${item.id}"`;
          if (format.highlightStyle === 'quote') {
            style = `${base};margin:0 0 ${format.paragraphGap}px;overflow-wrap:break-word;padding:14px 16px;background-color:${palette.tint};border:1px solid ${palette.border};border-radius:10px;font-weight:500`;
            innerPrefix = `<span style="display:block;font-family:Georgia,serif;font-size:26px;line-height:0.9;color:${palette.line};margin-bottom:4px;">“</span>`;
          } else if (format.highlightStyle === 'note') {
            style = `${base};margin:0 0 ${format.paragraphGap}px;overflow-wrap:break-word;padding:12px 15px;background-color:${palette.tint};border:1px solid ${palette.border};border-radius:8px;font-weight:500`;
            innerPrefix = `<span style="display:inline-block;font-size:11px;font-weight:700;line-height:1.4;padding:1px 7px;border-radius:4px;background-color:${palette.accent};color:#ffffff;margin-bottom:6px;letter-spacing:0.06em;">核心要点</span><br>`;
          } else if (format.highlightStyle === 'soft') {
            style = `${base};margin:0 0 ${format.paragraphGap}px;overflow-wrap:break-word;padding:12px 15px;background-color:${palette.tint};border:1px dashed ${palette.line};border-radius:8px`;
          } else {
            style = `${base};margin:0 0 ${format.paragraphGap}px;overflow-wrap:break-word;padding:12px 15px;background-color:${palette.tint};border:1px solid ${palette.border};border-left:4px solid ${palette.accent};border-radius:6px;font-weight:500`;
          }
        }
        return `<p${markAttr} style="${style}">${innerPrefix}${this.parser.parseInline(token.tokens)}</p>\n`;
      },
      heading(token) {
        const depth = Math.max(token.depth, 2);
        const label = this.parser.parseInline(token.tokens);
        if (depth > 2) {
          const h3Size = Math.max(15, format.fontSize + 1);
          if (format.h3Style === 'dot') {
            return `<h${depth} style="${headingBase};font-size:${h3Size}px;margin:20px 0 9px;"><span style="color:${palette.line};margin-right:6px;font-size:0.72em;vertical-align:1px;">●</span>${label}</h${depth}>\n`;
          }
          if (format.h3Style === 'bar') {
            return `<h${depth} style="${headingBase};font-size:${h3Size}px;margin:20px 0 9px;padding-left:9px;border-left:3px solid ${palette.line};">${label}</h${depth}>\n`;
          }
          if (format.h3Style === 'tag') {
            return `<h${depth} style="${headingBase};font-size:${h3Size}px;margin:20px 0 9px;display:inline-block;padding:3px 10px;border-radius:5px;background-color:${palette.tint};border:1px solid ${palette.border};">${label}</h${depth}>\n`;
          }
          return `<h${depth} style="${headingBase};font-size:${h3Size}px;margin:20px 0 9px;">${label}</h${depth}>\n`;
        }
        const accent = {
          rule: `padding-bottom:8px;border-bottom:1px solid ${palette.border}`,
          bar: `padding-left:11px;border-left:4px solid ${palette.line}`,
          band: `padding:9px 11px;background-color:${palette.tint}`,
          quiet: '',
          magazine: `text-align:center;padding:10px 0;border-top:1px solid ${palette.border};border-bottom:1px solid ${palette.border};letter-spacing:0.04em`,
          pill: `display:inline-block;padding:6px 16px;border-radius:999px;background-color:${palette.accent};color:#ffffff`,
          underline_accent: `display:inline-block;padding-bottom:6px;border-bottom:3px solid ${palette.accent}`,
        }[format.headings];
        const sequence = chapter.get(token);
        const seqSize = format.smallSize !== 13 ? Math.max(11.5, smallSize) : 14;
        const numColor = format.headings === 'pill' ? '#ffffff' : palette.accent;
        let prefix = '';
        if (sequence) {
          const numInt = parseInt(sequence, 10) || 1;
          switch (format.numberStyle) {
            case 'slash':
              prefix = `<span style="${numFont};font-size:${seqSize}px;font-weight:700;color:${numColor};opacity:0.85;">${sequence}&nbsp;/&nbsp;</span>`;
              break;
            case 'pill':
              prefix = `<span style="${numFont};display:inline-block;font-size:${Math.max(11, seqSize - 1)}px;font-weight:700;padding:1px 7px;border-radius:999px;background-color:${format.headings === 'pill' ? 'rgba(255,255,255,0.22)' : palette.tint};border:1px solid ${format.headings === 'pill' ? 'rgba(255,255,255,0.4)' : palette.border};color:${numColor};margin-right:8px;vertical-align:1px;">${sequence}</span>`;
              break;
            case 'badge':
              prefix = `<span style="${numFont};display:inline-block;font-size:${Math.max(11, seqSize - 1)}px;font-weight:700;padding:1px 7px;border-radius:4px;background-color:${format.headings === 'pill' ? '#ffffff' : palette.accent};color:${format.headings === 'pill' ? palette.accent : '#ffffff'};margin-right:8px;vertical-align:1px;">${sequence}</span>`;
              break;
            case 'cn':
              prefix = `<span style="${numFont};font-size:${seqSize}px;font-weight:700;color:${numColor};">${cnOrdinal(numInt)}、</span>`;
              break;
            case 'watermark':
              prefix = `<span style="${numFont};font-size:${Math.max(22, format.fontSize + 7)}px;font-weight:800;color:${numColor};opacity:0.28;letter-spacing:0.05em;margin-right:7px;vertical-align:-2px;">${sequence}</span>`;
              break;
            default:
              prefix = `<span style="${numFont};font-size:${seqSize}px;font-weight:700;color:${numColor};">${sequence}&nbsp;</span>`;
          }
        }
        const size = format.headings === 'quiet' || format.headings === 'pill'
          ? Math.max(16.5, format.fontSize + 2)
          : Math.max(18.5, format.fontSize + 4);
        const gap = format.headings === 'quiet' ? 19 : 28;
        return `<h2 style="${headingBase};font-size:${size}px;margin:${gap}px 0 12px;${accent}">${prefix}${label}</h2>\n`;
      },
      blockquote(token) {
        const match = /^\[!([a-z]+)\][+-]?[ \t]*([^\n]*)(?:\n|$)/i.exec(token.text);
        const kind = match?.[1].toUpperCase();
        const callout = (kind && Object.prototype.hasOwnProperty.call(CALLOUTS, kind)) ? CALLOUTS[kind] : undefined;
        const content = callout && match ? this.parser.parse(renderer.lexer(token.text.slice(match[0].length))) : this.parser.parse(token.tokens);
        const label = callout && match
          ? `<p style="${base};font-weight:700;color:${palette.accent};margin:0 0 7px;">${escapeWechatHtml(match[2].trim() || callout)}</p>` : '';
        const background = callout || format.quote === 'box' ? `background-color:${palette.tint};` : '';
        return `<blockquote style="${base};margin:15px 0;padding:10px 13px;border-left:3px solid ${palette.line};${background}">${label}${content}</blockquote>\n`;
      },
      table(token) {
        const narrow = format.tableMode === 'cards' || (format.tableMode === 'auto' && token.header.length > 3);
        const header = token.header.map((cell) => this.parser.parseInline(cell.tokens));
        if (narrow && token.rows.length) {
          return token.rows.map((row) => {
            const lines = row.map((cell, index) => {
              const label = header[index]?.trim() || `列 ${index + 1}`;
              const value = this.parser.parseInline(cell.tokens) || '—';
              return `<p style="${tableText};padding:3px 0;margin:0;"><strong style="font-weight:700;color:${palette.accent};">${label}：</strong>${value}</p>`;
            });
            return `<section style="border:1px solid ${palette.border};background-color:${palette.tint};padding:9px 12px;margin:10px 0;">${lines.join('')}</section>`;
          }).join('\n');
        }
        const thExtra = format.tableStyle === 'minimal'
          ? `border-top:2px solid ${palette.accent};border-bottom:1.5px solid ${palette.accent};color:${palette.accent};`
          : `background-color:${palette.tint};`;
        const th = header.map((label, i) =>
          `<th scope="col" style="${cellStyle};text-align:${token.align[i] ?? 'left'};font-weight:700;${thExtra}">${label}</th>`);
        const rows = token.rows.map((row, i) => {
          const shade = format.tableStyle === 'zebra' && i % 2 ? `background-color:${palette.tint};` : '';
          const cells = row.map((cell, j) =>
            `<td style="${cellStyle};text-align:${token.align[j] ?? 'left'};${shade}">${this.parser.parseInline(cell.tokens)}</td>`);
          return `<tr>${cells.join('')}</tr>`;
        });
        return `<table style="width:100%;margin:16px 0;border-collapse:collapse;table-layout:fixed;"><thead><tr>${th.join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>\n`;
      },
      image({ href, text }) {
        return imageHtml(href, text);
      },
      code(token) {
        const diagram = diagrams.get(token);
        if (diagram) return imageHtml(diagram, 'Mermaid 图表');
        const language = token.lang?.trim().split(/\s+/)[0]?.slice(0, 30);
        const style = `${codeStyle};padding:12px;white-space:pre-wrap;overflow-wrap:anywhere`;
        const code = `<code style="${codeStyle};white-space:pre-wrap;">${escapeWechatHtml(token.text)}</code>`;
        if (!format.codeLabel) return `<pre style="${style};margin:12px 0 16px;background-color:#f2f5f4;">${code}</pre>\n`;
        const dots = ['#db765e', '#d3a34d', '#71a888'].map((color) =>
          `<span style="display:inline-block;width:7px;height:7px;margin-right:4px;border-radius:50%;background-color:${color};"></span>`).join('');
        const label = `<p style="${captionFont};font-size:${Math.max(11, smallSize - 1)}px;line-height:1.5;font-weight:700;color:${palette.accent};margin:0;padding:6px 12px;background-color:${palette.tint};border-bottom:1px solid ${palette.border};">${dots}&nbsp;${escapeWechatHtml(language || '代码')}</p>`;
        return `<section style="margin:14px 0 16px;border:1px solid ${palette.border};border-radius:7px;overflow:hidden;background-color:#f7f9f8;">${label}<pre style="${style};margin:0;">${code}</pre></section>\n`;
      },
      codespan({ text }) {
        return `<code style="${codeStyle};background-color:#f2f5f4;padding:1px 4px;">${escapeWechatHtml(text)}</code>`;
      },
      hr() {
        if (format.dividerStyle === 'dots') {
          return `<p style="text-align:center;color:${palette.line};letter-spacing:0.65em;margin:24px 0;font-size:13px;">···</p>\n`;
        }
        if (format.dividerStyle === 'stars') {
          return `<p style="text-align:center;color:${palette.line};letter-spacing:0.6em;margin:24px 0;font-size:12px;">✦✦✦</p>\n`;
        }
        if (format.dividerStyle === 'gradient') {
          return `<section style="height:1px;margin:26px 0;background:linear-gradient(90deg,transparent,${palette.line},transparent);"></section>\n`;
        }
        return `<hr style="border:0;border-top:1px solid ${palette.border};margin:24px 0;">\n`;
      },
      strong({ tokens }) {
        return `<strong style="font-weight:700;color:${palette.accent};">${this.parser.parseInline(tokens)}</strong>`;
      },
      link({ href, tokens }) {
        const label = this.parser.parseInline(tokens);
        if (!/^https?:\/\//i.test(href)) return label;
        return `<a href="${escapeWechatHtml(href)}" rel="noopener noreferrer" style="color:${palette.accent};text-decoration:underline;">${label}</a>`;
      },
      checkbox({ checked }) {
        return checked ? '☑ ' : '☐ ';
      },
    },
  });
  const tokens = renderer.lexer(markdown);
  const located = source ? tokenSourceLines(markdown, tokens) : undefined;
  if (source && located && source.body !== markdown) {
    const original = renderer.lexer(source.body);
    const originalLocations = tokenSourceLines(source.body, original);
    const visible = (items: Token[]) => items.filter((item) => item.type !== 'space' && item.type !== 'def');
    const actual = visible(tokens);
    const prior = visible(original);
    if (actual.length === prior.length && actual.every((token, index) => token.type === prior[index].type)) {
      actual.forEach((token, index) => located.set(token, originalLocations.get(prior[index])!));
    } else {
      located.clear();
    }
  }
  stripWechatTitle(tokens, title);
  const renderBlocks = (items: Token[]): string => {
    if (!located?.size || !source) return renderer.parser(items);
    return items.map((token) => {
      const html = renderer.parser([token]);
      const line = located.get(token);
      if (line === undefined || !html.trim()) return html;
      const anchor = `data-kx-line="${source.lineOffset + line}"`;
      const blockTag = /^<(?:h[1-6]|p)(?=[\s>])/i;
      if (blockTag.test(html)) return html.replace(blockTag, '$& ' + anchor);
      return `<span ${anchor} aria-hidden="true" style="display:block;height:0;"></span>${html}`;
    }).join('');
  };
  if (theme === 'paper' && format.captions) {
    const blocks = tokens.filter((token) => token.type !== 'space' && token.type !== 'def');
    for (const [index, block] of blocks.entries()) {
      const next = blocks[index + 1];
      if (block.type !== 'paragraph' || next?.type !== 'paragraph') continue;
      const image = visibleInline(block.tokens);
      const caption = visibleInline(next.tokens);
      if (image.length === 1 && image[0].type === 'image' && !image[0].title &&
          caption.length === 1 && caption[0].type === 'em') {
        nextIsCaption.add(block);
        captionParagraphs.add(next);
      }
    }
  }
  let diagramIndex = 0;
  let sectionIndex = 0;
  for (const token of tokens) {
    const language = token.type === 'code' ? token.lang?.trim().split(/\s+/)[0]?.toLowerCase() : '';
    if (language === 'mermaid') diagrams.set(token, `${MERMAID_SRC_PREFIX}diagram-${++diagramIndex}`);
    if (format.numberedHeadings && token.type === 'heading' && token.depth <= 2) {
      const number = String(++sectionIndex).padStart(2, '0');
      if (!NUMBERED.test(token.text.trim())) chapter.set(token, number);
    }
  }
  const paragraphs = tokens.filter((token) => token.type === 'paragraph');
  for (const accent of layout.accents ?? []) {
    const token = paragraphs[accent.id];
    if (token) emphasis.set(token, { id: accent.id, style: accent.style });
  }
  let content = '';
  if (Array.isArray(layout.sections) && layout.sections.length) {
    const styles = new Map<number, WechatSectionStyle>();
    for (const choice of layout.sections) {
      if (choice && Number.isInteger(choice.id) && isWechatSectionStyle(choice.style)) styles.set(choice.id, choice.style);
    }
    const { intro, chapters } = splitWechatSections(tokens);
    content = renderBlocks(intro) + chapters.map(({ id, heading, body }) => {
      const style = styles.get(id);
      const header = renderBlocks([heading]);
      const html = renderBlocks(body);
      if (!style || !html.trim()) return header + html;
      const frame = {
        steps: `border-left:2px solid ${palette.line};padding:4px 0 2px 14px`,
        case: `border:1px solid ${palette.border};border-radius:8px;background-color:${palette.tint};padding:14px 14px 2px`,
        summary: `border-top:2px solid ${palette.line};border-bottom:1px solid ${palette.border};background-color:${palette.tint};padding:12px 14px 2px;border-radius:0 0 6px 6px`,
      }[style];
      const markAttr = markAi ? ` data-kx-ai-mark="1" data-kx-ai-section="${id}"` : '';
      return `${header}<section${markAttr} style="margin:0 0 ${format.paragraphGap}px;${frame};">${html}</section>\n`;
    }).join('');
  } else {
    content = renderBlocks(tokens);
  }
  // Retain the native list numbering until the WeChat export rules format the lists.
  const html = content.replace(/<(ul|ol|li)(?:\s+start="(-?\d+)")?>/g, (_, tag: string, start?: string) => {
    const style = tag === 'li' ? `${base};margin:4px 0;` : `${base};margin:9px 0 ${format.paragraphGap}px;padding-left:23px;`;
    return `<${tag}${start ? ` start="${start}"` : ''} style="${style}">`;
  });
  const sectionBg = surfaceColor ? `background-color:${surfaceColor};` : '';
  return {
    html: prepareWechatExportHtml(`<section style="${base};overflow-wrap:break-word;${sectionBg}">${html}</section>`),
    missingImages: [...missing],
    hasContent: !!html.trim(),
  };
}
