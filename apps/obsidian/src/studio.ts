import { chooseAccent } from './accent.js';
import { Modal, Notice, setIcon, type App } from 'obsidian';
import { WECHAT_THEMES, WECHAT_PRESETS, WECHAT_FONT_PAIRS, resolveWechatPalette, type WechatTheme,
  type WechatLayout, type WechatPreset, type WechatFontPair } from './wechat-layout.js';
import { renderWechatPreviewArticle } from './wechat-render.js';
import { diffWechatText, resolveWechatAiUrl } from './wechat-ai.js';
import type KaitoxPlugin from './main.js';

export function dialog(app: App, title: string, wide = false) {
  const modal = new Modal(app);
  modal.setTitle(title);
  if (wide) modal.modalEl.addClass('gd-wide');
  const root = modal.contentEl.createDiv('gd-tools gd-studio');
  return { modal, root };
}

export function button(el: HTMLElement, text: string, action: () => void | Promise<void>, primary = false) {
  const b = el.createEl('button', { text, cls: primary ? 'gd-main' : '', attr: { type: 'button' } });
  b.onclick = async () => {
    b.disabled = true;
    try { await action(); }
    catch (e) { new Notice(e instanceof Error ? e.message : '操作失败，请重试。'); }
    finally { b.disabled = false; }
  };
  return b;
}

export function mountHtml(el: HTMLElement, html: string) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  el.replaceChildren(...Array.from(doc.body.childNodes));
}

export function toolMenu(app: App, actions: [string, string, string, () => void | Promise<void>][]) {
  const { modal, root } = dialog(app, '创作工具');
  const cards = root.createDiv('gd-cards');
  for (const [icon, name, hint, action] of actions) {
    const b = button(cards, '', () => { modal.close(); return action(); });
    setIcon(b.createSpan('gd-symbol'), icon);
    const body = b.createDiv();
    body.createEl('strong', { text: name });
    body.createDiv({ text: hint });
  }
  modal.open();
}

export function templateStudio(plugin: KaitoxPlugin, initial: WechatLayout, apply: (layout: WechatLayout) => void, brand = false) {
  const { modal, root } = dialog(plugin.app, '公众号 · 模板与品牌', true);
  const bar = root.createDiv('gd-actions');
  const body = root.createDiv();
  const demo = '## 一篇文章，两种读法\n\n让标题带路，用留白控制阅读节奏。\n\n> 一个例子胜过千言。';
  const preview = (host: HTMLElement, layout: WechatLayout) =>
    mountHtml(host, renderWechatPreviewArticle(demo, '', () => undefined, layout));
  const use = (layout: WechatLayout) => {
    apply({ ...initial, theme: layout.theme, format: layout.format });
    modal.close();
  };
  const designs: [string, WechatTheme, WechatPreset, WechatFontPair][] = [
    ['松林长读', 'classic', 'longform', 'serif'], ['深蓝手册', 'slate', 'tutorial', 'sans'],
    ['周末画报', 'journal', 'longform', 'editorial'], ['黑白快讯', 'mono', 'brief', 'sans'],
    ['产品观察', 'sspai', 'review', 'sans'], ['纸上随笔', 'ochre', 'longform', 'booklet'],
    ['蓝墨笔记', 'paper', 'tutorial', 'editorial'], ['独立刊物', 'indigo', 'review', 'serif'],
  ];
  const show = (tab: number) => {
    body.empty();
    Array.from(bar.children).forEach((item, i) => item.setAttr('aria-pressed', String(i === tab)));
    if (tab < 2) {
      const grid = body.createDiv('gd-templates');
      const items = tab ? plugin.settings.wechatSavedLayouts : designs.map(([name, theme, preset, fontPair]) =>
        ({ name, theme, format: { preset, fontPair } }));
      if (!items.length) button(body, '创建第一个品牌版式', () => show(2));
      for (const item of items) {
        const card = button(grid, '', () => use(item));
        preview(card.createDiv('gd-sample'), item);
        const foot = card.createDiv('gd-template-name');
        foot.createEl('strong', { text: item.name });
        foot.createSpan({ text: WECHAT_PRESETS[item.format.preset].label + '  ↗' });
        card.title = '应用「' + item.name + '」到当前公众号稿';
      }
      return;
    }
    const pair = body.createDiv('gd-pair');
    const form = pair.createDiv('gd-form');
    const sample = pair.createDiv('gd-paper');
    const layout = structuredClone(initial);
    const format = layout.format ??= { preset: 'longform' };
    const draw = () => preview(sample, layout);
    const name = form.createEl('input', { placeholder: '品牌名称，最多 32 字', attr: { maxlength: '32' } });
    const select = (label: string, list: Record<string, { label: string }>, value: string, change: (v: string) => void) => {
      const field = form.createEl('label', { text: label }).createEl('select');
      for (const [key, item] of Object.entries(list)) field.createEl('option', { text: item.label, value: key });
      field.value = value;
      field.onchange = () => { change(field.value); draw(); };
    };
    const color = form.createEl('label', { text: '品牌色' }).createEl('input', { type: 'color' });
    color.value = resolveWechatPalette(layout.theme, format.customAccent).accent;
    color.oninput = () => { format.customAccent = color.value; draw(); };
    button(form, '打开配色板', () => chooseAccent(plugin.app, layout.theme, format.customAccent, value => {
      format.customAccent = value;
      color.value = resolveWechatPalette(layout.theme, value).accent;
      draw();
    }));
    select('色系', WECHAT_THEMES, layout.theme, v => {
      layout.theme = v as WechatTheme;
      delete format.customAccent;
      color.value = WECHAT_THEMES[layout.theme].accent;
    });
    select('字体', WECHAT_FONT_PAIRS, format.fontPair ?? 'sans', v => {
      format.fontPair = v as WechatFontPair;
      delete format.customHeadingFont;
      delete format.customBodyFont;
    });
    form.createDiv({ text: '保留当前字号、间距和标题样式。保存后可在「我的版式」中复用。' });
    const def = form.createEl('label', { text: '设为默认' }).createEl('input', { type: 'checkbox' });
    button(form, '保存并使用', async () => {
      await plugin.updateWechatSavedLayout(name.value, layout, { setDefault: def.checked });
      use(layout);
    }, true);
    button(form, '仅应用到本文', () => use(layout));
    draw();
  };
  ['精选模板', '我的版式', '品牌定制'].forEach((text, i) => button(bar, text, () => show(i)));
  show(brand ? 2 : 0);
  modal.open();
}

