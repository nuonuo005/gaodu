import type { DraftBundle, HttpRelayClient } from '@kaitox/relay-protocol';
import { uploadDraft, type UploadResult } from './uploader.js';

export interface RelayUploadFlowOptions {
  id: string;
  client: HttpRelayClient;
  onBundle?: (bundle: DraftBundle) => void;
  onProgress?: (message: string) => void;
  reviewed?: boolean;
}

export function uploadErrorMessage(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).split('\n')[0].replace(/https?:\/\/\S+/g, '').slice(0, 240);
}

const uncertain = '建稿结果待核实。请先查看 X 文章列表，确认没有这篇草稿后再手动重试。';
const coverPending = '正文已保存，请在 X 编辑器核对封面。';
export class ReviewRequired extends Error {}

export async function runRelayUploadFlow(options: RelayUploadFlowOptions): Promise<UploadResult> {
  const { id, client, onProgress, onBundle, reviewed } = options;
  return navigator.locks.request('gaodu-x-' + id, { ifAvailable: true }, async lock => {
    if (!lock) throw new Error('其他标签页正在处理这篇文章，请稍后刷新。');
    onProgress?.('正在核对本地队列…');
    const bundle = await client.getDraft(id);
    onBundle?.(bundle);
    const key = 'gaodu-receipt:' + id + ':' + bundle.createdAt;
    const saved = (await chrome.storage.local.get(key))[key] as { restId: string; warning?: string } | undefined;
    const finish = async (restId: string, warning?: string): Promise<UploadResult> => {
      onProgress?.('正在同步草稿回执…');
      await chrome.storage.local.set({ [key]: { restId, warning } }).catch(() => {});
      try {
        await client.ack(id, { status: 'done', restId, error: warning ?? '' });
        await chrome.storage.local.remove(key).catch(() => {});
      } catch {
        warning = [warning, 'X 已建稿，本地回执未同步。请在原队列记录中同步，勿重新入队。'].filter(Boolean).join(' ');
      }
      return { restId, skippedImages: [], warning };
    };
    if (bundle.status === 'done') {
      await chrome.storage.local.remove(key).catch(() => {});
      return { restId: bundle.restId, skippedImages: [], warning: bundle.error || undefined };
    }
    if (bundle.restId || saved) return finish(bundle.restId || saved!.restId, saved?.warning ?? (saved ? undefined : bundle.error));
    if (!reviewed && (bundle.status === 'uploading' || bundle.error === uncertain)) throw new ReviewRequired(uncertain);

    await client.ack(id, { status: 'uploading', error: '' });
    let creating = false;
    let created: string | undefined;
    try {
      const result = await uploadDraft(bundle, client, msg => onProgress?.(msg), async () => {
        await client.ack(id, { status: 'uploading', error: uncertain });
        creating = true;
      }, async restId => {
        created = restId;
        const warning = bundle.cover ? coverPending : '';
        await chrome.storage.local.set({ [key]: { restId, warning } }).catch(() => {});
        await client.ack(id, { status: 'uploading', restId, error: warning }).catch(() => {});
      });
      if (!result.restId) throw new ReviewRequired(uncertain);
      return finish(result.restId, result.warning);
    } catch (err) {
      if (created) return finish(created, bundle.cover ? coverPending : undefined);
      const message = creating ? uncertain : uploadErrorMessage(err);
      await client.ack(id, { status: 'failed', error: message }).catch(() => {});
      throw creating ? new ReviewRequired(message) : new Error(message);
    }
  });
}
