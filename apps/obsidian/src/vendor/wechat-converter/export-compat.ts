// Copyright (c) 2026 林小卫 (DavidLam). MIT; see LICENSE in this directory.
// Adapted from Wechat Converter at 33d8ff21ee1aecccd728411721f1f1535234a1e9:
// services/wechat-whitespace-cleaner.js and services/wechat-html-cleaner.js.

const PROTECTED = 'pre, code, .code-block, .code-scroll, .code-lines, mjx-container, svg, math';
const TEXT_BLOCKS = 'p, li, blockquote, h1, h2, h3, h4, h5, h6, figcaption, td, th';
const BLOCKS = 'p, aside, section, pre, table, blockquote, figure, div, hr, h1, h2, h3, h4, h5, h6';
const LISTS = 'ul, ol';

function firstDescendantText(node: Node): Text | null {
  if (node.nodeType === Node.TEXT_NODE) return node as Text;
  if (node.nodeType !== Node.ELEMENT_NODE || (node as Element).closest(PROTECTED)) return null;
  for (const child of Array.from(node.childNodes)) {
    const text = firstDescendantText(child);
    if (text) return text;
  }
  return null;
}

function cleanWhitespace(container: HTMLElement): void {
  for (const br of Array.from(container.querySelectorAll('br'))) {
    if (br.closest(PROTECTED)) continue;
    const previous = br.previousSibling;
    if (previous?.nodeType === Node.TEXT_NODE) {
      const text = previous as Text;
      text.data = text.data.replace(/[ \t]+$/, '');
    }
    let next = br.nextSibling;
    while (next) {
      if (next.nodeType === Node.TEXT_NODE) {
        const text = next as Text;
        text.data = text.data.replace(/^[\r\n]+[ \t]*/, '');
        if (text.data) break;
        next = text.nextSibling;
        text.remove();
        continue;
      }
      const text = firstDescendantText(next);
      if (text) text.data = text.data.replace(/^[\r\n]+[ \t]*/, '');
      break;
    }
  }

  for (const block of Array.from(container.querySelectorAll(TEXT_BLOCKS))) {
    if (block.closest(PROTECTED)) continue;
    for (const end of ['firstChild', 'lastChild'] as const) {
      const edge = end === 'firstChild' ? /^[ \t\r\n\u00a0]+/ : /[ \t\r\n\u00a0]+$/;
      while (block[end]?.nodeType === Node.TEXT_NODE) {
        const text = block[end] as Text;
        text.data = text.data.replace(edge, '');
        if (text.data) break;
        text.remove();
      }
    }
  }
}

function flattenList(list: Element, depth: number): DocumentFragment {
  const doc = list.ownerDocument;
  const fragment = doc.createDocumentFragment();
  const ordered = list.tagName === 'OL';
  const start = Number.parseInt(list.getAttribute('start') ?? '1', 10);
  let index = Number.isNaN(start) ? 1 : start;
  const paddingLeft = depth * 23;

  for (const item of Array.from(list.children)) {
    if (item.tagName !== 'LI') continue;
    const task = /^[☑☐□]/.test(item.textContent?.trimStart() ?? '');
    const marker = ordered ? `${index++}. ` : '• ';
    const hangingIndent = task ? -20 : (ordered ? -18 : -14);
    const style = (item.getAttribute('style') ?? '')
      .replace(/(?:margin|padding)(?:-[a-z]+)?\s*:\s*[^;]+;?|text-indent\s*:\s*[^;]+;?|list-style(?:-type)?\s*:\s*[^;]+;?/gi, '')
      .trim();
    let first = true;
    let paragraph: HTMLElement | undefined;
    const appendParagraph = (element: HTMLElement) => {
      const previousStyle = element.getAttribute('style');
      element.setAttribute('style', `${style};${previousStyle ?? ''};margin:4px 0;padding-left:${paddingLeft}px;${first ? `text-indent:${hangingIndent}px;` : ''}`);
      if (first && !task) {
        const span = doc.createElement('span');
        span.textContent = marker;
        element.prepend(span);
      }
      first = false;
      fragment.append(element);
    };

    for (const node of Array.from(item.childNodes)) {
      const element = node.nodeType === Node.ELEMENT_NODE ? node as HTMLElement : undefined;
      if (element?.matches(LISTS)) {
        paragraph = undefined;
        fragment.append(flattenList(element, depth + 1));
      } else if (element?.matches(BLOCKS)) {
        paragraph = undefined;
        if (element.tagName === 'P') {
          appendParagraph(element);
        } else {
          if (first && !task) appendParagraph(doc.createElement('p'));
          element.setAttribute('style', `${element.getAttribute('style') ?? ''};margin-left:${paddingLeft}px;`);
          fragment.append(element);
        }
      } else {
        if (!paragraph && node.nodeType === Node.TEXT_NODE && !node.textContent?.trim()) continue;
        if (!paragraph) {
          paragraph = doc.createElement('p');
          appendParagraph(paragraph);
        }
        paragraph.append(node);
      }
    }
  }
  return fragment;
}

/** Apply compatibility rules to HTML emitted by the local article renderer. */
export function prepareWechatExportHtml(html: string): string {
  // The same renderer is also used in DOM-free fixture tests.
  if (typeof DOMParser === 'undefined') return html;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const element of Array.from(doc.body.querySelectorAll<HTMLElement>('li strong, li code'))) {
    if (element.closest('pre')) continue;
    const style = (element.getAttribute('style') ?? '').replace(/(?:display|width|float)\s*:\s*[^;]+;?/gi, '');
    element.setAttribute('style', `${style};display:inline !important;width:auto !important;float:none !important;`);
  }
  for (const list of Array.from(doc.body.querySelectorAll(LISTS))) {
    if (!doc.body.contains(list)) continue;
    let depth = 1;
    for (let parent = list.parentElement; parent; parent = parent.parentElement) {
      if (parent.matches(LISTS)) depth++;
    }
    if (list.tagName === 'UL' || depth > 1) list.replaceWith(flattenList(list, depth));
  }
  for (const quote of Array.from(doc.body.querySelectorAll('blockquote'))) {
    const section = doc.createElement('section');
    for (const attr of Array.from(quote.attributes)) section.setAttribute(attr.name, attr.value);
    section.append(...Array.from(quote.childNodes));
    quote.replaceWith(section);
  }
  cleanWhitespace(doc.body);
  return doc.body.innerHTML;
}
