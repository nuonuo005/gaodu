import { Notice, type App } from 'obsidian';
import { collectImageSources, makeCoverAsset, safeFileName } from '@kaitox/x-article';
import type { DraftAssetInput as Asset } from '@kaitox/relay-protocol';
import { bytesToBlobUrl, type Resolved } from './resolve.js';
import { canUseWechatImage, sniffWechatImageMime } from './wechat-media.js';
import { button, dialog } from './studio.js';

export type Replacements = Map<string, Asset>;

// Keep Markdown and asset keys stable. Only the contents of a slot change.
export function withImages(note: Resolved, changes: Replacements): Resolved {
  if (!changes.size) return note;
  const taken = new Set(note.assets.filter(a => !changes.has(a.src)).map(a => a.fileName));
  if (note.cover) taken.add(note.cover.fileName);
  const assetMap = { ...note.assetMap };
  const assets = note.assets.map(slot => {
    const next = changes.get(slot.src);
    if (!next) return slot;
    assetMap[slot.src] = { resolved: true, bytesLen: next.bytes.length, mime: next.mime };
    return { ...next, key: slot.key, src: slot.src, fileName: safeFileName(next.fileName, taken) };
  });
  return { ...note, assets, assetMap };
}

async function encode(canvas: HTMLCanvasElement, mime: string, quality = 0.86) {
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(b => b ? resolve(b) : reject(new Error('编码失败，请换一张图片。')), mime, quality));
  return new Uint8Array(await blob.arrayBuffer());
}

