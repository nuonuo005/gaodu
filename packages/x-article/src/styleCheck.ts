/**
 * 推特友好度检查 + X 兼容清理预处理 + 格式支持速查清单。CLI / Obsidian / 插件共用。
 *
 * 规则严格对齐 contentState.ts 转换器的「真实降级行为」——覆盖 X Articles 原生不支持、
 * 会丢失或会原样暴露符号的构造（并与微信公众号的渲染差异做明确区分）。
 */

import { marked } from 'marked';
import { collectImageSources } from './contentState.js';
import { mediaKindFromMime, MAX_X_GIF_BYTES } from './media.js';
import type { StyleIssue, StyleReport } from '@kaitox/relay-protocol';

/** 单张图片的元信息（上传端解析本地/相对路径后填）。key = markdown 里的原样 src。 */
export interface AssetMeta {
  bytesLen?: number;
  mime?: string;
  /** 是否已解析出本地字节（false = 路径没找到）。 */
  resolved?: boolean;
}

export interface StyleCheckOptions {
  /** src → 资源元信息。用于判定 image-missing / image-too-large / image-remote。 */
  assetMap?: Record<string, AssetMeta>;
  /** 单图大小上限（字节），默认 5MB。 */
  maxImageBytes?: number;
}

export interface XFormatGuideItem {
  name: string;
  syntax: string;
  behavior: string;
}

export interface XFormatGuide {
  unsupported: XFormatGuideItem[];
  limited: XFormatGuideItem[];
  supported: XFormatGuideItem[];
}

/** X 文章 vs 公众号的格式支持速查清单（供面板与推送前随时查阅）。 */
export const X_ARTICLE_FORMAT_GUIDE: XFormatGuide = {
  unsupported: [
    { name: '裸 HTML 块 / <video> 标签', syntax: '<div> / <span> / <video>', behavior: '会被整段丢弃（视频需改用 ![](clip.mp4) 图片语法）' },
    { name: '多级嵌套列表', syntax: '二级/三级缩进子列表', behavior: '保留子项内容，按一级列表输出' },
    { name: 'LaTeX 数学公式', syntax: '$E=mc^2$ / $$...$$', behavior: 'X 不会渲染公式，会原样显示 $ 源码（不像公众号会自动转图）' },
    { name: 'Obsidian Callout 提示块', syntax: '> [!TIP] / > [!WARNING]', behavior: '不会渲染为彩色提示框，[!TIP] 会原样露在文字前（可一键清理）' },
    { name: '高亮标记与笔记双链', syntax: '==高亮== / [[笔记名]]', behavior: '等号和方括号会原样显示在正文中（可一键转为粗体/纯文本）' },
    { name: '脚注语法', syntax: '[^1]', behavior: '不被解析，会原样显示成 [^1] 纯文本' },
    { name: '自定义排版样式', syntax: '字号 / 字体 / 颜色 / 底色', behavior: 'X 平台统一固定样式，不像公众号可自定义主题、配色和字体' },
  ],
  limited: [
    { name: 'Markdown 表格', syntax: '| 列1 | 列2 |', behavior: '插件经 MARKDOWN 实体推送后 X 原生支持渲染简单表格，但 ≥4 列宽表在手机端极易挤压截断（可一键转要点列表）；手动复制粘贴到网页端不会渲染' },
    { name: '行内代码', syntax: '`code`', behavior: 'X 拒绝行内代码样式，会静默降级为普通正文（无灰底和等宽字体）' },
    { name: '多级标题（H4 及更深）', syntax: '#### / ##### / 多余 #', behavior: 'X 正文只有两级标题（## 大标题 / ### 副标题），更深标题全部压成 ###' },
    { name: '围栏代码块', syntax: '```js ... ```', behavior: '显示为纯文本代码框（无语法高亮）；mermaid 围栏会自动转为图片' },
    { name: '任务列表', syntax: '- [ ] / - [x]', behavior: '会退化为普通列表，勾选框丢失（一键兼容可转为 ☐ / ☑）' },
  ],
  supported: [
    { name: '主标题与两级正文标题', syntax: '# 主标题 / ## / ###', behavior: '第一个 # 作文章主标题，## 作 Heading，### 作 SubHeading' },
    { name: '基础行内强调与链接', syntax: '**粗体** *斜体* ~~删除~~ [链接](url)', behavior: '原生完整支持' },
    { name: '段落引用', syntax: '> 引用（多段用单独一行 > 分开）', behavior: '保留强调和链接。引用中的图片、代码框单独成块，嵌套引用合并为一层' },
    { name: '一级列表与分割线', syntax: '- / 1. / ---', behavior: '按列表和分割线输出' },
    { name: '本地图片、GIF、视频与 Mermaid', syntax: '![](a.png) / ![](v.mp4) / ```mermaid', behavior: '大图自动压至 ≤5MB，GIF ≤15MB，非 MP4/MOV 视频由 relay 自动转码，Mermaid 自动转图' },
    { name: '内嵌推文卡片', syntax: '独占一行的 x.com/.../status/... 链接', behavior: '自动变成原生引用推文卡片' },
  ],
};

