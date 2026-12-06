import { Modal, type App } from 'obsidian';
import type { WechatClient, WechatMaterial } from './wechat-api.js';

export class WechatMaterialModal extends Modal {
  private closed = false;
  private loading = false;
  private offset = 0;
  private readonly count = 12;

  constructor(
    app: App,
    private readonly client: WechatClient,
    private readonly choose: (material: WechatMaterial) => void,
  ) {
    super(app);
  }

  onOpen(): void {
    this.setTitle('从公众号素材库选封面');
    void this.load(0);
  }

  onClose(): void {
    this.closed = true;
    this.contentEl.empty();
  }

  private async load(offset: number): Promise<void> {
    if (this.loading || this.closed) return;
    this.loading = true;
    this.contentEl.empty();
    const status = this.contentEl.createDiv({ text: '正在读取永久图片素材…', attr: { role: 'status' } });
    try {
      const page = await this.client.listImageMaterials(offset, this.count);
      if (this.closed) return;
      this.offset = offset;
      status.setText(page.total ? `共 ${page.total} 张图片` : '这个公众号的永久图片素材库是空的。');
      const grid = this.contentEl.createDiv({ cls: 'kx-material-grid' });
      for (const item of page.items) {
        const button = grid.createEl('button', { cls: 'kx-material-item', attr: { title: item.name } });
        if (item.url) {
          const thumb = button.createEl('img', {
            attr: { src: item.url, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' },
          });
          thumb.onerror = () => thumb.remove();
        }
        button.createSpan({ text: item.name });
        button.onclick = () => {
          if (this.closed) return;
          this.close();
          this.choose(item);
        };
      }
      if (this.offset > 0 || (page.next > offset && page.next < page.total)) {
        const nav = this.contentEl.createDiv({ cls: 'kx-material-nav' });
        const back = nav.createEl('button', { text: '上一页' });
        back.disabled = this.offset === 0;
        back.onclick = () => void this.load(Math.max(0, this.offset - this.count));
        const next = nav.createEl('button', { text: '下一页' });
        next.disabled = page.next <= offset || page.next >= page.total;
        next.onclick = () => void this.load(page.next);
      }
    } catch (error) {
      if (this.closed) return;
      status.setText(error instanceof Error ? error.message : '读取素材失败。');
      this.contentEl.createEl('button', { text: '重试' }).onclick = () => void this.load(offset);
    } finally {
      this.loading = false;
    }
  }
}
