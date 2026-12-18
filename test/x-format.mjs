import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { markdownToContentState, sanitizeForXArticle } from '@kaitox/x-article';

const { outputFiles } = await build({entryPoints:['apps/obsidian/src/clean-note.ts'],bundle:true,format:'esm',write:false});
const {cleanNote} = await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));
const protectedText = ['---','title: **标题。。','---','* 列表','**带 `x**2` 的强调**','> ~~~js','> **代码，，','> ~~~','[[链接。。]]','$x**2$','***'].join('\r\n');
assert.equal(cleanNote(protectedText,true),protectedText);
const raw = '**多余。。\n正常**加粗**，，\n*斜体*';
assert.equal(cleanNote(raw),'多余。\n正常**加粗**，\n*斜体*');
assert.equal(cleanNote(raw,true),'多余。\n正常加粗，\n斜体');
const sample = ['> **观点** [来源](https://example.org)', '>', '> ![](a.png)', '>', '> 后文','','- 开始','  - 子项','','  > 列表引用','','  ~~~js','  a ** 2','','','  const s = "```"','  ~~~'].join('\n');
for (const md of [sample,sanitizeForXArticle(sample)]) {
  const {blocks,entity_map} = markdownToContentState(md,{'a.png':'123'}).contentState;
  assert.deepEqual(blocks.filter(b=>b.type==='blockquote').map(b=>b.text),['观点 来源','后文','列表引用']);
  assert.equal(blocks[0].inline_style_ranges[0].style,'Bold');
  assert.ok(blocks.some(b=>b.text==='子项'));
  assert.deepEqual(entity_map.map(e=>e.value.type),['LINK','MEDIA','MARKDOWN']);
  assert.ok(entity_map.at(-1).value.data.markdown.includes('````js\na ** 2\n\n\nconst s = "```"\n````'));
}
console.log('X format and cleanup PASS');