interface LooseToken {
  type: string;
  raw?: string;
  text?: string;
  depth?: number;
  lang?: string;
  header?: LooseToken[];
  rows?: LooseToken[][];
  items?: LooseToken[];
  tokens?: LooseToken[];
  task?: boolean;
  checked?: boolean;
}

const DEFAULT_MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** relay 入库时会自动重编码压缩的格式：超限也无需打扰用户，不报问题。 */
const AUTO_COMPRESSED_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);

/** Video containers X takes as-is; others are converted by the relay at ingest. */
const X_VIDEO_MIMES = new Set(['video/mp4', 'video/quicktime']);

/** An HTML <video> tag anywhere in the source. */
const VIDEO_TAG_RE = /<video\b[^>]*>/i;

const CALLOUT_LABELS: Record<string, string> = {
  NOTE: '说明', TIP: '提示', IMPORTANT: '重点', WARNING: '注意', CAUTION: '风险', SUCCESS: '成功', INFO: '信息',
};

/** 把围栏代码与行内代码替换成等长空格，便于准确按偏移/行号扫正文中的特殊语法。 */
function maskCodeSegments(markdown: string): string {
  return markdown
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/`[^`\n]+`/g, (m) => ' '.repeat(m.length));
}

function countCodespans(tokens: LooseToken[]): { count: number; first?: string } {
  let count = 0;
  let first: string | undefined;
  const walk = (list: LooseToken[]) => {
    for (const t of list) {
      if (t.type === 'code' || t.type === 'table') continue;
      if (t.type === 'codespan') {
        count++;
        if (!first) first = t.raw ?? `\`${t.text ?? ''}\``;
      }
      if (t.tokens) walk(t.tokens);
      if (t.items) walk(t.items);
    }
  };
  walk(tokens);
  return { count, first };
}

