import { Modal, type App } from 'obsidian';
import { resolveWechatPalette, sanitizeHexColor, type WechatTheme } from './wechat-layout.js';

const colors = [
  ['松石','#087968'], ['苔绿','#54732a'], ['湖蓝','#006a96'], ['群青','#2654cf'],
  ['紫藤','#7146bd'], ['桑葚','#993c88'], ['胭脂','#b72b53'], ['朱砂','#bb402b'],
  ['琥珀','#9a5909'], ['栗棕','#815338'], ['雾蓝','#496683'], ['石墨','#313949'],
];
let recent: string[] = [];

function whiteContrast(hex: string) {
  const [r,g,b] = [1,3,5].map(i => {
    const n = parseInt(hex.slice(i,i+2),16) / 255;
    return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  });
  return 1.05 / (0.05 + 0.2126*r + 0.7152*g + 0.0722*b);
}

export function chooseAccent(app: App, theme: WechatTheme, initial: string | undefined,
  commit: (color?: string) => void) {
  const modal = new Modal(app);
  modal.modalEl.addClass('gd-accent-modal');
  modal.setTitle('文章配色');
  const root = modal.contentEl.createDiv('gd-accent');
  const sample = root.createDiv('gd-proof');
  const caption = sample.createSpan();
  sample.createEl('strong', { text: '把想法写成文章' });
  sample.createDiv({ text: '标题、引用与强调色，先试试看。' });
  const tiles = new Map<HTMLButtonElement,string>();
  function row(list: string[][], compact = false) {
    const grid = root.createDiv(compact ? 'gd-recent' : 'gd-inks');
    if (compact) grid.createSpan({ text: '最近使用' });
    for (const [label,hex] of list) {
      const btn = grid.createEl('button', { attr: { type:'button', title:label+' '+hex, 'aria-label':label } });
      btn.createSpan().style.backgroundColor = hex;
      if (!compact) btn.createSpan({ text:label });
      btn.onclick = () => preview(hex);
      tiles.set(btn,hex);
    }
  }
  row(colors);
  if (recent.length) row(recent.map(hex => [hex,hex]),true);
  const controls = root.createDiv('gd-ink-controls');
  const picker = controls.createEl('input',{ type:'color', attr:{ 'aria-label':'自由选色' } });
  const field = controls.createEl('input',{ type:'text', attr:{ 'aria-label':'十六进制色值', placeholder:'#087968' } });
  const reset = controls.createEl('button',{text:'跟随主题'});
  const note = root.createDiv({cls:'gd-ink-note',attr:{role:'status'}});
  const foot = root.createDiv('gd-ink-actions');
  foot.createEl('button',{text:'取消'}).onclick = () => modal.close();
  const apply = foot.createEl('button',{text:'应用到文章',cls:'mod-cta'});
  let selected = initial;
  function preview(value?: string, editing = false) {
    selected = value;
    const pal = resolveWechatPalette(theme,value);
    const hex = pal.accent;
    picker.value = hex;
    if (!editing) field.value = hex.toUpperCase();
    field.setAttr('aria-invalid','false');
    apply.disabled = false;
    sample.style.setProperty('--ink',hex);
    sample.style.setProperty('--tint',pal.tint);
    caption.setText((value ? colors.find(c=>c[1]===hex)?.[0] ?? '自定义' : pal.label)+'   /   '+hex.toUpperCase());
    tiles.forEach((c,b)=>b.setAttr('aria-pressed',String(c===hex)));
    const ratio = whiteContrast(hex);
    note.toggleClass('is-low',ratio<4.5);
    note.setText('白底对比度 '+ratio.toFixed(2)+' : 1  ·  '+(ratio<4.5?'颜色较浅，建议加深':'适合白底阅读'));
  }
  picker.oninput = () => preview(picker.value);
  field.oninput = () => {
    let val = field.value.trim().replace(/^#/,'');
    if (val.length === 3) val = val.replace(/./g,c=>c+c);
    const hex = sanitizeHexColor('#'+val);
    if (hex) return preview(hex,true);
    field.setAttr('aria-invalid','true');
    apply.disabled = true;
    note.addClass('is-low');
    note.setText('请输入 3 或 6 位色值，例如 #069 或 #006699');
  };
  field.onkeydown = e => { if (e.key==='Enter') { e.preventDefault(); apply.click(); } };
  reset.onclick = () => preview();
  apply.onclick = () => {
    if (selected) recent = [selected,...recent.filter(c=>c!==selected)].slice(0,5);
    modal.close();
    if (initial !== selected) commit(selected);
  };
  preview(initial);
  modal.open();
}
