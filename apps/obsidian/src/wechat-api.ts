// WeChat Official Account draft API. The transport is injected by the Obsidian host.
import type { DraftAssetInput } from '@kaitox/relay-protocol';

const API = 'https://api.weixin.qq.com/cgi-bin/';

export class TunnelError extends Error {}

interface WechatRequest {
  url: string;
  method: 'GET' | 'POST';
  contentType?: string;
  body?: string | ArrayBuffer;
}

interface WechatResponse {
  status: number;
  json: unknown;
}

export type WechatTransport = (request: WechatRequest) => Promise<WechatResponse>;

export interface WechatArticle {
  title: string;
  content: string;
  thumb_media_id: string;
  author?: string;
  digest?: string;
}

export interface WechatMaterial {
  mediaId: string;
  name: string;
  url?: string;
}

function wechatImageUrl(value: unknown): string | undefined {
  try {
    const url = new URL(nonempty(value) ?? '');
    if (!['http:', 'https:'].includes(url.protocol) ||
        !/(^|\.)(qpic|qlogo)\.cn$/i.test(url.hostname) || url.username || url.password || url.port) return undefined;
    url.protocol = 'https:';
    return url.href;
  } catch {
    return undefined;
  }
}

const ERROR_MESSAGES: Record<number, string> = {
  40001: '凭证或访问令牌无效，请检查 AppID 与 AppSecret',
  40004: '不合法的媒体文件类型，请使用 JPG 或 PNG 图片',
  40005: '微信拒绝了该图片格式（正文图片仅支持标准 JPG/PNG，且文件名不能异常）',
  40006: '图片体积超过微信限制（正文 ≤ 1MB，封面 ≤ 2MB）',
  40007: '微信找不到该素材或草稿，请到公众号后台检查',
  40009: '图片尺寸不符合微信要求',
  40013: 'AppID 无效，请检查账号配置',
  40014: '微信访问令牌无效，请重试',
  40125: 'AppSecret 无效，请检查账号配置',
  40164: '当前网络的公网出口 IP 不在公众号白名单',
  41001: '缺少微信访问令牌，请检查账号配置',
  42001: '微信访问令牌已过期，请重试',
  45009: '微信接口调用次数已达上限',
  45065: '微信找不到该草稿，请到公众号后台检查',
  48001: '该公众号未获授权调用此接口，请在微信后台检查接口权限',
};

function extractRejectedIp(errmsg: unknown): string | undefined {
  if (typeof errmsg !== 'string') return undefined;
  const match = /\binvalid ip\s+([0-9a-f.:]+)/i.exec(errmsg);
  return match?.[1];
}

export class WechatApiError extends Error {
  readonly rejectedIp?: string;

  constructor(readonly code: number, operation: string, errmsg?: unknown) {
    const ip = code === 40164 ? extractRejectedIp(errmsg) : undefined;
    const detail = ERROR_MESSAGES[code]
      ? `：${ERROR_MESSAGES[code]}${ip ? `（微信检测到的出口 IP：${ip}）` : ''}`
      : '，请在微信后台检查接口状态。';
    super(`${operation}失败（${code}）${detail}`);
    this.rejectedIp = ip;
  }
}

function nonempty(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim() || undefined : undefined;
}

export class WechatClient {
  private token?: { value: string; expiresAt: number };
  private tokenRequest?: Promise<string>;

  constructor(
    private readonly appId: string,
    private readonly appSecret: string,
    private readonly transport: WechatTransport,
  ) {}

