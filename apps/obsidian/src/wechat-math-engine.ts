import { mathjax } from 'mathjax-full/js/mathjax.js';
import { TeX } from 'mathjax-full/js/input/tex.js';
import { SVG } from 'mathjax-full/js/output/svg.js';
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js';
import 'mathjax-full/js/input/tex/ams/AmsConfiguration.js';

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);
const engine = mathjax.document('', {
  InputJax: new TeX({ packages: ['base', 'ams'], maxBuffer: 4096, maxMacros: 512 }),
  OutputJax: new SVG({ fontCache: 'none' }),
});

export function wechatFormulaSvg(tex: string, display: boolean): { svg: string; width: number; height: number } {
  if (tex.length > 2500) throw new Error('公式过长。');
  const converted = engine.convert(tex, { display });
  const node = adaptor.tags(converted, 'svg')[0];
  if (!node || adaptor.tags(node, 'g').some((group) => adaptor.getAttribute(group, 'data-mml-node') === 'merror')) {
    throw new Error('LaTeX 公式无法解析。');
  }
  const viewBox = adaptor.getAttribute(node, 'viewBox')?.split(/\s+/).map(Number);
  if (!viewBox || viewBox.length !== 4 || !viewBox.every(Number.isFinite) || viewBox[2] <= 0 || viewBox[3] <= 0) {
    throw new Error('公式没有可用的尺寸。');
  }
  const scale = Math.min(0.032, 1900 / viewBox[2], 1000 / viewBox[3]);
  const width = Math.max(1, Math.ceil(viewBox[2] * scale));
  const height = Math.max(1, Math.ceil(viewBox[3] * scale));
  adaptor.setAttribute(node, 'width', String(width));
  adaptor.setAttribute(node, 'height', String(height));
  adaptor.removeAttribute(node, 'style');
  return { svg: adaptor.outerHTML(node), width, height };
}

export async function wechatFormulaPng(tex: string, display: boolean): Promise<Uint8Array> {
  const { svg, width, height } = wechatFormulaSvg(tex, display);
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = width + 6;
    canvas.height = height + 6;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法生成公式图片。');
    context.drawImage(image, 3, 3);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw new Error('无法生成公式图片。');
    return new Uint8Array(await png.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}