/** 主入口：扫描 markdown，返回风格报告。 */
export function checkMarkdownStyle(markdown: string, opts: StyleCheckOptions = {}): StyleReport {
  const issues: StyleIssue[] = [];
  const maxBytes = opts.maxImageBytes ?? DEFAULT_MAX_IMAGE_BYTES;
  const tokens = marked.lexer(markdown) as unknown as LooseToken[];

  // 逐个 top-level token 扫描，同时用 raw 长度累加出源码偏移 → 行号。
  let offset = 0;
  let seenH1 = false;
  for (const t of tokens) {
    const line = lineAt(markdown, offset);
    switch (t.type) {
      case 'table': {
        const cols = t.header?.length ?? 0;
        if (cols >= 4) {
          issues.push({
            rule: 'table-wide',
            severity: 'warning',
            message: `检测到 ${cols} 列宽表格：X 文章虽支持简单表格，但 ≥4 列在手机端极易挤压截断。`,
            suggestion: '精简到 2–3 列，或在推送前点「自动兼容转换并推送」转为要点列表。',
            line,
            excerpt: excerpt(t.raw),
          });
        } else {
          issues.push({
            rule: 'table',
            severity: 'info',
            message: `表格${cols ? `（${cols} 列）` : ''}会以 Markdown 块上传，X Article 原生渲染为表格（若手动粘贴到网页端则不渲染）。`,
            line,
          });
        }
        break;
      }
      case 'html':
        if (VIDEO_TAG_RE.test(t.raw ?? '')) break; // reported once below as video-html
        issues.push({
          rule: 'html-block',
          severity: 'warning',
          message: 'HTML 块不被支持，转换时会被整段丢弃、内容丢失。',
          suggestion: '把 HTML 改写成等价的 Markdown，或使用「自动兼容转换并推送」。',
          line,
          excerpt: excerpt(t.raw),
        });
        break;
      case 'blockquote': {
        const calloutMatch = /^\[!([a-z]+)\][+-]?[ \t]*([^\n]*)/i.exec((t.text ?? '').trim());
        if (calloutMatch) {
          issues.push({
            rule: 'obsidian-callout',
            severity: 'warning',
            message: `Obsidian 提示块 [!${calloutMatch[1].toUpperCase()}] 在 X 文章不被识别，标记文字会原样显示。`,
            suggestion: '改写成普通引用，或使用「自动兼容转换并推送」自动清理标记。',
            line,
            excerpt: excerpt(t.raw),
          });
        }
        break;
      }
      case 'code': {
        const isMermaid = (t.lang ?? '').trim().split(/\s+/)[0].toLowerCase() === 'mermaid';
        issues.push({
          rule: isMermaid ? 'mermaid-block' : 'code-block',
          severity: 'info',
          message: isMermaid
            ? 'mermaid 代码块会在上传时渲染成图片（语法错误会导致上传失败，请先确认图能画出来）。'
            : '代码块会以纯文本代码框呈现（无语法高亮），一般可接受。',
          line,
        });
        break;
      }
      case 'heading': {
        const d = t.depth ?? 2;
        if (d === 1) {
          if (seenH1) {
            issues.push({
              rule: 'extra-h1',
              severity: 'info',
              message: '只有第一个 H1 会作为文章主标题，此处 H1 会按 Heading（##）处理。',
              suggestion: '一篇文章保留一个 H1，其余降为 ##。',
              line,
              excerpt: excerpt(t.raw),
            });
          }
          seenH1 = true;
        } else if (d > 3) {
          issues.push({
            rule: 'heading-depth',
            severity: 'info',
            message: `h${d} 标题会被钳到 SubHeading（与 ### 相同，X Article 正文只支持两级标题）。`,
            suggestion: '把结构收敛到 ≤ h3。',
            line,
          });
        }
        break;
      }
      case 'list':
        if (hasNestedList(t)) {
          issues.push({
            rule: 'nested-list',
            severity: 'warning',
            message: '多级列表会展开显示，子项文字保留，缩进层级会变化。',
            suggestion: '把列表拍平成一级，或使用「自动兼容转换并推送」。',
            line,
            excerpt: excerpt(t.raw),
          });
        }
        if (hasTaskItem(t)) {
          issues.push({
            rule: 'task-list',
            severity: 'info',
            message: '任务列表会渲染成普通列表项，勾选框会丢失（兼容转换可保留 ☐ / ☑）。',
            line,
          });
        }
        break;
      default:
        break;
    }
    offset += (t.raw ?? '').length;
  }

  // 行内代码（汇总 1 条 info，避免刷屏）
  const codespans = countCodespans(tokens);
  if (codespans.count > 0) {
    issues.push({
      rule: 'inline-code',
      severity: 'info',
      message: `文中共有 ${codespans.count} 处行内代码（如 ${codespans.first ?? '`code`'}）：X 不支持行内代码灰底样式，会降级为普通正文。`,
      line: codespans.first ? firstLineOfSubstring(markdown, codespans.first) : undefined,
    });
  }

  const masked = maskCodeSegments(markdown);

  // 脚注：marked 默认不解析 [^1]，会被当字面量文本渲染。
  const footnoteRe = /\[\^[^\]]+\]/g;
  let m: RegExpExecArray | null;
  const seenFootnoteLines = new Set<number>();
  while ((m = footnoteRe.exec(masked))) {
    const line = lineAt(markdown, m.index);
    if (seenFootnoteLines.has(line)) continue;
    seenFootnoteLines.add(line);
    issues.push({
      rule: 'footnote',
      severity: 'warning',
      message: '脚注语法 [^n] 不被解析，会原样显示成文本。',
      suggestion: '把脚注内容内联到正文，或改成普通链接。',
      line,
      excerpt: m[0],
    });
  }

  // LaTeX 数学公式：公众号会自动转图，但 X 文章不会渲染
  const mathRe = /\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([^\n]+?\\\)|(^|[^\\])\$(?!\s)([^$\n]*?[^\s$\\])\$(?!\d)/g;
  const seenMathLines = new Set<number>();
  while ((m = mathRe.exec(masked))) {
    const rawMatch = m[1] ? m[0].slice(m[1].length) : m[0];
    const matchIndex = m.index + (m[1]?.length ?? 0);
    // Clipped prose often escapes square brackets around template fields.
    if (/^\\\[[a-zA-Z]{2,}(?:[ ’'-][a-zA-Z]+)*\\\]$/.test(rawMatch)) {
      const start = masked.lastIndexOf('\n', matchIndex - 1) + 1;
      const end = masked.indexOf('\n', matchIndex + rawMatch.length);
      if (masked.slice(start, end < 0 ? undefined : end).trim() !== rawMatch) continue;
    }
    // 跳过像 $20 / $1,000 这类价格写法
    if (rawMatch.startsWith('$') && !rawMatch.startsWith('$$')) {
      const inner = m[2] ?? '';
      if (/^\d[\d,.\s]*(?:元|美元|万|亿|k|K|M)?$/.test(inner.trim())) continue;
    }
    const line = lineAt(markdown, matchIndex);
    if (seenMathLines.has(line)) continue;
    seenMathLines.add(line);
    issues.push({
      rule: 'math-formula',
      severity: 'warning',
      message: 'X 文章不支持 LaTeX 数学公式，会原样显示 $ 源码（不像公众号会自动转为图片）。',
      suggestion: '改用普通文本/Unicode 符号，或将公式截图后按图片插入。',
      line,
      excerpt: excerpt(rawMatch, 60),
    });
  }

  // Obsidian 高亮语法 ==文字==
  const highlightRe = /==([^=\n]+)==/g;
  const seenHighlightLines = new Set<number>();
  while ((m = highlightRe.exec(masked))) {
    const line = lineAt(markdown, m.index);
    if (seenHighlightLines.has(line)) continue;
    seenHighlightLines.add(line);
    issues.push({
      rule: 'obsidian-highlight',
      severity: 'warning',
      message: 'Obsidian 高亮标记 ==文字== 不被 X 支持，等号会原样显示。',
      suggestion: '改用 **粗体**，或使用「自动兼容转换并推送」自动转为粗体。',
      line,
      excerpt: excerpt(m[0], 60),
    });
  }

  // Obsidian 文本双链 [[笔记]]（排除图片嵌入 ![[...]]）
  const wikilinkRe = /(^|[^!])\[\[([^\]\n]+)\]\]/g;
  const seenWikiLines = new Set<number>();
  while ((m = wikilinkRe.exec(masked))) {
    const rawWiki = m[1] ? m[0].slice(m[1].length) : m[0];
    const line = lineAt(markdown, m.index + (m[1]?.length ?? 0));
    if (seenWikiLines.has(line)) continue;
    seenWikiLines.add(line);
    issues.push({
      rule: 'obsidian-wikilink',
      severity: 'warning',
      message: `Obsidian 双链 ${rawWiki} 不被 X 解析，方括号会原样显示。`,
      suggestion: '改成普通文字或网页链接，或使用「自动兼容转换并推送」去掉方括号。',
      line,
      excerpt: rawWiki,
    });
  }

  // <video> tags are not uploaded: block-level ones are dropped and inline ones are pasted as literal text.
  for (const tag of markdown.matchAll(new RegExp(VIDEO_TAG_RE.source, 'gi'))) {
    issues.push({
      rule: 'video-html',
      severity: 'warning',
      message: '<video> 标签不会被上传成视频，会被丢弃或原样显示成文本。',
      suggestion: '改用图片语法引用视频：![](clip.mp4)。',
      line: lineAt(markdown, tag.index ?? 0),
      excerpt: excerpt(tag[0]),
    });
  }

  // 图片：结合 assetMap 判定 远程 / 缺失 / 过大。
  const assetMap = opts.assetMap ?? {};
  for (const src of collectImageSources(markdown)) {
    const meta = assetMap[src];
    const line = firstLineOfSubstring(markdown, src);
    const isRemote = /^https?:\/\//i.test(src);
    if (meta && meta.resolved === false) {
      issues.push({
        rule: 'image-missing',
        severity: 'error',
        message: `图片路径解析不到本地文件，上传时会被跳过：${src}`,
        suggestion: '修正图片路径。',
        line,
        excerpt: src,
      });
      continue;
    }
    if (!meta && isRemote) {
      issues.push({
        rule: 'image-remote',
        severity: 'warning',
        message: `远程图片 ${src} 插件不会主动下载；上传端需先把它下载进草稿包。`,
        suggestion: '上传端预下载远程图片，或改用本地图片。',
        line,
        excerpt: src,
      });
      continue;
    }
    if (!meta && !isRemote) {
      issues.push({
        rule: 'image-missing',
        severity: 'error',
        message: `本地图片未随草稿包提供字节，上传时会被跳过：${src}`,
        suggestion: '确认图片存在且被上传端解析到。',
        line,
        excerpt: src,
      });
      continue;
    }
    const kind = meta?.mime !== undefined ? mediaKindFromMime(meta.mime) : 'image';
    if (kind === 'video') {
      if (meta?.mime && !X_VIDEO_MIMES.has(meta.mime)) {
        issues.push({
          rule: 'video-convert',
          severity: 'info',
          message: `视频 ${src}（${meta.mime}）X 不直接支持，relay 入库时会用本机 ffmpeg 转成 MP4；没装 ffmpeg 会上传失败并被跳过。`,
          suggestion: '安装 ffmpeg（如 brew install ffmpeg），或先转成 MP4。',
          line,
          excerpt: src,
        });
      }
      continue;
    }
    if (kind === 'gif') {
      if (typeof meta?.bytesLen === 'number' && meta.bytesLen > MAX_X_GIF_BYTES) {
        issues.push({
          rule: 'image-too-large',
          severity: 'warning',
          message: `GIF ${src} 约 ${(meta.bytesLen / 1024 / 1024).toFixed(1)}MB，超过 X 的 15MB GIF 上限，上传会被拒。`,
          suggestion: '压缩 GIF，或转成 mp4 视频。',
          line,
          excerpt: src,
        });
      }
      continue;
    }
    if (
      meta &&
      typeof meta.bytesLen === 'number' &&
      meta.bytesLen > maxBytes &&
      meta.mime !== undefined &&
      !AUTO_COMPRESSED_MIMES.has(meta.mime)
    ) {
      issues.push({
        rule: 'image-too-large',
        severity: 'warning',
        message: `图片 ${src} 约 ${(meta.bytesLen / 1024 / 1024).toFixed(1)}MB，超过 ${(maxBytes / 1024 / 1024).toFixed(0)}MB，且 ${meta.mime} 不会被自动压缩，X 可能拒绝。`,
        suggestion: '换成 PNG / JPEG / WebP（超限会自动压缩），或手动缩小。',
        line,
        excerpt: src,
      });
    }
  }

  // 空文档。
  const hasContent = tokens.some((t) => t.type !== 'space' && (t.raw ?? '').trim().length > 0);
  if (!hasContent) {
    issues.push({
      rule: 'empty-doc',
      severity: 'error',
      message: '文档为空，X Article 需要非空正文。',
      suggestion: '添加内容后再上传。',
      line: 1,
    });
  }

  const counts = { error: 0, warning: 0, info: 0 };
  for (const i of issues) counts[i.severity]++;
  const rank = { error: 0, warning: 1, info: 2 } as const;
  issues.sort((a, b) => rank[a.severity] - rank[b.severity] || (a.line ?? 0) - (b.line ?? 0));

  return { friendly: counts.error === 0 && counts.warning === 0, issues, counts };
}

// ---------------------------------------------------------------------------
// 兼容转换与纯文本兜底预处理
// ---------------------------------------------------------------------------

export function toPlaintextMarkdown(markdown: string): string {
  const tokens = marked.lexer(markdown) as unknown as LooseToken[];
  let out = '';
  for (const t of tokens) {
    switch (t.type) {
      case 'html':
        out += stripHtml(t.raw ?? '').trim() + '\n\n';
        break;
      case 'list':
        out += hasNestedList(t) ? flattenList(t) + '\n\n' : (t.raw ?? '');
        break;
      default:
        out += t.raw ?? '';
    }
  }
  return out.replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

export interface SanitizeXOptions {
  /** 是否把 ≥4 列宽表格转为清晰要点列表（默认 true）。 */
  convertWideTables?: boolean;
  /** 是否把所有表格都转为要点列表（默认 false）。 */
  convertAllTables?: boolean;
}

/**
 * X 文章一键兼容预处理（不改源笔记，仅在推送时可选执行）：
 * - 裸 HTML 块 → 去标签纯文本
 * - 嵌套列表 → 拍平一级列表（不丢子项）
 * - 任务列表 - [ ] / - [x] → 保留 ☐ / ☑ 符号
 * - Obsidian Callout（> [!TIP]）→ 干净的粗体标题引用
 * - ==高亮== → **粗体**；[[页面|别名]] → 别名
 * - 可选把 ≥4 列宽表格（或全部表格）转为结构化要点列表，避免手机端挤压截断
 */
export function sanitizeForXArticle(markdown: string, opts: SanitizeXOptions = {}): string {
  const convertWideTables = opts.convertWideTables ?? true;
  const convertAllTables = opts.convertAllTables ?? false;
  const tokens = marked.lexer(markdown) as unknown as LooseToken[];
  let out = '';

  const cleanInline = (raw: string): string =>
    raw
      .replace(/==([^=\n]+)==/g, '**$1**')
      .replace(/(^|[^!])\[\[([^\]|\n]+)\|([^\]\n]+)\]\]/g, '$1$3')
      .replace(/(^|[^!])\[\[([^\]\n]+)\]\]/g, '$1$2');

  for (const t of tokens) {
    switch (t.type) {
      case 'code':
        out += t.raw ?? '';
        break;
      case 'html':
        out += stripHtml(t.raw ?? '').trim() + '\n\n';
        break;
      case 'blockquote': {
        const text = (t.text ?? '').trim();
        const cm = /^\[!([a-z]+)\][+-]?[ \t]*([^\n]*)(?:\n([\s\S]*))?$/i.exec(text);
        if (cm) {
          const kind = CALLOUT_LABELS[cm[1].toUpperCase()] ?? cm[1].toUpperCase();
          const title = cm[2].trim();
          const headingLine = title ? `> **${kind}：${cleanInline(title)}**` : `> **${kind}**`;
          const rest = cm[3] ?? '';
          const bodyLines = rest
            ? rest.split('\n').map(l => '> ' + (/(?:`|~~~)/.test(rest) ? l : cleanInline(l))).join('\n')
            : '';
          out += (bodyLines ? `${headingLine}\n${bodyLines}` : headingLine) + '\n\n';
        } else {
          out += /(?:`|~~~)/.test(t.raw ?? '') ? t.raw : cleanInline(t.raw ?? '');
        }
        break;
      }
      case 'list':
        if ((hasNestedList(t) || hasTaskItem(t)) && !/^(?:[ \t]*(?:[-*+]|\d+[.)])\s+)?[ \t]*(?:>|~~~|```)|^ {4,}\S/m.test(t.raw ?? '')) {
          out += cleanInline(flattenList(t)) + '\n\n';
        } else {
          out += /(?:`|~~~)/.test(t.raw ?? '') ? t.raw : cleanInline(t.raw ?? '');
        }
        break;
      case 'table': {
        const cols = t.header?.length ?? 0;
        if (convertAllTables || (convertWideTables && cols >= 4)) {
          out += cleanInline(tableToBulletList(t)) + '\n\n';
        } else {
          out += /(?:`|~~~)/.test(t.raw ?? '') ? t.raw : cleanInline(t.raw ?? '');
        }
        break;
      }
      default:
        out += (t.raw ?? '').split(/(`+[^\n]*?`+)/g).map((v,i) => i % 2 ? v : cleanInline(v)).join('');
    }
  }
  return out.endsWith('\n') ? out : out + '\n';
}

// ---------------------------------------------------------------------------
// 辅助
// ---------------------------------------------------------------------------

function hasNestedList(listToken: LooseToken): boolean {
  for (const item of listToken.items ?? []) {
    for (const c of item.tokens ?? []) {
      if (c.type === 'list') return true;
    }
  }
  return false;
}

function hasTaskItem(listToken: LooseToken): boolean {
  return (listToken.items ?? []).some((it) => it.task === true);
}

function stripHtml(raw: string): string {
  return raw.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ');
}

function tableToBulletList(tableToken: LooseToken): string {
  const headers = (tableToken.header ?? []).map((h) => (h.text ?? '').trim());
  const rows = tableToken.rows ?? [];
  if (!rows.length) return tableToken.raw ?? '';
  return rows
    .map((row) => {
      const cells = row
        .map((cell, i) => {
          const val = (cell.text ?? '').trim() || '—';
          const key = headers[i];
          return key ? `**${key}**：${val}` : val;
        })
        .join(' · ');
      return `- ${cells}`;
    })
    .join('\n');
}

/** 把（含嵌套或任务勾选框的）列表拍平成一级无序列表。 */
function flattenList(listToken: LooseToken): string {
  const lines: string[] = [];
  const walk = (items: LooseToken[]) => {
    for (const item of items) {
      const textParts: string[] = [];
      const nested: LooseToken[] = [];
      for (const c of item.tokens ?? []) {
        if (c.type === 'list') nested.push(c);
        else if (c.type === 'checkbox') continue;
        else if (c.type === 'text' || c.type === 'paragraph') textParts.push(c.text ?? '');
        else textParts.push(c.raw ?? c.text ?? '');
      }
      const prefix = item.task ? (item.checked ? '☑ ' : '☐ ') : '';
      const line = textParts.join(' ').replace(/\s*\n\s*/g, ' ').trim();
      if (line) lines.push('- ' + prefix + line);
      if (nested.length) walk(nested.flatMap((n) => n.items ?? []));
    }
  };
  walk(listToken.items ?? []);
  return lines.join('\n');
}

function lineAt(text: string, index: number): number {
  let line = 1;
  const end = Math.min(index, text.length);
  for (let i = 0; i < end; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

function firstLineOfSubstring(text: string, sub: string): number | undefined {
  const idx = text.indexOf(sub);
  return idx >= 0 ? lineAt(text, idx) : undefined;
}

function excerpt(raw: string | undefined, max = 80): string | undefined {
  if (!raw) return undefined;
  const one = raw.replace(/\s+/g, ' ').trim();
  return one.length > max ? one.slice(0, max) + '…' : one;
}