export function compareVersions(app: App, versions: [string, string][]) {
  const { modal, root } = dialog(app, '版本对比', true);
  const row = root.createDiv('gd-actions');
  const output = root.createDiv('gd-section gd-diff');
  const show = (i: number) => {
    Array.from(row.children).forEach((b, j) => b.setAttr('aria-pressed', String(j === i)));
    output.empty();
    const original = versions[0][1];
    const current = versions[i][1];
    if (i && current === original) output.createEl('strong', { text: '与原稿文字一致' });
    const a = original.split('\n'), b = current.split('\n');
    if (a.length === b.length) {
      b.forEach((line, idx) => {
        const p = output.createDiv();
        for (const part of diffWechatText(a[idx], line)) p.createSpan({ text: part.text, cls: 'gd-' + part.type });
      });
    } else {
      for (const part of diffWechatText(original, current)) output.createSpan({ text: part.text, cls: 'gd-' + part.type });
    }
  };
  versions.forEach(([name], i) => button(row, name, () => show(i)));
  root.createDiv({ text: '以原稿为基准，红色删除线代表删减，绿色下划线代表新增。这里只比较文字。' });
  show(versions.length - 1);
  modal.open();
}

export function dualPreview(app: App, x: string, wx: string, cover?: string) {
  const { modal, root } = dialog(app, '双栏预览', true);
  const link = root.createEl('label', { text: '按阅读进度联动滚动 ' }).createEl('input', { type: 'checkbox' });
  link.checked = true;
  const grid = root.createDiv('gd-pair gd-dual');
  const panels = [x, wx].map((html, i) => {
    const col = grid.createDiv();
    col.createEl('strong', { text: i ? '微信公众号' : 'X 文章' });
    const panel = col.createDiv('gd-paper');
    if (!i && cover) panel.createEl('img', { cls: 'gd-cover', attr: { src: cover, alt: 'X 封面' } });
    mountHtml(panel.createDiv(i ? 'kx-wechat-article' : 'kx-article-host'), html);
    return panel;
  });
  let active = 0;
  panels.forEach((p, i) => {
    for (const event of ['wheel', 'pointerdown', 'keydown', 'touchstart']) p.addEventListener(event, () => { active = i; });
    p.tabIndex = 0;
    p.onscroll = () => {
      if (!link.checked || active !== i) return;
      const other = panels[1 - i];
      other.scrollTop = p.scrollTop / Math.max(1, p.scrollHeight - p.clientHeight) * (other.scrollHeight - other.clientHeight);
    };
  });
  modal.open();
}