async function compress(a: Asset): Promise<Asset> {
  if (!['image/jpeg', 'image/png'].includes(a.mime)) throw new Error('仅压缩静态 JPG 和 PNG，避免动画丢失。');
  if (a.mime === 'image/png' && new TextDecoder().decode(a.bytes.subarray(0, 4096)).includes('acTL'))
    throw new Error('跳过动态 PNG。');
  const image = await createImageBitmap(new Blob([new Uint8Array(a.bytes)]));
  try {
    const scale = Math.min(1, 2048 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    const bytes = await encode(canvas, 'image/webp', 0.9);
    if (bytes.length >= a.bytes.length) return a;
    return { ...a, bytes, mime: 'image/webp', fileName: a.fileName.replace(/\.[^.]+$/, '') + '.webp' };
  } finally { image.close(); }
}

export function imageManager(app: App, original: Resolved, changes: Replacements, apply: (next: Replacements) => void) {
  const { modal, root } = dialog(app, '图片管理', true);
  root.createDiv({ text: '按正文首次引用排序。同图多处引用会同步替换，图注留在原位。压缩转为 WebP，长边最多 2048 像素。仅当前工作台副本生效，修改原文或关闭工作台后重置。' });
  if (original.unresolved.length) root.createDiv({ cls: 'gd-warn', text: '未解析，请回原稿核对路径 · ' +
    original.unresolved.map(r => r.split(/[?#]/)[0]).join('、') });
  const lookup = new Map(original.assets.map(a => [a.src, a]));
  const slots = collectImageSources(original.body).map(src => lookup.get(src)).filter(canUseWechatImage);
  const next = new Map(changes);
  const controls = root.createDiv('gd-actions');
  const status = root.createDiv({ cls: 'gd-batch', attr: { role: 'status' } });
  const list = root.createDiv('gd-form');
  const urls: string[] = [];
  let closed = false;
  const cleanup = () => urls.splice(0).forEach(url => URL.revokeObjectURL(url));
  modal.onClose = () => { closed = true; cleanup(); };
  const get = (i: number) => next.get(slots[i].src) ?? slots[i];
  const swap = (a: number, b: number) => {
    const first = get(a);
    next.set(slots[a].src, get(b));
    next.set(slots[b].src, first);
    draw();
  };
  const draw = () => {
    if (closed) return;
    cleanup();
    list.empty();
    const total = slots.reduce((n, _, i) => n + get(i).bytes.length, 0);
    const originalSize = slots.reduce((n, a) => n + a.bytes.length, 0);
    const size = (n: number) => n > 1024 * 1024 ? (n / 1024 / 1024).toFixed(2) + ' MB' : Math.ceil(n / 1024) + ' KB';
    status.setText(slots.length + ' 张图片 · ' + size(originalSize) + ' → ' + size(total)
      + (total < originalSize ? ' · 节省 ' + Math.round(100 * (1 - total / originalSize)) + '%' : ''));
    if (!slots.length) list.setText('未找到可编辑的正文图片。支持 JPG、PNG、WebP 和 GIF。');
    slots.forEach((slot, i) => {
      const a = get(i);
      const row = list.createDiv('gd-image');
      const url = bytesToBlobUrl(a.bytes, a.mime);
      urls.push(url);
      row.createEl('img', { attr: { src: url, alt: a.fileName, loading: 'lazy' } });
      const detail = row.createDiv();
      detail.createEl('strong', { text: (i + 1) + ' · ' + a.fileName });
      detail.createDiv({ text: Math.ceil(a.bytes.length / 1024) + ' KB' + (a !== slot ? ' · 已调整' : '') });
      const actions = row.createDiv('gd-actions');
      if (next.has(slot.src)) button(actions, '还原此处', () => { next.delete(slot.src); draw(); });
      if (i) button(actions, '上移', () => swap(i, i - 1));
      if (i + 1 < slots.length) button(actions, '下移', () => swap(i, i + 1));
      const file = actions.createEl('input', { type: 'file', attr: { accept: 'image/jpeg,image/png,image/gif,image/webp' } });
      file.hidden = true;
      file.onchange = async () => {
        const f = file.files?.[0];
        if (!f) return;
        try {
          const bytes = new Uint8Array(await f.arrayBuffer());
          const mime = sniffWechatImageMime(bytes);
          if (!mime) throw new Error();
          (await createImageBitmap(f)).close();
          next.set(slot.src, { ...slot, fileName: f.name, bytes, mime });
          draw();
        } catch { new Notice('无法读取图片，请选择有效的 JPG、PNG、GIF 或 WebP。'); }
      };
      button(actions, '替换', () => file.click());
      if (/^image\/(jpeg|png)$/.test(a.mime)) button(actions, '压缩', async () => {
        root.inert = true;
        try {
          const result = await compress(a);
          if (a === result) new Notice('原图更小，已保留。');
          else next.set(slot.src, result);
          draw();
        }
        finally { root.inert = false; }
      });
    });
  };
  button(controls, '应用图片调整', () => { apply(next); modal.close(); }, true);
  if (slots.length > 1) button(controls, '批量压缩', async () => {
    let changed = 0, failed = 0;
    list.inert = controls.inert = true;
    try {
      for (let i = 0; i < slots.length && !closed; i++) {
        const a = get(i);
        if (a.mime !== 'image/jpeg' && a.mime !== 'image/png') continue;
        status.setText('正在压缩 ' + (i + 1) + ' / ' + slots.length + ' · 关闭窗口可取消');
        try {
          const result = await compress(a);
          if (result !== a) { next.set(slots[i].src, result); changed++; }
        } catch { failed++; }
      }
      if (!closed) {
        draw();
        new Notice('已压缩 ' + changed + ' 张，跳过 ' + (slots.length - changed - failed) + ' 张，失败 ' + failed + ' 张。点击「应用图片调整」生效。');
      }
    } finally { list.inert = controls.inert = false; }
  });
  button(controls, '全部还原', () => { next.clear(); draw(); });
  draw();
  modal.open();
}

export function cropCover(app: App, asset: Asset, note: Resolved, apply: (a: Asset) => void) {
  const { modal, root } = dialog(app, '裁切封面');
  root.createDiv({ text: '拖动画面调整位置，滑块控制缩放。导出静态 JPG，仅替换工作台临时封面。' });
  const canvas = root.createEl('canvas', { cls: 'gd-crop' });
  canvas.width = 2000;
  canvas.height = 800;
  const ctx = canvas.getContext('2d')!;
  const image = new Image();
  const url = bytesToBlobUrl(asset.bytes, asset.mime);
  modal.onClose = () => URL.revokeObjectURL(url);
  const zoom = root.createEl('input', { type: 'range', attr: { min: '1', max: '4', step: '0.01', 'aria-label': '缩放' } });
  zoom.value = '1';
  let x = 0, y = 0;
  const draw = () => {
    if (!image.naturalWidth) return;
    const scale = Math.max(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight) * Number(zoom.value);
    const width = image.naturalWidth * scale, height = image.naturalHeight * scale;
    const dx = (width - canvas.width) / 2, dy = (height - canvas.height) / 2;
    x = Math.max(-dx, Math.min(dx, x));
    y = Math.max(-dy, Math.min(dy, y));
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, x - dx, y - dy, width, height);
  };
  canvas.onpointerdown = e => canvas.setPointerCapture(e.pointerId);
  canvas.onpointermove = e => {
    if (!canvas.hasPointerCapture(e.pointerId)) return;
    x += e.movementX * canvas.width / canvas.clientWidth;
    y += e.movementY * canvas.height / canvas.clientHeight;
    draw();
  };
  zoom.oninput = draw;
  const actions = root.createDiv('gd-actions');
  const reset = () => { x = y = 0; zoom.value = '1'; draw(); };
  button(actions, 'X · 5∶2', () => { canvas.height = 800; reset(); });
  button(actions, '公众号 · 2.35∶1', () => { canvas.height = 851; reset(); });
  button(actions, '重置', reset);
  const confirm = button(actions, '应用裁切', async () => {
    const bytes = await encode(canvas, 'image/jpeg', 0.94);
    apply(makeCoverAsset(bytes, 'image/jpeg', 'crop.jpg', new Set(note.assets.map(a => a.fileName))));
    modal.close();
  }, true);
  confirm.disabled = true;
  image.onload = () => { confirm.disabled = false; draw(); };
  image.onerror = () => new Notice('封面无法解码，请重新选图。');
  image.src = url;
  modal.open();
}
