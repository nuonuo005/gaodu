import { Modal, Notice, Setting, type App } from 'obsidian';
import type KaitoxPlugin from './main.js';
import type { Resolved } from './resolve.js';
import type { DraftAssetInput } from '@kaitox/relay-protocol';
import { UNKNOWN_DRAFT_MESSAGE } from './wechat-drafts.js';
import type { WechatLayout } from './wechat-layout.js';
import { WechatApiError, type WechatMaterial } from './wechat-api.js';
import { WechatMaterialModal } from './wechat-material-modal.js';
import { canUseWechatImage, generateDefaultWechatCover } from './wechat-media.js';

const WECHAT_HOME = 'https://mp.weixin.qq.com/';

export class WechatModal extends Modal {
  private titleValue: string;
  private author: string;
  private digest: string;
  private resetting = false;
  private busy = false;
  private closed = false;
  private coverMaterial?: WechatMaterial;
  private bodyCover?: DraftAssetInput;

  constructor(
    app: App,
    private readonly plugin: KaitoxPlugin,
    private readonly appId: string,
    private readonly notePath: string,
    private readonly note: Resolved,
    private readonly cover: DraftAssetInput | undefined,
    private readonly layout: WechatLayout,
    headline?: { title: string; digest: string },
  ) {
    super(app);
    this.titleValue = headline?.title ?? note.title;
    this.author = note.author ?? '';
    this.digest = headline?.digest ?? note.digest ?? '';
  }

  onOpen(): void {
    this.render();
  }

  onClose(): void {
    this.closed = true;
    this.contentEl.empty();
  }

