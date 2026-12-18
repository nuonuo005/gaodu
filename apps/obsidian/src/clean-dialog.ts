import { Notice, type App, type TFile } from 'obsidian';
import { cleanNote } from './clean-note.js';
import { dialog, button } from './studio.js';
import { readNoteText } from './resolve.js';

const last = new WeakMap<App, { file: TFile; before: string; after: string }>();

export async function cleanDialog(app: App, file: TFile, refresh: () => Promise<void>, adjusted: boolean) {
  const original = await readNoteText(app, file);
  const { modal, root } = dialog(app, '清理原稿');
  root.createEl('strong', { text: file.path });
  root.createDiv({ text: '只改当前笔记。清理残留双星号、重复的中文逗号和句号等。保留代码、链接、列表及正常强调。' });
  if (adjusted) root.createDiv({cls:'gd-warn', text:'写回后会重新读取原稿，临时排版、标题或换图可能重置，请先保存需要的调整。'});
  const label = root.createEl('label');
  const opt = label.createEl('input', { type:'checkbox' });
  label.createSpan({text:' 同时去掉正文中成对的星号强调（加粗和斜体会消失）'});
  const count = root.createDiv({ attr:{ role:'status' } });
  const preview = root.createDiv('gd-section gd-diff');
  const row = root.createDiv('gd-actions');
  let next = original;
  let busy = false;
  const save = async (value: string, undo = false) => {
    if (busy) return;
    busy = true;
    try {
      const verify = (current: string) => {
        if (current !== original || app.workspace.getActiveFile() !== file) throw new Error('原稿已变化或切换，请重新打开清理工具。');
      };
      verify(await readNoteText(app,file));
      await app.vault.process(file, current => { verify(current); return value; });
      if (undo) last.delete(app);
      else last.set(app, {file, before: original, after:value});
      modal.close();
      new Notice(undo ? '已撤销清理' : '已写回当前笔记。再次打开「清理原稿」可撤销上次操作。');
      await refresh();
    } finally { busy = false; }
  };
  const apply = button(row, '一键清理并写回笔记', () => save(next), true);
  const previous = last.get(app);
  if (previous?.file === file && previous.after === original) button(row,'撤销上次清理', () => save(previous.before,true));
  button(row,'取消',()=>modal.close());
  const draw = () => {
    next = cleanNote(original,opt.checked);
    const lines = next.split('\n');
    preview.empty();
    let changes = 0;
    original.split('\n').forEach((text,i) => {
      if (text === lines[i]) return;
      changes++;
      preview.createEl('strong',{text:'第 ' + (i+1) + ' 行'});
      preview.createDiv({cls:'gd-del',text});
      preview.createDiv({cls:'gd-ins',text:lines[i]});
    });
    count.setText(changes ? '将修改 ' + changes + ' 行，请核对下方差异。' : '没有找到需要清理的内容。');
    preview.hidden = !changes;
    apply.disabled = !changes;
  };
  opt.onchange = draw;
  draw();
  modal.open();
}
