import type { DraftAssetInput } from '@kaitox/relay-protocol';
import { WechatApiError, type WechatArticle, type WechatClient } from './wechat-api.js';
import { renderWechatArticle } from './wechat-render.js';
import type { WechatLayout } from './wechat-layout.js';
import { prepareWechatImage } from './wechat-media.js';

// API workflow reference: DavidLam's MIT-licensed obsidian-wechat-converter,
// services/wechat-api.js and services/wechat-sync.js. This implementation uses Kaitox assets.
export type WechatDraftBinding = { mediaId: string } | { creating: true };

export interface WechatDraftInput {
  body: string;
  title: string;
  originalTitle: string;
  assets: DraftAssetInput[];
  cover?: DraftAssetInput;
  coverMediaId?: string;
  author?: string;
  digest?: string;
  layout?: WechatLayout;
}

export const UNKNOWN_DRAFT_MESSAGE =
  '上次创建结果未确认。请先到公众号草稿箱核对。若后台没有这篇草稿，可以清除此次记录后再发送。';

export function wechatDraftKey(appId: string, notePath: string): string {
  return JSON.stringify([appId, notePath]);
}

type DraftApi = Pick<WechatClient, 'uploadImage' | 'uploadCover' | 'createDraft' | 'updateDraft'>;

export async function sendWechatDraft(
  api: DraftApi,
  input: WechatDraftInput,
  binding: WechatDraftBinding | undefined,
  saveBinding: (binding: WechatDraftBinding | undefined) => Promise<void>,
  progress: (stage: string) => void,
): Promise<{ mediaId: string; updated: boolean }> {
  if (binding && 'creating' in binding) throw new Error(UNKNOWN_DRAFT_MESSAGE);
  const title = input.title.trim();
  if (!title || Array.from(title).length > 64) throw new Error('请填写 1 到 64 字的标题。');
  if (!input.body.trim()) throw new Error('请先填写正文。');
  const coverMediaId = input.coverMediaId?.trim();
  if (!coverMediaId && !input.cover) throw new Error('请选择公众号封面。');

  const assets = new Map(input.assets.map((asset) => [asset.src, asset]));
  const referenced = new Map<string, DraftAssetInput>();
  const prepared = renderWechatArticle(input.body, input.originalTitle, (source) => {
    const asset = assets.get(source);
    if (!asset) return undefined;
    referenced.set(source, asset);
    return 'https://mmbiz.qpic.cn/placeholder';
  }, input.layout);
  if (!prepared.hasContent) throw new Error('请先填写正文。');
  if (prepared.missingImages.length) {
    throw new Error(`找不到正文图片：${prepared.missingImages.join('、')}`);
  }

  progress('正在检查图片和封面…');
  const cover = !coverMediaId && input.cover ? await prepareWechatImage(input.cover, true) : undefined;
  for (const [source, asset] of referenced) {
    referenced.set(source, await prepareWechatImage(asset, false));
  }
  const urls = new Map<string, string>();
  for (const [source, asset] of referenced) {
    progress(`正在上传正文图片 ${urls.size + 1}/${referenced.size}…`);
    try {
      urls.set(source, await api.uploadImage(asset));
    } catch (error) {
      if (asset.mime === 'image/gif' && error instanceof WechatApiError && [40004, 40005, 40006, 45001].includes(error.code)) {
        throw new Error(`微信接口拒绝了 GIF「${asset.fileName}」。可改用静态图片，或在公众号后台手动添加动图。`);
      }
      throw error;
    }
  }
  if (cover) progress('正在上传封面…');
  const article: WechatArticle = {
    title,
    content: renderWechatArticle(input.body, input.originalTitle, (source) => urls.get(source), input.layout).html,
    thumb_media_id: cover ? await api.uploadCover(cover) : coverMediaId!,
    author: input.author?.trim() || undefined,
    digest: input.digest?.trim() || undefined,
  };
  if (binding && 'mediaId' in binding) {
    progress('正在更新公众号草稿…');
    await api.updateDraft(binding.mediaId, article);
    return { mediaId: binding.mediaId, updated: true };
  }

  progress('正在创建公众号草稿…');
  let started = false;
  let mediaId: string;
  try {
    mediaId = await api.createDraft(article, async () => {
      await saveBinding({ creating: true });
      started = true;
    });
  } catch (error) {
    if (started) {
      if (!(error instanceof WechatApiError) || error.code === -1) throw new Error(UNKNOWN_DRAFT_MESSAGE);
      await saveBinding(undefined);
    }
    throw error;
  }
  try {
    await saveBinding({ mediaId });
  } catch {
    throw new Error(`公众号草稿已创建，但本机关联保存失败。草稿 ID：${mediaId}。请先到公众号后台核对。`);
  }
  return { mediaId, updated: false };
}