export function headlines(plugin: KaitoxPlugin, title: string, body: string, initialDigest: string, apply: (title: string, digest: string) => void) {
  const { modal, root } = dialog(plugin.app, '标题与摘要');
  const input = root.createEl('input', { value: title, attr: { 'aria-label': '标题' } });
  const digest = root.createEl('textarea', { placeholder: '简短介绍文章内容', attr: { rows: '4' } });
  digest.value = initialDigest;
  const candidates = root.createDiv('gd-form');
  const config = plugin.getWechatAiConfig();
  let host = '';
  try { host = resolveWechatAiUrl(config.baseUrl).host; } catch { /* Manual mode remains available. */ }
  root.createDiv({ text: host ? '点击生成会将标题及最多 8000 字正文发送至 ' + host + '，可能产生费用。请核对结果。' : '可直接手动编辑。使用 AI 需先在设置里配置模型服务。' });
  const actions = root.createDiv('gd-actions');
  if (host) button(actions, 'AI 生成 3 个标题和摘要', async () => {
    candidates.setText('正在生成…');
    try {
      const result = await plugin.suggestHeadlines({ title, body }, config);
      candidates.empty();
      for (const text of result.titles) button(candidates, text, () => { input.value = text; });
      button(candidates, '使用摘要 · ' + result.digest, () => { digest.value = result.digest; });
    } catch (error) { candidates.empty(); throw error; }
  });
  button(actions, '应用到发稿副本', () => {
    if (!input.value.trim()) throw new Error('标题不能为空');
    apply(input.value.trim(), digest.value.trim());
    modal.close();
  }, true);
  button(actions, '复制标题与摘要', async () => {
    await navigator.clipboard.writeText([input.value, digest.value].join('\n'));
    new Notice('标题与摘要已复制');
  });
  button(actions, '恢复笔记标题和摘要', () => { apply('', ''); modal.close(); });
  root.createDiv({ text: '标题用于工作台两端，摘要只用于公众号。修改原文后重置。可随公众号稿保存，不改原笔记。' });
  modal.open();

}

export function articleNavigator(app: App, host: HTMLElement, panel: HTMLElement) {
  const { modal, root } = dialog(app, '文章导航');
  const field = root.createEl('input', { type: 'search', placeholder: '搜索标题或段落，回车跳到首条结果',
    attr: { 'aria-label': '搜索当前预览' } });
  const info = root.createDiv({ attr: { role: 'status' } });
  const results = root.createDiv('gd-form gd-search');
  const blocks = Array.from(host.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6,p,li,pre,td,th,figcaption,blockquote'))
    .filter(el => !el.querySelector('p,li,pre,td,th'))
    .map(el => ({ el, heading: /^H[1-6]$/.test(el.tagName), text: el.textContent?.replace(/\s+/g, ' ').trim() ?? '' }))
    .filter(item => item.text);
  const redraw = () => {
    results.empty();
    const query = field.value.trim().toLowerCase();
    const hits = blocks.filter(item => query ? item.text.toLowerCase().includes(query) : item.heading);
    info.setText(query ? '匹配 ' + hits.length + ' 段' : '目录 · ' + hits.length + ' 个标题');
    const show = (start: number) => {
      for (const [i, item] of hits.slice(start, start + 40).entries()) {
        const index = item.text.toLowerCase().indexOf(query);
        const from = Math.max(0, index - 18);
        const row = button(results, '', () => {
          if (!panel.contains(item.el) || !panel.isConnected) throw new Error('预览已刷新，请重新打开导航。');
          modal.close();
          const offset = item.el.getBoundingClientRect().top - panel.getBoundingClientRect().top;
          panel.scrollTop += offset - 24;
          if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            item.el.animate([{ backgroundColor: '#39c69850' }, { backgroundColor: 'transparent' }], { duration: 1400 });
          }
        });
        row.createSpan({ text: String(start + i + 1).padStart(2, '0') });
        const text = row.createSpan();
        if (from) text.append('…');
        text.append(item.text.slice(from, index));
        if (query) text.createEl('mark', { text: item.text.slice(index, index + query.length) });
        text.append(item.text.slice(index + query.length, index + query.length + 72));
        if (item.text.length > index + query.length + 72) text.append('…');
      }
      if (start + 40 < hits.length) {
        const more = button(results, '继续显示', () => { more.remove(); show(start + 40); });
      }
    };
    show(0);
  };
  field.oninput = redraw;
  field.onkeydown = e => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      results.querySelector('button')?.click();
    }
  };
  redraw();
  modal.open();
  field.focus();
}
