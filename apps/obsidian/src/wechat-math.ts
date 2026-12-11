import { Marked, type Token, type Tokens, type TokenizerAndRendererExtension } from 'marked';

export const WECHAT_MATH_PREFIX = 'wechat-math:';

export interface WechatFormula {
  source: string;
  tex: string;
  display: boolean;
}

interface FormulaToken extends Tokens.Generic {
  type: 'wechatBlockFormula' | 'wechatInlineFormula';
  tex: string;
  display: boolean;
}

function formulaSource(tex: string, display: boolean): string {
  return `${WECHAT_MATH_PREFIX}${display ? 'block' : 'inline'}:${encodeURIComponent(tex)}`;
}

function isFormula(token: Token): token is FormulaToken {
  return token.type === 'wechatBlockFormula' || token.type === 'wechatInlineFormula';
}

const block =
  /^(?: {0,3}\$\$[ \t]*\n([\s\S]+?)\n {0,3}\$\$[ \t]*(?:\n|$)| {0,3}\$\$[ \t]*([^\n]+?)\$\$[ \t]*(?:\n|$)| {0,3}\\\[[ \t]*([\s\S]+?)\\\][ \t]*(?:\n|$))/;
const inline =
  /^(?:\\\(((?:\\[^\n]|[^\\\n])+?)\\\)|\$(?![\s$])((?:\\[^\n]|[^$\\\n])*?(?:\\[^\n]|[^\s$\\]))\$(?![\d$]))/;

export function createWechatMarkdown(onFormula?: (formula: WechatFormula) => string): Marked {
  function extension(display: boolean): TokenizerAndRendererExtension {
    const name = display ? 'wechatBlockFormula' : 'wechatInlineFormula';
    return {
      name,
      level: display ? 'block' : 'inline',
      start(src) {
        const match = display ? /(?:^|\n) {0,3}(?:\$\$|\\\[)/.exec(src) : /\$|\\\(/.exec(src);
        return match ? match.index + (display && match[0].startsWith('\n') ? 1 : 0) : undefined;
      },
      tokenizer(src) {
        const match = (display ? block : inline).exec(src);
        const tex = match?.slice(1).find((value) => value !== undefined)?.trim();
        if (!match || !tex) return undefined;
        return { type: name, raw: match[0], tex, display };
      },
      renderer(token) {
        const { tex } = token as FormulaToken;
        return onFormula?.({ tex, display, source: formulaSource(tex, display) }) ?? '';
      },
    };
  }
  return new Marked({ gfm: true, extensions: [extension(true), extension(false)] });
}

export function extractWechatFormulas(markdown: string): WechatFormula[] {
  const parser = createWechatMarkdown();
  const seen = new Map<string, WechatFormula>();
  void parser.walkTokens(parser.lexer(markdown), (token) => {
    if (!isFormula(token)) return;
    const source = formulaSource(token.tex, token.display);
    if (!seen.has(source)) seen.set(source, { source, tex: token.tex, display: token.display });
  });
  return [...seen.values()];
}
