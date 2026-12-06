import type { DraftAssetInput } from '@kaitox/relay-protocol';
import { WECHAT_THEMES, type WechatTheme } from './wechat-layout.js';

export function canUseWechatImage(asset: DraftAssetInput | undefined): asset is DraftAssetInput {
  return !!asset && /^image\/(png|jpeg|webp|gif)$/i.test(asset.mime) && asset.bytes.byteLength > 0;
}

export function sniffWechatImageMime(bytes: Uint8Array): 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' | undefined {
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return 'image/gif';
  }
  if (bytes.length >= 12 &&
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return 'image/webp';
  }
  return undefined;
}

function isAnimatedWebp(bytes: Uint8Array): boolean {
  return bytes.length >= 21 && bytes[12] === 86 && bytes[13] === 80 &&
    bytes[14] === 56 && bytes[15] === 88 && (bytes[20] & 2) !== 0;
}

function mimeExt(mime: string): string {
  if (mime === 'image/jpeg') return 'jpg';
  if (mime === 'image/gif') return 'gif';
  return 'png';
}

function withMatchingExt(fileName: string, mime: string): string {
  const ext = mimeExt(mime);
  const stem = fileName.replace(/\.[^.]+$/, '') || 'image';
  return `${stem}.${ext}`;
}

export async function prepareWechatImage(asset: DraftAssetInput, cover: boolean): Promise<DraftAssetInput> {
  const label = `${cover ? '封面' : '正文图片'}「${asset.fileName}」`;
  if (!canUseWechatImage(asset)) throw new Error(`${label}请使用 PNG、JPEG、静态 WebP 或 GIF。`);
  const maxBytes = (cover ? 2 : 1) * 1024 * 1024;
  const declaredMime = asset.mime.toLowerCase();
  const actualMime = sniffWechatImageMime(asset.bytes);
  const effectiveMime = actualMime ?? declaredMime;

  if (effectiveMime === 'image/gif') {
    if (asset.bytes.length > maxBytes) {
      throw new Error(`${label}超过 ${cover ? '2' : '1'} MB，请先压缩 GIF 以保留动画。`);
    }
    if (declaredMime !== 'image/gif') {
      return { ...asset, mime: 'image/gif', fileName: withMatchingExt(asset.fileName, 'image/gif') };
    }
    return asset;
  }

  // Only pass through directly when actual bytes are verified JPG/PNG (not disguised WebP/AVIF) and within size limit.
  const canPassThrough = (effectiveMime === 'image/png' || effectiveMime === 'image/jpeg') &&
    asset.bytes.length <= maxBytes &&
    (actualMime !== undefined || typeof document === 'undefined');
  if (canPassThrough) {
    if (effectiveMime !== declaredMime) {
      return { ...asset, mime: effectiveMime, fileName: withMatchingExt(asset.fileName, effectiveMime) };
    }
    return asset;
  }

  if (effectiveMime === 'image/webp' && isAnimatedWebp(asset.bytes)) {
    throw new Error(`${label}是动态 WebP，请先转换为静态图片。`);
  }

  const outputMime = effectiveMime === 'image/jpeg' ? 'image/jpeg' : 'image/png';
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(new Blob([new Uint8Array(asset.bytes)], { type: effectiveMime }));
    let scale = Math.min(1, 2200 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    for (let attempt = 0; attempt < 7; attempt++, scale *= 0.72) {
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d');
      if (!context) break;
      if (outputMime === 'image/jpeg') {
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, canvas.width, canvas.height);
      }
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const encodedMime = attempt >= 4 ? 'image/jpeg' : outputMime;
      const output = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, encodedMime, 0.86));
      if (output?.size && output.size <= maxBytes) {
        return {
          ...asset,
          mime: encodedMime,
          fileName: withMatchingExt(asset.fileName, encodedMime),
          bytes: new Uint8Array(await output.arrayBuffer()),
        };
      }
    }
  } catch {
    throw new Error(`${label}无法读取或转换，请检查原图文件。`);
  } finally {
    bitmap?.close();
  }
  throw new Error(`${label}无法压缩到 ${cover ? '2' : '1'} MB 以内，请缩小图片后重试。`);
}

/**
 * WeChat's draft/add API requires a non-empty thumb_media_id. When a user sends a
 * pure-text article without picking a cover, synthesize a clean 2.35:1 title cover.
 */
export async function generateDefaultWechatCover(title: string, theme: WechatTheme): Promise<DraftAssetInput> {
  const palette = WECHAT_THEMES[theme] ?? WECHAT_THEMES.classic;
  const width = 900;
  const height = 383;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法生成默认封面，请手动选择封面图片。');

  const bg = 'background' in palette ? palette.background : palette.tint;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Subtle editorial paper card frame
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(36, 32, width - 72, height - 64);
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 2;
  ctx.strokeRect(36, 32, width - 72, height - 64);

  // Top accent bar
  ctx.fillStyle = palette.accent;
  ctx.fillRect(36, 32, width - 72, 8);

  // Centered title wrapped neatly into max 2 lines (keeps 1:1 feed crop centered!)
  const cleanTitle = (title.trim() || '公众号文章').slice(0, 36);
  ctx.fillStyle = palette.ink;
  ctx.font = '700 40px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const maxWidth = width - 168;
  const lines: string[] = [];
  let line = '';
  for (const ch of Array.from(cleanTitle)) {
    const next = line + ch;
    if (ctx.measureText(next).width > maxWidth && line) {
      lines.push(line);
      line = ch;
      if (lines.length === 2) break;
    } else {
      line = next;
    }
  }
  if (line && lines.length < 2) lines.push(line);
  if (lines.length === 2 && cleanTitle.length > lines.join('').length) {
    lines[1] = lines[1].slice(0, -1) + '…';
  }
  const startY = lines.length === 1 ? height / 2 + 4 : height / 2 - 22;
  lines.forEach((text, i) => ctx.fillText(text, width / 2, startY + i * 54));

  // Accent rule under title
  ctx.fillStyle = palette.line;
  ctx.fillRect(width / 2 - 36, height - 80, 72, 4);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('无法生成默认封面，请手动选择封面图片。');
  return {
    key: '__auto_cover__',
    src: '__auto_cover__',
    fileName: 'auto-cover.png',
    mime: 'image/png',
    bytes: new Uint8Array(await blob.arrayBuffer()),
  };
}