  private async request(
    endpoint: string,
    operation: string,
    body?: string | ArrayBuffer,
    contentType?: string,
  ): Promise<Record<string, unknown>> {
    let response: WechatResponse;
    try {
      response = await this.transport({
        url: API + endpoint,
        method: body === undefined ? 'GET' : 'POST',
        body,
        contentType: body === undefined ? undefined : contentType ?? 'application/json',
      });
    } catch (error) {
      if (error instanceof TunnelError) throw error;
      // The original request or error may contain credentials. Never show it in the UI.
      throw new Error(`${operation}未收到微信响应，请检查网络。`);
    }
    const result = response.json;
    if (typeof result !== 'object' || result === null || Array.isArray(result)) {
      throw new Error(`${operation}收到无法识别的微信响应（HTTP ${response.status}）。`);
    }
    const data = result as Record<string, unknown>;
    if (typeof data.errcode === 'number' && data.errcode !== 0) {
      throw new WechatApiError(data.errcode, operation, data.errmsg);
    }
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`${operation}请求异常（HTTP ${response.status}）。`);
    }
    return data;
  }

  private async accessToken(): Promise<string> {
    if (this.token && Date.now() < this.token.expiresAt) return this.token.value;
    this.tokenRequest ??= this.request('stable_token', '获取微信访问令牌', JSON.stringify({
      grant_type: 'client_credential',
      appid: this.appId,
      secret: this.appSecret,
      force_refresh: false,
    })).then((data) => {
      const value = nonempty(data.access_token);
      if (!value) throw new Error('微信未返回访问令牌。');
      const ttl = typeof data.expires_in === 'number' ? data.expires_in : 0;
      this.token = { value, expiresAt: Date.now() + Math.max(0, ttl - 60) * 1000 };
      return value;
    }).finally(() => { this.tokenRequest = undefined; });
    return this.tokenRequest;
  }

  private async call(
    route: string,
    operation: string,
    body?: string | ArrayBuffer,
    contentType?: string,
    query = '',
    beforeRequest?: () => Promise<void>,
  ): Promise<Record<string, unknown>> {
    const token = await this.accessToken();
    await beforeRequest?.();
    try {
      return await this.request(`${route}?access_token=${encodeURIComponent(token)}${query}`, operation, body, contentType);
    } catch (error) {
      if (error instanceof WechatApiError && [40001, 40014, 42001].includes(error.code)) {
        this.token = undefined;
      }
      throw error;
    }
  }

  async draftCount(): Promise<number> {
    const data = await this.call('draft/count', '检查草稿箱权限');
    if (typeof data.total_count !== 'number') throw new Error('微信未返回草稿数量。');
    return data.total_count;
  }

  async listImageMaterials(offset = 0, count = 12): Promise<{
    items: WechatMaterial[];
    total: number;
    next: number;
  }> {
    const data = await this.call('material/batchget_material', '读取公众号素材库',
      JSON.stringify({ type: 'image', offset, count }));
    if (data.total_count === 0 && data.item === undefined) return { items: [], total: 0, next: offset };
    if (!Array.isArray(data.item) || typeof data.total_count !== 'number') {
      throw new Error('微信未返回可读取的素材列表。');
    }
    const items: WechatMaterial[] = [];
    for (const value of data.item) {
      if (typeof value !== 'object' || !value) continue;
      const item = value as Record<string, unknown>;
      const mediaId = nonempty(item.media_id);
      if (mediaId) items.push({
        mediaId, name: nonempty(item.name) ?? '未命名图片', url: wechatImageUrl(item.url),
      });
    }
    return { items, total: data.total_count, next: offset + data.item.length };
  }

  private async upload(asset: DraftAssetInput, cover: boolean): Promise<Record<string, unknown>> {
    const form = new FormData();
    const bytes = new Uint8Array(asset.bytes);
    const ext = asset.mime === 'image/jpeg' ? 'jpg' : asset.mime === 'image/gif' ? 'gif' : 'png';
    // WeChat's multipart parser rejects non-ASCII/space filenames with errcode 40005.
    const safeName = /^[a-zA-Z0-9._-]+\.(png|jpe?g|gif)$/i.test(asset.fileName)
      ? asset.fileName
      : `${cover ? 'cover' : 'image'}.${ext}`;
    form.append('media', new Blob([bytes], { type: asset.mime }), safeName);
    const encoded = new Response(form);
    return this.call(
      cover ? 'material/add_material' : 'media/uploadimg',
      cover ? '上传封面' : '上传正文图片',
      await encoded.arrayBuffer(),
      encoded.headers.get('content-type') ?? undefined,
      cover ? '&type=image' : '',
    );
  }

  async uploadCover(asset: DraftAssetInput): Promise<string> {
    const mediaId = nonempty((await this.upload(asset, true)).media_id);
    if (!mediaId) throw new Error('微信没有返回封面素材 ID。');
    return mediaId;
  }

  async uploadImage(asset: DraftAssetInput): Promise<string> {
    const url = wechatImageUrl((await this.upload(asset, false)).url);
    if (!url) throw new Error('微信没有返回有效的正文图片地址。');
    return url;
  }

  async createDraft(article: WechatArticle, beforeRequest: () => Promise<void>): Promise<string> {
    const data = await this.call('draft/add', '新建草稿', JSON.stringify({ articles: [article] }), undefined, '', beforeRequest);
    const mediaId = nonempty(data.media_id);
    if (!mediaId) throw new Error('微信没有返回草稿 ID。');
    return mediaId;
  }

  async updateDraft(mediaId: string, article: WechatArticle): Promise<void> {
    const data = await this.call('draft/update', '更新草稿',
      JSON.stringify({ media_id: mediaId, index: 0, articles: article }));
    if (data.errcode !== 0) throw new Error('微信没有确认草稿更新成功。');
  }
}
