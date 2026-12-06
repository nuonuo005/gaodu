import { EditorView } from '@codemirror/view';
import type { MarkdownView } from 'obsidian';
import { domArticleScroll, type ArticleScrollSide } from '@kaitox/x-article';

export function noteScrollSide(note: MarkdownView): ArticleScrollSide | undefined {
  if (note.getMode() === 'preview') {
    const reading = note.contentEl.querySelector<HTMLElement>('.markdown-preview-view');
    return reading ? domArticleScroll(reading) : undefined;
  }
  const root = note.contentEl.querySelector<HTMLElement>('.cm-editor');
  if (!root) return undefined;
  const editor = EditorView.findFromDOM(root);
  if (!editor) {
    const scroller = root.querySelector<HTMLElement>('.cm-scroller');
    return scroller ? domArticleScroll(scroller) : undefined;
  }
  const scroller = editor.scrollDOM;
  const offset = () => editor.documentTop - scroller.getBoundingClientRect().top + scroller.scrollTop;
  return {
    scroller,
    lineAt(top) {
      const height = top - offset();
      const block = editor.lineBlockAtHeight(Math.max(0, height));
      const line = editor.state.doc.lineAt(block.from).number - 1;
      // Keep the position stable on wrapped lines and in the whitespace of tall blocks.
      return line + Math.max(0, Math.min(0.99, (height - block.top) / Math.max(1, block.height)));
    },
    topAt(line) {
      const position = Math.min(editor.state.doc.lines - 1, Math.max(0, line));
      const block = editor.lineBlockAt(editor.state.doc.line(Math.floor(position) + 1).from);
      return offset() + block.top + (position % 1) * block.height;
    },
  };
}