  private render(): void {
    const { contentEl } = this;
    contentEl.empty();
    const binding = this.plugin.getWechatDraftBinding(this.appId, this.notePath);
    const unknown = !!binding && 'creating' in binding;
    this.setTitle(binding && !unknown ? '更新公众号草稿' : '发送到公众号草稿箱');
    contentEl.createEl('p', {
      text: this.appId ? `目标公众号 ${this.appId}` : '请先在插件设置中配置公众号。',
    });
    contentEl.createEl('p', { text: `当前笔记 ${this.notePath}` });

    if (this.resetting) {
      contentEl.createEl('p', {
        text: '清除本机关联后，下次发送会新建草稿。请先到公众号后台确认是否已有这篇草稿。',
      });
      this.addWechatLink();
      const actions = new Setting(contentEl);
      actions.addButton((button) => button.setButtonText('返回').onClick(() => {
        this.resetting = false;
        this.render();
      }));
      actions.addButton((button) => button.setButtonText('清除本机关联').setWarning().onClick(async () => {
        if (this.busy) return;
        this.busy = true;
        button.setDisabled(true);
        try {
          await this.plugin.clearWechatDraftBinding(this.appId, this.notePath);
          this.resetting = false;
          this.render();
        } catch (error) {
          new Notice(error instanceof Error ? error.message : '清除本机关联失败。');
        } finally {
          this.busy = false;
          button.setDisabled(false);
        }
      }));
      return;
    }

    const firstBodyImage = this.note.assets.find(canUseWechatImage);

    if (unknown) {
      contentEl.createEl('p', {
        text: UNKNOWN_DRAFT_MESSAGE,
      });
      this.addWechatLink();
    } else {
      new Setting(contentEl).setName('标题')
        .addText((field) => field.setValue(this.titleValue).onChange((value) => { this.titleValue = value; }));
      new Setting(contentEl).setName('作者').addText((field) =>
        field.setValue(this.author).onChange((value) => { this.author = value; }));
      new Setting(contentEl).setName('摘要').addTextArea((field) =>
        field.setValue(this.digest).onChange((value) => { this.digest = value; }));

      const material = this.coverMaterial;
      const effectiveLocal = this.bodyCover ?? this.cover;
      const coverDesc = material
        ? `公众号素材库 · ${material.name}`
        : effectiveLocal
          ? `${this.bodyCover ? '正文首图' : '本地封面'} · ${effectiveLocal.fileName}`
          : '未选封面：可直接发送，插件会自动生成简约标题默认封面（微信草稿接口要求必填封面，后续可在公众号后台更换）。';

      const coverSetting = new Setting(contentEl).setName('封面').setDesc(coverDesc);
      if (material?.url) {
        const preview = contentEl.createEl('img', {
          cls: 'kx-material-selected',
          attr: { src: material.url, alt: material.name, referrerpolicy: 'no-referrer' },
        });
        preview.onerror = () => preview.remove();
      }
      coverSetting.addButton((button) => button.setButtonText('从素材库选择').setDisabled(!this.appId)
        .onClick(() => {
          if (this.busy) return;
          try {
            new WechatMaterialModal(this.app, this.plugin.makeWechatClient(this.appId), (choice) => {
              if (this.closed || this.busy) return;
              this.coverMaterial = choice;
              this.bodyCover = undefined;
              this.render();
            }).open();
          } catch (error) {
            new Notice(error instanceof Error ? error.message : '暂时无法打开素材库。');
          }
        }));
      if (!material && !effectiveLocal && firstBodyImage) {
        coverSetting.addButton((button) => button.setButtonText('用正文首图').onClick(() => {
          if (this.busy) return;
          this.bodyCover = firstBodyImage;
          this.render();
        }));
      }
      if (material || this.bodyCover) {
        coverSetting.addButton((button) => button.setButtonText('恢复默认封面').onClick(() => {
          if (this.busy) return;
          this.coverMaterial = undefined;
          this.bodyCover = undefined;
          this.render();
        }));
      }
      if (binding) {
        contentEl.createEl('p', { text: '更新会用当前笔记的内容替换已关联的公众号草稿。' });
      }
    }

    const status = contentEl.createDiv({ cls: 'kx-wechat-modal-status', attr: { role: 'status' } });
    const actions = new Setting(contentEl);
    actions.addButton((button) => button.setButtonText('关闭').onClick(() => this.close()));
    if (binding) {
      actions.addButton((button) => button.setButtonText(unknown ? '清除未确认记录' : '解除本机关联')
        .onClick(() => {
          if (this.busy) return;
          this.resetting = true;
          this.render();
        }));
    }
    if (!unknown) {
      actions.addButton((button) => button.setButtonText(binding ? '更新草稿' : '发送草稿').setCta()
        .setDisabled(!this.appId)
        .onClick(async () => {
          if (this.busy) return;
          if (this.plugin.getWechatDraftBinding(this.appId, this.notePath) !== binding) {
            this.render();
            new Notice('草稿关联已变化，请确认当前操作后再发送。');
            return;
          }
          this.busy = true;
          button.setDisabled(true);
          status.empty();
          status.setText('准备发送…');
          try {
            let finalCover = this.bodyCover ?? this.cover;
            if (!this.coverMaterial && !finalCover) {
              status.setText('未选封面，正在自动生成默认封面…');
              finalCover = await generateDefaultWechatCover(this.titleValue, this.layout.theme);
            }
            const result = await this.plugin.pushWechatDraft(this.appId, this.notePath, {
              body: this.note.body,
              title: this.titleValue,
              originalTitle: this.note.title,
              assets: this.note.assets,
              cover: finalCover,
              coverMediaId: this.coverMaterial?.mediaId,
              author: this.author,
              digest: this.digest,
              layout: this.layout,
            }, (stage) => status.setText(stage));
            new Notice(result.updated ? '已更新公众号草稿。' : '已发送到公众号草稿箱。');
            if (status.isConnected) {
              status.setText(result.updated ? '已更新公众号草稿。' : '已发送到公众号草稿箱。');
              button.buttonEl.remove();
              this.addWechatLink();
            }
          } catch (error) {
            const message = error instanceof Error ? error.message : '同步公众号草稿失败。';
            const current = this.plugin.getWechatDraftBinding(this.appId, this.notePath);
            if (!status.isConnected) {
              new Notice(message, 10000);
            } else if (current && 'creating' in current) {
              this.render();
              if (message !== UNKNOWN_DRAFT_MESSAGE) this.contentEl.createEl('p', { text: message });
            } else {
              status.empty();
              status.createSpan({ text: message });
              if (error instanceof WechatApiError && error.rejectedIp) {
                const copyBtn = status.createEl('button', {
                  cls: 'kx-inline-copy-btn',
                  text: `复制 IP (${error.rejectedIp})`,
                  attr: { type: 'button' },
                });
                copyBtn.onclick = () => {
                  void navigator.clipboard?.writeText(error.rejectedIp!);
                  new Notice(`已复制出口 IP：${error.rejectedIp}`);
                };
              }
              button.setDisabled(false);
            }
          } finally {
            this.busy = false;
          }
        }));
    }
  }

  private addWechatLink(): void {
    this.contentEl.createDiv().createEl('a', {
      text: '打开微信公众平台',
      href: WECHAT_HOME,
      attr: { target: '_blank', rel: 'noopener noreferrer' },
    });
  }
}
