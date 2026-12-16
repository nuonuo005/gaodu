import type { DraftBundle } from '@kaitox/relay-protocol';
import { X_ARTICLE_COMPOSE_URL, xArticleComposeUrl } from './settings.js';

export function receipt(draft: DraftBundle) {
  const edit = draft.restId && /^\d+$/.test(draft.restId) ? X_ARTICLE_COMPOSE_URL + '/edit/' + draft.restId : undefined;
  if (draft.status === 'done') return {
    title: edit ? 'X 草稿已创建' : '请核对 X 文章列表',
    hint: draft.error || (edit ? '已收到浏览器回执。打开原草稿检查排版后，再决定是否发布。' : '中继没有记录编辑页编号。'),
    label: edit ? '打开原草稿' : '查看 X 文章列表', url: edit ?? X_ARTICLE_COMPOSE_URL };
  if (draft.status === 'uploading') return {
    title: edit ? '正文已保存，正在收尾' : '浏览器正在上传',
    hint: '请保持上传标签页打开。中断后可在扩展的「上传中」里检查并恢复。',
    label: '查看 X 文章列表', url: X_ARTICLE_COMPOSE_URL };
  if (draft.status === 'failed') return {
    title: draft.error?.startsWith('建稿结果待核实') ? '建稿结果待核实' : '上传未完成',
    hint: draft.error?.split('\n')[0].replace(/https?:\/\/\S+/g, '').slice(0, 220) || '请在浏览器的稿渡草稿箱检查原因。',
    label: '去 X 检查', url: X_ARTICLE_COMPOSE_URL };
  return { title: '等待浏览器接收', hint: '请确认 X 账号。开启自动上传后，打开编辑器即开始上传。',
    label: '打开 X 编辑器', url: xArticleComposeUrl(draft.id) };
}
