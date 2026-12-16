import { Modal, Notice, setIcon, type App } from 'obsidian';
import type { DraftAssetInput } from '@kaitox/relay-protocol';
import type { Resolved } from './resolve.js';
import { canUseWechatImage } from './wechat-media.js';

export function readingStats(body: string) {
  const plain = body.replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[\s#*_`~>]/g, '');
  const count = Array.from(plain).length;
  return { count, minutes: Math.ceil(count / 400) };
}

export function unresolvedRefs(note: Resolved, override?: DraftAssetInput | null) {
  return note.unresolved.filter(ref => override === undefined || !ref.startsWith('cover: '));
}

export function openGuide(app: App, wechat: boolean, settings: () => void) {
  const modal = new Modal(app);
  modal.setTitle('稿渡使用指南');
  const root = modal.contentEl.createDiv({ cls: 'gd-tools' });
  const tabs = root.createDiv({ cls: 'gd-actions' });
  const steps = root.createDiv();
  const show = (wx: boolean) => {
    steps.empty();
    Array.from(tabs.children).forEach((tab, i) => tab.setAttr('aria-pressed', String(wx === (i === 1))));
    const items = wx ? [
      ['先看手机效果', '打开 Markdown 笔记，切到微信公众号。点「排版设置」调字号、行距和主题，再切宽屏检查图片与表格。'],
      ['保留公众号版本', '在「稿件与封面」里保存正文、标题、摘要和版式。载入时标题也会用于 X。切换笔记时最多暂存 5 篇、共 48 MB。图片调整和临时封面在关闭工作台后失效。'],
      ['选择交付方式', '没有接口也能用「复制图文」粘贴到公众号编辑器。有接口时先在设置中测试连接，再确认发送或更新草稿。发布前请在后台核对。'],
      ['使用 AI 前', '检阅、润色和排版会把内容发给设置中的模型服务。敏感文章请用手动排版。'],
    ] : [
      ['准备文章', '打开 Markdown 笔记。标题优先取属性 title，其次取正文标题或文件名。点封面区域选图，按 5∶2 检查构图。'],
      ['检查格式和图片', '点「发稿检查」核对引用。点「格式」查看兼容提示，再点具体问题跳到预览位置。自动兼容清理只处理推送副本。'],
      ['加入本地队列或入队并打开 X', '启动本地中继，核对设置里的地址。若中继离线，仍可继续预览。开启推送后打开编辑器时，扩展可能自动上传。'],
      ['去 X 确认草稿', '用已登录 X 且装有稿渡扩展的浏览器打开文章编辑器。若未自动上传，在扩展队列选择稿件。核对账号、图片和正文后自行发布。'],
    ];
    items.forEach(([title, desc], i) => {
      const row = steps.createDiv({ cls: 'gd-step' });
      row.createSpan({ text: String(i + 1) });
      const detail = row.createDiv();
      detail.createEl('strong', { text: title });
      detail.createDiv({ text: desc });
    });
  };
  ['X 文章', '微信公众号'].forEach((text, i) => {
    tabs.createEl('button', { text }).onclick = () => show(i === 1);
  });
  show(wechat);
  root.createEl('button', { text: '打开稿渡设置' }).onclick = () => { modal.close(); settings(); };
  modal.open();
}

interface Review {
  note: Resolved;
  wx: boolean;
  connection: string;
  cover?: DraftAssetInput;
  override?: DraftAssetInput | null;
  issues: number;
  changedImages: number;
  headline: boolean;
  choose: (image: DraftAssetInput | undefined) => void;
  upload: () => void;
  settings: () => void;
  rules: () => void;
}

export function openReview(app: App, options: Review) {
  const { note, wx, cover, override } = options;
  const modal = new Modal(app);
  modal.setTitle(wx ? '公众号 · 发稿检查' : 'X 文章 · 发稿检查');
  const root = modal.contentEl.createDiv({ cls: 'gd-tools' });
  const stats = readingStats(note.body);
  const section = (title: string, detail: string, warn = false) => {
    const row = root.createDiv({ cls: 'gd-section' });
    const heading = row.createDiv({ cls: 'gd-heading' });
    setIcon(heading.createSpan({ cls: warn ? 'gd-warn' : '' }), warn ? 'alert-triangle' : 'info');
    heading.createSpan({ text: title });
    row.createDiv({ text: detail });
    return row;
  };
  const action = (row: HTMLElement, text: string, run: () => void) => {
    row.createEl('button', { text }).onclick = () => { modal.close(); run(); };
  };
  const head = section(note.title, '约 ' + stats.count.toLocaleString() + ' 字 · 预计阅读 ' + stats.minutes + ' 分钟 · ' + note.assets.length + ' 个正文附件');
  head.createEl('button', { text: '复制标题' }).onclick = async () => {
    try { await navigator.clipboard.writeText(note.title); new Notice('已复制标题'); }
    catch { new Notice('剪贴板不可用，请手动复制标题。'); }
  };
  const edits = [options.headline && '标题与摘要', options.changedImages && options.changedImages + ' 处配图',
    override !== undefined && (cover ? '临时封面' : '移除封面')].filter(Boolean);
  if (edits.length) section('本次发稿调整', edits.join(' · ') + '。发送前请核对两个平台的效果。');
  const missing = unresolvedRefs(note, override);
  if (missing.length) {
    const row = section(missing.length + ' 个引用未解析', '请核对文件名、相对路径或网络地址，再回到预览检查。', true);
    for (const ref of missing) row.createEl('code', { text: ref.split(/[?#]/)[0] });
  }
  if (!stats.count && !note.assets.length) section('正文为空', '请检查原稿是否只有标题或属性。', true);
  if (!wx && options.issues) action(section('有 ' + options.issues + ' 条格式提示', '点具体提示可定位到预览。', true), '查看格式', options.rules);
  const connection = section('草稿通道', options.connection);
  action(connection, '连接设置', options.settings);
  const media = section(cover ? '封面 · ' + cover.fileName : '尚未选择封面',
    (wx ? '未选时发送会生成标题封面。' : '预览按 5∶2 居中显示，原图不会被裁剪。') +
    '临时封面对两端生效，关闭面板后重置。');
  const actions = media.createDiv({ cls: 'gd-actions' });
  action(actions, '本地选图', options.upload);
  if (override !== undefined) action(actions, '恢复笔记设置', () => options.choose(undefined));
  const images = note.assets.filter(canUseWechatImage);
  if (images.length) {
    media.createDiv({ text: '点选正文图片作为封面' });
    const gallery = media.createDiv({ cls: 'gd-gallery' });
    const urls: string[] = [];
    modal.onClose = () => urls.forEach(url => URL.revokeObjectURL(url));
    for (const image of images) {
      const url = URL.createObjectURL(new Blob([new Uint8Array(image.bytes)], { type: image.mime }));
      urls.push(url);
      const btn = gallery.createEl('button', { attr: { title: image.fileName } });
      btn.createEl('img', { attr: { src: url, alt: image.fileName, loading: 'lazy' } });
      btn.onclick = () => { modal.close(); options.choose(image); };
    }
  }
  modal.open();
}
