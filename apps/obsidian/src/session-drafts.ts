import type { DraftAssetInput } from '@kaitox/relay-protocol';
import type { WechatLayout } from './wechat-layout.js';

export interface SessionDraft {
  source: string;
  layout: WechatLayout;
  body?: string;
  polished?: string;
  headline?: { title: string; digest: string };
  cover?: DraftAssetInput | null;
  edits: Map<string, DraftAssetInput>;
  undo: WechatLayout[];
  redo: WechatLayout[];
}

// Scope to one workbench. Never serialize images to the vault or plugin settings.
export class SessionDrafts<Key> {
  private entries = new Map<Key, { draft: SessionDraft; bytes: number }>();
  constructor(private limit = 5, private budget = 48 * 1024 * 1024) {}

  save(key: Key, draft: SessionDraft): boolean {
    const images = new Set(Array.from(draft.edits.values(), a => a.bytes));
    if (draft.cover) images.add(draft.cover.bytes);
    let bytes = 2 * (draft.source.length + (draft.body?.length ?? 0) + (draft.polished?.length ?? 0));
    for (const image of images) bytes += image.byteLength;
    this.entries.delete(key);
    if (bytes > this.budget) return false;
    this.entries.set(key, { draft, bytes });
    let total = 0;
    for (const entry of this.entries.values()) total += entry.bytes;
    for (const [old, entry] of this.entries) {
      if (this.entries.size <= this.limit && total <= this.budget) break;
      total -= entry.bytes;
      this.entries.delete(old);
    }
    return true;
  }

  take(key: Key, source: string) {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    return entry.draft.source === source ? entry.draft : null;
  }

  has(key: Key) { return this.entries.has(key); }
  clear() { this.entries.clear(); }
}
