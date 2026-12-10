/**
 * mermaid 渲染（Obsidian 侧薄壳）。
 *
 * 渲染逻辑与 init 配置全部来自 @kaitox/x-article 的 mermaidRender —— 与 Chrome 扩展
 * 共用同一套，保证预览出来的图与扩展/真正发布出去的逐像素一致。
 *
 * 通过 Obsidian 内建 API `loadMermaid()` 按需加载宿主自带的 mermaid，避免将 ~8MB 的
 * mermaid 静态打进 main.js（可让 main.js 远小于 Obsidian Sync 5MB 同步上限）。
 */

import { loadMermaid } from 'obsidian';
import {
  MERMAID_INIT_CONFIG,
  renderMermaidPng as renderPng,
  renderMermaidSvgUrl as renderSvgUrl,
  type MermaidRenderer,
} from '@kaitox/x-article';

interface MermaidModule extends MermaidRenderer {
  initialize(config: unknown): void;
}

let initialized = false;

/** 首次渲染时通过 Obsidian 宿主按需加载并初始化 mermaid（只初始化一次）。 */
async function ensureMermaid(): Promise<MermaidRenderer> {
  const m = (await loadMermaid()) as MermaidModule;
  if (!initialized) {
    m.initialize(MERMAID_INIT_CONFIG);
    initialized = true;
  }
  return m;
}

/**
 * 渲染为 SVG blob URL（预览用；调用方负责 revoke）。
 */
export async function renderMermaidSvgUrl(code: string): Promise<string> {
  return renderSvgUrl(await ensureMermaid(), code);
}

export async function renderMermaidPng(code: string): Promise<{ bytes: Uint8Array; mimeType: string }> {
  return renderPng(await ensureMermaid(), code);
}
