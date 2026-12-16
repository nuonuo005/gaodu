import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: `
      export * from './src/session-drafts.ts';
      export * from './src/wechat-api.ts';
      export * from './src/wechat-drafts.ts';
      export * from './src/wechat-render.ts';
      export * from './src/wechat-ai.ts';
      export * from './src/wechat-math.ts';
      export * from './src/wechat-math-engine.ts';
      export * from './src/wechat-layout.ts';
      export * from './src/wechat-sections.ts';
      export * from './src/wechat-media.ts';
    `,
    resolveDir: fileURLToPath(new URL('../', import.meta.url)),
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
});
const {
  SessionDrafts, WechatClient, WechatApiError, sendWechatDraft, renderWechatArticle, runWechatAi, resolveWechatAiUrl,
  renderWechatPreviewArticle, getSuggestedWechatEdition, makeSavedWechatLayout, normalizeSavedWechatLayouts,
  readWechatChapters, suggestWechatSectionStyles,
  extractWechatFormulas, wechatFormulaSvg, wechatSourceHash, prepareWechatImage, sniffWechatImageMime,
  applySelectedPolishChanges, applySelectedReviewIssues, applySelectedWechatLayout, collectWechatParagraphExcerpts,
  diffWechatText, describeWechatLayoutDiff, testWechatAiConnection, generateHeadlines,
  WECHAT_FONT_PAIRS, WECHAT_NUMBER_FONTS, WECHAT_NUMBER_STYLES, WECHAT_THEMES, WECHAT_AI_PROMPT_PRESETS,
} = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`
);

const image = {
  key: 'image-1', src: 'image.png', fileName: 'image.png', mime: 'image/png',
  bytes: new Uint8Array([137, 80, 78, 71]),
};
const input = {
  originalTitle: '一篇测试稿',
  title: '一篇测试稿',
  author: '作者',
  digest: '摘要',
  layout: { theme: 'slate', accents: [{ id: 0, style: 'lead' }] },
  body: [
    '# 一篇测试稿',
    '## 小标题',
    '这里是导语。',
    '![正文](image.png) ![再次使用](image.png)',
    '| 列一 | 列二 |\n| --- | --- |\n| 甲 | 乙 |',
    '```js\nconsole.log("<tag>");\n```',
    '<img src="https://example.com" onerror="alert(1)">',
    '[安全链接](https://example.com/path?a=1&b=2) [危险链接](javascript:alert(1))',
  ].join('\n\n'),
  assets: [image],
  cover: { ...image, key: 'cover', src: '__cover__', fileName: 'cover.png' },
};

const requests = [];
let addFailure;
let imageFailure = false;
const client = new WechatClient('fake-app', 'fake-secret', async (req) => {
  requests.push(req);
  const url = new URL(req.url);
  assert.equal(url.origin, 'https://api.weixin.qq.com');
  switch (url.pathname) {
    case '/cgi-bin/stable_token':
      assert.deepEqual(JSON.parse(req.body), {
        grant_type: 'client_credential', appid: 'fake-app', secret: 'fake-secret', force_refresh: false,
      });
      return { status: 200, json: { access_token: 'fake-token', expires_in: 7200 } };
    case '/cgi-bin/draft/count':
      assert.equal(req.method, 'GET');
      assert.equal(req.body, undefined);
      return { status: 200, json: { total_count: 1 } };
    case '/cgi-bin/material/batchget_material':
      assert.deepEqual(JSON.parse(req.body), { type: 'image', offset: 12, count: 12 });
      return { status: 200, json: {
        total_count: 16,
        item: [
          { media_id: 'reuse-cover', name: '栏目封面', url: 'http://mmbiz.qpic.cn/material/0' },
          { media_id: 'without-thumb', name: '无缩略图', url: 'https://example.com/icon.png' },
          { name: '缺少 ID' },
        ],
      } };
    case '/cgi-bin/material/add_material':
    case '/cgi-bin/media/uploadimg': {
      const isCover = url.pathname.endsWith('add_material');
      assert.equal(url.searchParams.get('access_token'), 'fake-token');
      assert.equal(url.searchParams.get('type'), isCover ? 'image' : null);
      const body = await new Response(req.body, { headers: { 'content-type': req.contentType } }).formData();
      const media = body.get('media');
      assert.equal(media.name, isCover ? 'cover.png' : 'image.png');
      assert.equal(media.type, 'image/png');
      assert.deepEqual(new Uint8Array(await media.arrayBuffer()), image.bytes);
      if (!isCover && imageFailure) return { status: 200, json: { errcode: 40005 } };
      return { status: 200, json: isCover ? { media_id: 'cover-id' } : { url: 'http://mmbiz.qpic.cn/image/0' } };
    }
    case '/cgi-bin/draft/add':
      assert.deepEqual(binding, { creating: true });
      if (addFailure === 'transport') throw new Error(req.url);
      if (addFailure === 'permission') return { status: 200, json: { errcode: 48001 } };
      return { status: 200, json: { media_id: 'draft-id' } };
    case '/cgi-bin/draft/update':
      return { status: 200, json: { errcode: 0, errmsg: 'ok' } };
    default:
      assert.fail(`Unexpected endpoint: ${url.pathname}`);
  }
});
let binding;
const saveBinding = async (value) => { binding = value; };
const send = (article = input) => sendWechatDraft(client, article, binding, saveBinding, () => {});
const routes = () => requests.map((request) => new URL(request.url).pathname);
const addRequests = () => requests.filter((request) => request.url.includes('/draft/add?'));

assert.equal(await client.draftCount(), 1);
assert.deepEqual(await send(), { mediaId: 'draft-id', updated: false });
assert.deepEqual(routes(), ['/cgi-bin/stable_token', '/cgi-bin/draft/count',
  '/cgi-bin/media/uploadimg', '/cgi-bin/material/add_material', '/cgi-bin/draft/add']);
const { articles: [article] } = JSON.parse(addRequests()[0].body);
assert.equal(article.title, input.title);
assert.equal(article.thumb_media_id, 'cover-id');
assert.equal(article.author, '作者');
assert.equal(article.digest, '摘要');
assert.equal((article.content.match(/src="https:\/\/mmbiz\.qpic\.cn\/image\/0"/g) || []).length, 2);
assert.match(article.content, /<h2 style=/);
assert.match(article.content, /color:#294d88/);
assert.match(article.content, /font-size:18px;color:#294d88;border-left:3px solid #477bc1[^>]*>这里是导语。/);
assert.match(article.content, /<table style=/);
assert.match(article.content, /<pre style=/);
assert.match(article.content, /href="https:\/\/example.com\/path\?a=1&amp;b=2"/);
assert.doesNotMatch(article.content, /<h1|<img [^>]*onerror=|href="javascript:|(?:blob:|file:)/);
assert.match(renderWechatArticle(input.body, input.title, () => 'blob:preview').html, /src="blob:preview"/);

assert.deepEqual(await send(), { mediaId: 'draft-id', updated: true });
assert.equal(addRequests().length, 1);
const update = requests.find((request) => request.url.includes('/draft/update?'));
assert.deepEqual(JSON.parse(update.body), { media_id: 'draft-id', index: 0, articles: article });

binding = undefined;
const count = requests.length;
await assert.rejects(send({ ...input, assets: [] }), /找不到正文图片/);
await assert.rejects(send({ ...input, cover: { ...input.cover, mime: 'image/svg+xml' } }), /PNG、JPEG、静态 WebP 或 GIF/);
await assert.rejects(send({ ...input, body: '# 一篇测试稿' }), /填写正文/);
assert.equal(requests.length, count);

imageFailure = true;
await assert.rejects(send(), /上传正文图片失败/);
assert.equal(addRequests().length, 1);
assert.equal(binding, undefined);
imageFailure = false;

addFailure = 'permission';
await assert.rejects(send(), /48001/);
assert.equal(binding, undefined);
addFailure = 'transport';
await assert.rejects(send(), { message: /上次创建结果未确认/ });
assert.deepEqual(binding, { creating: true });
await assert.rejects(send(), /上次创建结果未确认/);
assert.equal(addRequests().length, 3);
console.log('WeChat drafts: preview, permission check, assets, create/update, and retry guards passed.');
const library = await client.listImageMaterials(12);
assert.deepEqual(library, {
  items: [
    { mediaId: 'reuse-cover', name: '栏目封面', url: 'https://mmbiz.qpic.cn/material/0' },
    { mediaId: 'without-thumb', name: '无缩略图', url: undefined },
  ],
  total: 16, next: 15,
});
binding = { mediaId: 'known-draft' };
const beforeReuse = requests.length;
await send({ ...input, cover: undefined, coverMediaId: library.items[0].mediaId });
assert.deepEqual(routes().slice(beforeReuse), ['/cgi-bin/media/uploadimg', '/cgi-bin/draft/update']);
assert.equal(JSON.parse(requests.at(-1).body).articles.thumb_media_id, 'reuse-cover');
const gif = {
  ...image, mime: 'image/gif', fileName: 'motion.gif',
  bytes: new Uint8Array(Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')),
};
assert.equal(await prepareWechatImage(gif, false), gif);
await assert.rejects(prepareWechatImage({ ...gif, bytes: new Uint8Array(1048577) }, false), /保留动画/);
const signature = await wechatSourceHash(input.title, input.body);
assert.equal(signature, await wechatSourceHash(input.title, input.body));
assert.notEqual(signature, await wechatSourceHash(input.title, input.body + '\nchange'));

const aiBody = '# 标题\n\n这段有 120 次点击，写得有点绕。\n\n' +
  '![本地图](secret-attachment.png)\n\n' +
  '```mermaid\ngraph TD; A --> B\n```\n\n' +
  '参阅[原文](https://example.com/private-path)。\n\n下一段可以更通顺。\n';
const aiConfig = { baseUrl: 'https://provider.example.com/v1/', model: 'test-model', apiKey: 'only-test' };
const aiSource = { title: '标题', body: aiBody };

function mockAi(answer) {
  return async (request) => {
    assert.equal(request.url, 'https://provider.example.com/v1/chat/completions');
    assert.deepEqual(request.headers, { Authorization: 'Bearer only-test' });
    const payload = JSON.parse(request.body);
    assert.equal(payload.model, 'test-model');
    const submitted = JSON.parse(payload.messages[1].content);
    assert.deepEqual(submitted.paragraphs.map((paragraph) => paragraph.id), [0, 3]);
    assert.doesNotMatch(request.body, /secret-attachment|private-path|graph TD/);
    return { status: 200, json: { choices: [{ message: { content: JSON.stringify(answer) } }] } };
  };
}

assert.equal(resolveWechatAiUrl('http://127.0.0.1:11434/v1').href, 'http://127.0.0.1:11434/v1/chat/completions');
assert.throws(() => resolveWechatAiUrl('http://provider.example.com/v1'), /使用 HTTPS/);
const polish = await runWechatAi('polish', aiSource, aiConfig,
  mockAi({ paragraphs: [{ id: 0, markdown: '这段有 120 次点击，表达可以更直接。' }] }));
assert.equal(polish.changed, 1);
assert.equal(polish.body, aiBody.replace('写得有点绕。', '表达可以更直接。'));
await assert.rejects(runWechatAi('polish', aiSource, aiConfig,
  mockAi({ paragraphs: [{ id: 0, markdown: '这段有 121 次点击。' }] })), /改变了数字/);
await assert.rejects(runWechatAi('polish', aiSource, aiConfig,
  mockAi({ paragraphs: [{ id: 0, markdown: '这段有 120 次点击。![外链](https://example.com/image)' }] })), /引入了新格式/);

const aiLayout = await runWechatAi('layout', aiSource, aiConfig,
  mockAi({ theme: 'journal', accents: [{ id: 3, style: 'highlight' }] }));
const preview = renderWechatArticle(aiBody, aiSource.title, (id) => ({
  'mermaid://diagram-1': 'blob:diagram',
  'secret-attachment.png': 'blob:image',
})[id], aiLayout.layout);
assert.match(preview.html, /background-color:#fcf3e9[^>]*>下一段可以更通顺。/);
assert.match(preview.html, /src="blob:diagram" alt="Mermaid 图表"/);
assert.deepEqual(preview.missingImages, []);
assert.equal(renderWechatArticle(aiBody, aiSource.title, () => undefined).missingImages.length, 2);
await assert.rejects(runWechatAi('layout', aiSource, aiConfig,
  mockAi({ theme: 'journal', accents: [{ id: 1, style: 'highlight' }] })), /排版段落无效/);
console.log('WeChat AI: provider contract, prose protection, theme and paragraph layout, and Mermaid mapping passed.');

const mathSource = [
  '第一段。',
  '行内 $E=mc^2$ 和 \\(x+1\\) 本地处理。',
  '$$\n\\frac{1}{2} + \\sqrt{x}\n$$',
  '\\[a^2+b^2=c^2\\]',
  '价格 $20 到 $50 元。',
  '```text\n$not_formula$\n```',
].join('\n\n');
const formulas = extractWechatFormulas(mathSource);
assert.deepEqual(formulas.map(({ tex, display }) => [tex, display]), [
  ['E=mc^2', false], ['x+1', false], ['\\frac{1}{2} + \\sqrt{x}', true], ['a^2+b^2=c^2', true],
]);
const mathResult = renderWechatArticle(mathSource, '公式', (id) => formulas.some((item) => item.source === id) ? 'blob:formula' : undefined);
assert.deepEqual(mathResult.missingImages, []);
assert.equal((mathResult.html.match(/src="blob:formula"/g) ?? []).length, 4);
assert.match(mathResult.html, /\$not_formula\$/);
const svg = wechatFormulaSvg(formulas[2].tex, true);
assert.match(svg.svg, /<svg[^>]*xmlns="http:\/\/www.w3.org\/2000\/svg"/);
assert.ok(svg.width > 10 && svg.height > 10);
assert.throws(() => wechatFormulaSvg('\\undefinedCommand', false), /无法解析/);
console.log('WeChat media: material cover reuse, unchanged GIF bytes, edition hash, and formula rendering passed.');

const layoutBody = [
  '# 排版手册',
  '## 准备',
  '这段有 **正文重点**。\n这一行应保留换行。',
  '## 2. 已有编号',
  '> [!TIP] 发布前检查\n> 用手机预览。',
  '![截图](image.png "图一：安装界面")',
  '| 工具 | 版本 | 系统 | 特点 |\n| --- | --- | --- | --- |\n| 示例 | 1.0 | macOS | 快 |',
  '~~~sh\nprintf "a < b"\n~~~',
  '3. 第一项\n4. 第二项',
  '# 后续一级标题',
].join('\n\n');
const resolveFixtureImage = (id) => id === 'image.png' ? 'blob:image' : undefined;
const tutorial = renderWechatArticle(layoutBody, '排版手册', resolveFixtureImage, {
  theme: 'slate', format: { preset: 'tutorial', fontSize: 19, lineHeight: 2, paragraphGap: 21 },
}).html;
assert.match(tutorial, /<h2 style="[^"]*border-left:4px solid #477bc1"><span[^>]*>01&nbsp;<\/span>准备/);
assert.match(tutorial, /<h2[^>]*>2\. 已有编号<\/h2>/);
assert.match(tutorial, /font-size:19px;line-height:2;color:#18283f;margin:0 0 21px/);
assert.match(tutorial, /<strong style="font-weight:700;color:#294d88;">正文重点<\/strong>。<br\s*\/?\s*>这一行应保留换行/);
assert.match(tutorial, /<blockquote[^>]*><p[^>]*>发布前检查<\/p><p[^>]*>用手机预览/);
assert.match(tutorial, /<img[^>]*alt="截图"[^>]*><p[^>]*>图一：安装界面<\/p>/);
assert.match(tutorial, />系统：<\/strong>macOS<\/p>/);
assert.match(tutorial, /<span[^>]*background-color:#db765e[^>]*><\/span>.*&nbsp;sh<\/p><pre[^>]*><code[^>]*>printf &quot;a &lt; b&quot;/);
assert.match(tutorial, /<ol start="3" style="[^"]+">\s*<li style="/);
assert.match(tutorial, /后续一级标题<\/h2>/);
assert.doesNotMatch(tutorial, /<h1|排版手册|\[!TIP\]|<table|<style| class=| id=/);

const compact = renderWechatArticle(layoutBody, '排版手册', resolveFixtureImage, {
  theme: 'classic', format: { preset: 'brief', tableMode: 'table', captions: false },
}).html;
assert.match(compact, /font-size:16px;line-height:1.7/);
assert.match(compact, /<table style=/);
assert.doesNotMatch(compact, /01&nbsp;|图一：安装界面/);
const styleChoice = await runWechatAi('layout', aiSource, aiConfig,
  mockAi({ theme: 'journal', preset: 'review', accents: [] }));
assert.equal(styleChoice.layout.format.preset, 'review');
const personal = makeSavedWechatLayout('  教程正文  ', {
  theme: 'slate', format: { preset: 'tutorial', fontSize: 19 }, accents: [{ id: 0, style: 'lead' }],
});
assert.equal(personal.name, '教程正文');
assert.equal(personal.format.fontSize, 19);
assert.equal(Object.hasOwn(personal, 'accents'), false);
assert.deepEqual(normalizeSavedWechatLayouts([null, { name: '无效', theme: 'constructor' }, personal]), [personal]);
assert.deepEqual(normalizeSavedWechatLayouts(undefined), []);
assert.throws(() => makeSavedWechatLayout('   ', personal), /版式名称/);
const proposed = getSuggestedWechatEdition(aiSource.body, personal, styleChoice);
assert.equal(proposed.body, aiSource.body);
assert.equal(proposed.layout.format.fontSize, 19);
assert.match(renderWechatPreviewArticle(proposed.body, aiSource.title, () => undefined, proposed.layout), /data-preset="review" style="color:#33231a"/);
assert.match(renderWechatPreviewArticle(aiSource.body, aiSource.title, () => undefined, personal), /data-preset="tutorial" style="color:#18283f"/);
await assert.rejects(runWechatAi('layout', aiSource, aiConfig,
  mockAi({ theme: 'slate', preset: 'unknown', accents: [] })), /未收录的版式/);
console.log('WeChat layout: article presets, typography, numbered headings, callouts, captions, table modes, and AI preset passed.');

const chapterBody = [
  '# 章节示例',
  '前言原样保留。',
  '## 安装步骤',
  '1. 第一步\n2. 第二步',
  '~~~sh\n# 私有代码内容\n~~~',
  '## 实测对比',
  '![截图](private-image.png)',
  '## 总结要点',
  '最后一段文字。',
].join('\n\n');
const chapters = readWechatChapters(chapterBody, '章节示例');
assert.deepEqual(chapters.map(({ id, heading }) => [id, heading.text]),
  [[1, '安装步骤'], [2, '实测对比'], [3, '总结要点']]);
const manualChapters = [{ id: 1, style: 'steps' }, { id: 2, style: 'case' }, { id: 3, style: 'summary' }];
assert.deepEqual(suggestWechatSectionStyles(chapters), manualChapters);
assert.deepEqual(suggestWechatSectionStyles(readWechatChapters(
  '## 这是什么？\n\n1. 组成部分\n\n## 检查两处设置\n\n完成后检查结果。', '示例',
)), [{ id: 2, style: 'steps' }]);
const submitChapters = (sections) => async (request) => {
  assert.doesNotMatch(request.body, /私有代码内容|private-image\.png/);
  const payload = JSON.parse(JSON.parse(request.body).messages[1].content);
  assert.deepEqual(payload.sections, [
    { id: 1, heading: '安装步骤', signals: ['有序步骤', '代码或图表'] },
    { id: 2, heading: '实测对比', signals: [] },
    { id: 3, heading: '总结要点', signals: [] },
  ]);
  return { status: 200, json: { choices: [{ message: {
    content: JSON.stringify({ theme: 'slate', preset: 'tutorial', sections, accents: [] }),
  } }] } };
};
const byChapter = (choices) => runWechatAi('layout', { title: '章节示例', body: chapterBody }, aiConfig, submitChapters(choices));
assert.deepEqual((await byChapter(manualChapters)).layout.sections, manualChapters);
await assert.rejects(byChapter([{ id: 9, style: 'steps' }]), /章节编号/);
await assert.rejects(byChapter([{ id: 1, style: 'steps' }, { id: 1, style: 'case' }]), /章节编号/);
const outputByChapter = renderWechatArticle(chapterBody, '章节示例', () => 'blob:test', (await byChapter(manualChapters)).layout).html;
assert.match(outputByChapter, /安装步骤<\/h2>\s*<section[^>]+border-left:2px solid/);
assert.match(outputByChapter, /实测对比<\/h2>\s*<section[^>]+background-color:#f0f5fc/);
assert.match(outputByChapter, /总结要点<\/h2>\s*<section[^>]+border-top:2px solid/);
assert.match(outputByChapter, /前言原样保留。[\s\S]*私有代码内容[\s\S]*src="blob:test"[\s\S]*最后一段文字。/);
console.log('WeChat chapters: source ordering, rule suggestions, provider context, and section validation passed.');

const anchoredSource = '# 文章\r\n\r\n开头。\r\n\r\n## 实测\r\n\r\n实测结果。';
const anchoredPreview = renderWechatPreviewArticle(anchoredSource, '文章', () => undefined, { theme: 'paper' },
  { body: anchoredSource, lineOffset: 5 });
assert.match(anchoredPreview, /<p data-kx-line="7"[^>]*>开头。/);
assert.match(anchoredPreview, /<h2 data-kx-line="9"[^>]*>实测/);
assert.match(anchoredPreview, /<p data-kx-line="11"[^>]*>实测结果。/);
assert.doesNotMatch(renderWechatArticle(anchoredSource, '文章', () => undefined).html, /data-kx-line/);

const controlled = await runWechatAi('layout', { title: '文章', body: anchoredSource }, aiConfig, async (request) => {
  const [, user] = JSON.parse(request.body).messages;
  const payload = JSON.parse(user.content);
  assert.equal(payload.editorialRequest, '保留配色，突出实测');
  assert.equal(payload.lockedTheme, 'paper');
  assert.deepEqual(payload.paragraphs.map(({ sectionId }) => sectionId), [0, 1]);
  return { status: 200, json: { choices: [{ message: {
    content: JSON.stringify({ theme: 'slate', preset: 'review', sections: [{ id: 1, style: 'case' }], accents: [] }),
  } }] } };
}, { request: '  保留配色，突出实测  ', lockedTheme: 'paper' });
assert.equal(controlled.layout.theme, 'paper');
assert.deepEqual(controlled.layout.sections, [{ id: 1, style: 'case' }]);
console.log('WeChat source anchors and custom AI layout requirements passed.');

const paperBody = '正文 **重点**。\n\n![流程示意](flow.png)\n\n![原始描述](test.png)\n\n*手写说明*\n\n![带有标题](cover.png "显式图片标题")';
const paper = renderWechatArticle(paperBody, '示例', (src) => `blob:${src}`, { theme: 'paper' }).html;
assert.match(paper, /font-family:Georgia[^"]+background-color:#fdfaf5/);
assert.match(paper, /<strong style="font-weight:700;color:#0754c9;">重点<\/strong>/);
assert.match(paper, /<p style="[^"]+text-align:center[^"]*">流程示意<\/p>/);
assert.match(paper, /<p style="[^"]+text-align:center[^"]*"><em>手写说明<\/em><\/p>/);
assert.doesNotMatch(paper, />原始描述<\/p>/);
assert.match(paper, /<p style="[^"]+text-align:center[^"]*">显式图片标题<\/p>/);
assert.doesNotMatch(renderWechatArticle(paperBody, '示例', (src) => `blob:${src}`, {
  theme: 'paper', format: { preset: 'longform', captions: false },
}).html, /text-align:center/);

// V4 expanded typography, mixed fonts, small-type, surface, caption/table styles, and AI polish de-AI-fication
const v4Layout = {
  theme: 'classic',
  format: {
    preset: 'longform',
    fontPair: 'booklet',
    fontSize: 13.5,
    smallSize: 11.5,
    lineHeight: 1.92,
    paragraphGap: 16,
    letterSpacing: 0.04,
    pageMargin: 22,
    firstIndent: true,
    surface: 'warm',
    headings: 'band',
    quote: 'box',
    codeLabel: true,
    captions: true,
    captionStyle: 'left-tag',
    imageRadius: 12,
    tableMode: 'table',
    tableStyle: 'minimal',
  },
};
const v4Saved = makeSavedWechatLayout('极简随笔 · 小字', v4Layout);
assert.equal(v4Saved.format.fontPair, 'booklet');
assert.equal(v4Saved.format.fontSize, 13.5);
assert.equal(v4Saved.format.smallSize, 11.5);
assert.equal(v4Saved.format.captionStyle, 'left-tag');
assert.equal(v4Saved.format.tableStyle, 'minimal');
assert.deepEqual(normalizeSavedWechatLayouts([v4Saved]), [v4Saved]);
// Legacy 0.8.1 saved layout without V4 fields still loads cleanly
const legacyLoaded = normalizeSavedWechatLayouts([{ name: '旧版长文', theme: 'paper', format: { preset: 'longform', fontSize: 17 } }]);
assert.equal(legacyLoaded.length, 1);
assert.equal(legacyLoaded[0].name, '旧版长文');
assert.equal(legacyLoaded[0].format.fontSize, 17);

const v4Preview = renderWechatPreviewArticle(layoutBody, '排版手册', resolveFixtureImage, v4Layout);
assert.match(v4Preview, /padding-left:22px;padding-right:22px/);
assert.match(v4Preview, /background-color:#fdfaf5/);
assert.match(v4Preview, /font-size:13\.5px/);
assert.match(v4Preview, /letter-spacing:0\.04em/);
assert.match(v4Preview, /text-indent:2em/);
assert.match(v4Preview, /border-radius:12px/);
assert.match(v4Preview, />图注<\/span>图一：安装界面/);
assert.match(v4Preview, /border-top:2px solid #176743/);

const deAiCheck = await runWechatAi('polish', aiSource, aiConfig, async (request) => {
  const [sys, user] = JSON.parse(request.body).messages;
  assert.match(sys.content, /严格去 AI 味/);
  assert.match(sys.content, /值得注意的是/);
  assert.match(sys.content, /顺畅易读/);
  const userJson = JSON.parse(user.content);
  assert.equal(userJson.polishIntensity, 'medium');
  assert.equal(userJson.polishRequest, '保留口语');
  return { status: 200, json: { choices: [{ message: { content: JSON.stringify({ paragraphs: [] }) } }] } };
}, { intensity: 'medium', request: '保留口语' });
assert.equal(deAiCheck.changed, 0);

const aiFontLayout = await runWechatAi('layout', aiSource, aiConfig,
  mockAi({ theme: 'slate', preset: 'tutorial', fontPair: 'geek', accents: [] }));
assert.equal(aiFontLayout.layout.format.fontPair, 'geek');
console.log('WeChat V4: mixed fonts, small-type controls, legacy compat, de-AI-fication polish, and AI fontPair passed.');

// Image magic-byte sniffing, filename sanitization, WeChat error diagnostics, AI diff & connection test
assert.equal(sniffWechatImageMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d])), 'image/png');
assert.equal(sniffWechatImageMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
assert.equal(sniffWechatImageMime(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])), 'image/gif');
assert.equal(sniffWechatImageMime(new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
])), 'image/webp');
assert.equal(sniffWechatImageMime(new Uint8Array([1, 2, 3])), undefined);

const misnamedJpeg = await prepareWechatImage({
  key: 'misnamed', src: 'photo.png', fileName: 'photo.png', mime: 'image/png',
  bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
}, false);
assert.equal(misnamedJpeg.mime, 'image/jpeg');
assert.equal(misnamedJpeg.fileName, 'photo.jpg');

let sanitizedUploadName = '';
const sanitizeClient = new WechatClient('app', 'secret', async (req) => {
  const url = new URL(req.url);
  if (url.pathname === '/cgi-bin/stable_token') {
    return { status: 200, json: { access_token: 'tok', expires_in: 7200 } };
  }
  const fd = await new Response(req.body, { headers: { 'content-type': req.contentType } }).formData();
  sanitizedUploadName = fd.get('media').name;
  return { status: 200, json: { url: 'http://mmbiz.qpic.cn/image/sanitized' } };
});
await sanitizeClient.uploadImage({
  key: 'cn', src: '截屏 测试.png', fileName: '截屏 测试.png', mime: 'image/png',
  bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
});
assert.equal(sanitizedUploadName, 'image.png');

const err40164 = new WechatApiError(40164, '测试公众号连接', 'invalid ip 203.0.113.42 ipv6 ::ffff:203.0.113.42, not in whitelist rid: abc');
assert.equal(err40164.rejectedIp, '203.0.113.42');
assert.match(err40164.message, /203\.0\.113\.42/);
const err40005 = new WechatApiError(40005, '上传正文图片');
assert.match(err40005.message, /JPG\/PNG/);

const multiPolish = await runWechatAi('polish', aiSource, aiConfig, mockAi({
  paragraphs: [
    { id: 0, markdown: '这段有 120 次点击，表达可以更直接。' },
    { id: 3, markdown: '下一段读起来更顺手。' },
  ],
}));
assert.equal(multiPolish.changes.length, 2);
const partial = applySelectedPolishChanges(aiBody, multiPolish.changes, new Set([3]));
assert.match(partial, /写得有点绕。/);
assert.match(partial, /下一段读起来更顺手。/);

const diffParts = diffWechatText('这段写得有点绕。', '这段表达更直接。');
assert.ok(diffParts.some((p) => p.type === 'del' && p.text.includes('写得有点绕')));
assert.ok(diffParts.some((p) => p.type === 'ins' && p.text.includes('表达更直接')));

const layoutDiff = describeWechatLayoutDiff(
  { theme: 'classic', format: { preset: 'longform', fontPair: 'editorial' }, sections: [], accents: [] },
  { theme: 'slate', format: { preset: 'tutorial', fontPair: 'geek' }, sections: [{ id: 1, style: 'steps' }], accents: [{ id: 0, style: 'lead' }] },
  [{ id: 1, title: '安装步骤' }],
);
assert.equal(layoutDiff.filter((r) => r.changed).length, 8);
assert.match(layoutDiff.find((r) => r.label === '章节编排').after, /安装步骤→操作步骤/);
assert.equal(layoutDiff.find((r) => r.key === 'headings').after, '左竖条');

// Custom prompt injection + expanded AI layout fields + single-paragraph/item partial adoption + preview AI marks
const customLayoutRes = await runWechatAi('layout', aiSource, aiConfig, async (request) => {
  const [sys] = JSON.parse(request.body).messages;
  assert.match(sys.content, /少数派杂志风/);
  assert.match(sys.content, /【输出协议】/);
  return {
    status: 200,
    json: {
      choices: [{
        message: {
          content: JSON.stringify({
            theme: 'journal',
            preset: 'review',
            fontPair: 'editorial',
            headings: 'band',
            surface: 'warm',
            quote: 'box',
            numberedHeadings: true,
            accents: [{ id: 0, style: 'lead' }, { id: 3, style: 'highlight' }],
          }),
        },
      }],
    },
  };
}, { customPrompt: '请按少数派杂志风排版，突出实测重点。' });
assert.equal(customLayoutRes.layout.format.headings, 'band');
assert.equal(customLayoutRes.layout.format.surface, 'warm');
assert.equal(customLayoutRes.layout.format.quote, 'box');
assert.equal(customLayoutRes.layout.format.numberedHeadings, true);

const singleAccentAdopted = applySelectedWechatLayout(
  { theme: 'classic', format: { preset: 'longform' } },
  customLayoutRes.layout,
  {
    preset: false, theme: false, fontPair: false, headings: false,
    surface: false, quote: false, numberedHeadings: false,
    sectionIds: new Set(), accentIds: new Set([3]),
  },
);
assert.equal(singleAccentAdopted.theme, 'classic');
assert.equal(singleAccentAdopted.format.preset, 'longform');
assert.deepEqual(singleAccentAdopted.accents, [{ id: 3, style: 'highlight' }]);

const excerpts = collectWechatParagraphExcerpts(aiBody);
assert.match(excerpts.get(0), /120 次点击/);
assert.match(excerpts.get(3), /下一段可以更通顺/);

const markedPreview = renderWechatPreviewArticle(aiBody, aiSource.title, () => undefined, customLayoutRes.layout, undefined, true);
assert.match(markedPreview, /data-kx-ai-mark="1" data-kx-ai-accent="3"/);
const cleanExport = renderWechatArticle(aiBody, aiSource.title, () => undefined, customLayoutRes.layout).html;
assert.doesNotMatch(cleanExport, /data-kx-ai-mark/);

const aiConnOk = await testWechatAiConnection(aiConfig, async () => ({
  status: 200, json: { model: 'test-model-v2', choices: [{ message: { content: 'OK' } }] },
}));
assert.equal(aiConnOk.model, 'test-model-v2');
assert.equal(aiConnOk.reply, 'OK');
await assert.rejects(testWechatAiConnection(aiConfig, async () => ({ status: 401, json: {} })), /鉴权失败/);
await assert.rejects(testWechatAiConnection(aiConfig, async () => ({ status: 404, json: {} })), /不存在/);

// Expanded typography, numbering styles, custom accent/fonts, H3/divider/highlight components, prompt presets & AI Review
assert.ok(Object.keys(WECHAT_FONT_PAIRS).length >= 10);
assert.ok(Object.keys(WECHAT_NUMBER_FONTS).length >= 6);
assert.ok(Object.keys(WECHAT_NUMBER_STYLES).length >= 6);
assert.ok(Object.keys(WECHAT_THEMES).length >= 8);
assert.ok(WECHAT_AI_PROMPT_PRESETS.layout.length >= 4);
assert.ok(WECHAT_AI_PROMPT_PRESETS.polish.length >= 3);
assert.ok(WECHAT_AI_PROMPT_PRESETS.review.length >= 2);

const richMd = '# 主标题\n\n## 开篇准备\n\n### 1. 小节标题\n\n重点金句段落。\n\n---\n\n普通正文。';
const richHtml = renderWechatArticle(richMd, '主标题', () => undefined, {
  theme: 'sspai',
  format: {
    preset: 'longform',
    fontPair: 'kaiti',
    numberFont: 'italic_serif',
    numberStyle: 'slash',
    numberedHeadings: true,
    headings: 'magazine',
    h3Style: 'dot',
    dividerStyle: 'dots',
    highlightStyle: 'quote',
    customAccent: '#6d28d9',
    customHeadingFont: 'LXGW WenKai',
    customBodyFont: 'PingFang SC',
  },
  accents: [{ id: 0, style: 'highlight' }],
}).html;
assert.match(richHtml, /#6d28d9/);
assert.match(richHtml, /LXGW WenKai/);
assert.match(richHtml, /font-style:italic/);
assert.match(richHtml, /01&nbsp;\/&nbsp;/);
assert.match(richHtml, /●/);
assert.match(richHtml, /···/);
assert.match(richHtml, /“/);

const reviewRes = await runWechatAi('review', {
  title: '校对稿',
  body: '这段写得非常十分绕口，的得不分。\n\n我们是国家级第一的产品。',
}, aiConfig, async (request) => {
  const [sys] = JSON.parse(request.body).messages;
  assert.match(sys.content, /错别字/);
  return {
    status: 200,
    json: {
      choices: [{
        message: {
          content: JSON.stringify({
            issues: [
              { id: 0, category: 'grammar', severity: 'warn', original: '非常十分', suggestion: '非常', reason: '语义重复' },
              { id: 1, category: 'compliance', severity: 'error', original: '国家级第一', suggestion: '', reason: '涉嫌广告法极限词' },
            ],
          }),
        },
      }],
    },
  };
});
assert.equal(reviewRes.mode, 'review');
assert.equal(reviewRes.issues.length, 2);
assert.equal(reviewRes.fixableCount, 1);
assert.match(reviewRes.body, /这段写得非常绕口/);
const selectiveReview = applySelectedReviewIssues(
  '这段写得非常十分绕口，的得不分。\n\n我们是国家级第一的产品。',
  reviewRes.issues,
  new Set(),
);
assert.match(selectiveReview, /非常十分/);
console.log('WeChat diagnostics: image sniffing, filename sanitization, 40164 IP extraction, custom prompts, partial layout adoption, rich typography/components, AI review, and AI connection test passed.');

{
  const source = { title: '原题', body: '甲'.repeat(10000) };
  const config = { baseUrl: 'http://localhost:3090/v1', model: 'local' };
  const answer = { titles: ['角度一', '角度二', '角度三'], digest: '简短介绍' };
  const reply = value => async request => {
    const payload = JSON.parse(request.body);
    assert.equal(JSON.parse(payload.messages[1].content).body.length, 8000);
    return { status: 200, json: { choices: [{ message: { content: JSON.stringify(value) } }] } };
  };
  assert.deepEqual(await generateHeadlines(source, config, reply(answer)), answer);
  await assert.rejects(generateHeadlines(source, config, reply({ ...answer, titles: [] })));
  await assert.rejects(generateHeadlines(source, config, reply({ ...answer, digest: '字'.repeat(121) })));
  const preview = renderWechatPreviewArticle('# 原题\n\n正文', '原题', () => undefined,
    { theme: 'classic' }, undefined, false, '<新题>');
  assert(!preview.includes('原题'));
  assert(preview.includes('&lt;新题&gt;'));
  assert.equal(source.body.length, 10000);
  console.log('Studio headlines: payload cap, validation, title substitution and escaping passed.');
}

{
  const cache = new SessionDrafts(2, 24);
  const draft = { source: 'v1', layout: { theme: 'classic' }, edits: new Map(), undo: [], redo: [] };
  const a = {}, b = {}, c = {};
  assert(cache.save(a, draft));
  assert(cache.save(b, draft));
  assert(cache.save(c, draft));
  assert(!cache.has(a));
  assert.equal(cache.take(b, 'changed'), null);
  assert.equal(cache.take(b, 'v1'), undefined);
  assert.equal(cache.take(c, 'v1'), draft);
  assert(!cache.save(a, { ...draft, body: 'x'.repeat(30) }));
  const asset = { bytes: new Uint8Array(18) };
  assert(cache.save(a, { ...draft, cover: asset, edits: new Map([['a', asset]]) }));
  assert(cache.save(b, draft));
  assert(!cache.has(a));
  cache.clear();
  assert(!cache.has(b));
  console.log('Studio session drafts: identity, stale sources, byte limits and eviction passed.');
}
