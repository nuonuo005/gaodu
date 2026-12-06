import type { Token, Tokens } from 'marked';
import { createWechatMarkdown } from './wechat-math.js';

export const WECHAT_SECTION_STYLES = {
  steps: '操作步骤',
  case: '案例与对比',
  summary: '结论与要点',
} as const;

export type WechatSectionStyle = keyof typeof WECHAT_SECTION_STYLES;
export interface WechatSectionLayout {
  id: number;
  style: WechatSectionStyle;
}

export interface WechatSection {
  id: number;
  heading: Tokens.Heading;
  body: Token[];
}

export function stripWechatTitle(tokens: Token[], title: string): void {
  const first = tokens.findIndex((token) => token.type !== 'space' && token.type !== 'def');
  const heading = tokens[first];
  if (heading?.type === 'heading' && heading.depth === 1 && heading.text.trim() === title.trim()) {
    tokens.splice(first, 1);
  }
}

export function splitWechatSections(tokens: Token[]): { intro: Token[]; chapters: WechatSection[] } {
  const intro: Token[] = [];
  const chapters: WechatSection[] = [];
  let body = intro;
  for (const token of tokens) {
    if (token.type === 'heading' && token.depth <= 2) {
      body = [];
      chapters.push({ id: chapters.length + 1, heading: token as Tokens.Heading, body });
    } else {
      body.push(token);
    }
  }
  return { intro, chapters };
}

export function readWechatChapters(markdown: string, title: string): WechatSection[] {
  const tokens = createWechatMarkdown().lexer(markdown);
  stripWechatTitle(tokens, title);
  return splitWechatSections(tokens).chapters
    .filter(({ body }) => body.some((token) => token.type !== 'space' && token.type !== 'def'));
}

export function isWechatSectionStyle(value: unknown): value is WechatSectionStyle {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(WECHAT_SECTION_STYLES, value);
}

export function suggestWechatSectionStyles(chapters: WechatSection[]): WechatSectionLayout[] {
  const styles: WechatSectionLayout[] = [];
  for (const { id, heading, body } of chapters) {
    const title = heading.text;
    if (/(总结|结论|要点|复盘|小结|最后|写在最后|summary|conclusion)/i.test(title)) {
      styles.push({ id, style: 'summary' });
    } else if (/(案例|对比|实测|评测|测评|体验|comparison|case study)/i.test(title) ||
        body.some((token) => token.type === 'table')) {
      styles.push({ id, style: 'case' });
    } else if (/(步骤|安装|部署|配置|设置|操作|准备|检查|验证|怎么测试|setup|install)/i.test(title) ||
        (!/(是什么|背景|概念|原理|定义|介绍|overview|background)/i.test(title) &&
          body.some((token) => token.type === 'list' && token.ordered))) {
      styles.push({ id, style: 'steps' });
    }
  }
  return styles;
}
