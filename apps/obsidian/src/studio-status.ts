import { receipt } from './x-receipt.js';
import type KaitoxPlugin from './main.js';
import { button, dialog } from './studio.js';
import { X_ARTICLE_COMPOSE_URL } from './settings.js';
import { resolveWechatAiUrl } from './wechat-ai.js';

export interface DraftEvent {
  time: number;
  channel: 'X' | '公众号';
  title: string;
  state: string;
  id?: string;
}

export function historyDialog(plugin: KaitoxPlugin) {
  const { modal, root } = dialog(plugin.app, '发稿历史');
  root.createDiv({ text: '最近 100 条本机操作及当前中继队列。时间为入队或草稿操作时间，平台公开发布状态需到后台核对。' });
  const bar = root.createDiv('gd-actions');
  const search = bar.createEl('input', { placeholder: '按标题搜索' });
  const platform = bar.createEl('select');
  for (const name of ['全部', 'X', '公众号']) platform.createEl('option', { text: name, value: name });
  const filter = bar.createEl('select', { attr: { 'aria-label': '筛选状态' } });
  for (const value of ['全部状态', '等待上传', '上传中', '上传失败', '已创建草稿', '已更新草稿', '曾加入本地队列']) {
    filter.createEl('option', { value, text: value });
  }
  const status = root.createDiv({ attr: { role: 'status' } });
  const list = root.createDiv('gd-form');
  let items: DraftEvent[] = [];
  let live = new Set<string>();
  const draw = () => {
    list.empty();
    for (const event of items) {
      if (platform.value !== '全部' && event.channel !== platform.value) continue;
      if (filter.value !== '全部状态' && event.state !== filter.value) continue;
      if (!event.title.toLowerCase().includes(search.value.trim().toLowerCase())) continue;
      const row = list.createDiv('gd-section');
      row.createEl('strong', { text: event.title });
      row.createDiv({ text: [event.channel, event.state, new Date(event.time).toLocaleString()].join(' · ') });
      const id = event.id;
      if (event.channel === 'X' && id && live.has(id)) {
        const detail = row.createDiv();
        button(row, '查看 X 回执', async () => {
          const info = receipt(await plugin.makeClient().getDraft(id));
          detail.empty();
          detail.createDiv({ text: info.title + ' · ' + info.hint });
          button(detail, info.label, () => { window.open(info.url, '_blank'); }, true);
        });
      }
    }
    if (!list.children.length) list.setText('暂无匹配记录');
  };
  const load = async () => {
    live.clear();
    items = [...(plugin.settings.draftEvents ?? [])];
    draw();
    status.setText('正在读取中继…');
    try {
      const drafts = await plugin.makeClient().listDrafts();
      live = new Set(drafts.map(d => d.id));
      const states = { pending: '等待上传', uploading: '上传中', done: '已创建草稿', failed: '上传失败' };
      items = items.filter(e => !e.id || !live.has(e.id));
      for (const d of drafts) items.push({ id: d.id, title: d.title, channel: 'X', state: states[d.status], time: Date.parse(d.createdAt) });
      status.setText('已同步队列 · ' + drafts.length + ' 条');
    } catch { status.setText('无法读取中继，仅显示本机操作。'); }
    items.sort((a, b) => b.time - a.time);
    draw();
  };
  search.oninput = platform.onchange = filter.onchange = draw;
  button(bar, '刷新', load);
  modal.open();
  void load();
}

export function setup(plugin: KaitoxPlugin, settings: () => void, wizard = false) {
  const { root, modal } = dialog(plugin.app, wizard ? '欢迎使用稿渡' : '环境诊断');
  let step = wizard ? 0 : 1;
  let running = false;
  const finish = async () => {
    if (!plugin.settings.studioIntroduced) {
      plugin.settings.studioIntroduced = true;
      await plugin.saveSettings();
    }
    modal.close();
  };
  const draw = () => {
    root.empty();
    if (wizard) root.createEl('strong', { text: ['01  选择工作方式', '02  检查连接', '03  准备第一篇文章'][step] });
    if (!step) {
      root.createDiv({ text: '打开笔记就能本地预览。公众号可以直接复制图文，X 文章需要运行本地中继，并在浏览器安装稿渡扩展。' });
      root.createDiv({ text: '如需公众号接口或 AI，点下一步配置。连接测试不会发送文章。' });
      button(root, '下一步 · 检查环境', () => { step++; draw(); }, true);
      button(root, '仅本地使用', finish);
      return;
    }
    if (step === 2) {
      root.createDiv({ text: '打开一篇 Markdown 笔记 → 点稿渡 → 创作工具 → 双栏预览。发稿前检查图片和封面，再确认登录账号。' });
      button(root, '开始使用', finish, true);
      return;
    }
    const line = (title: string, text: string) => {
      const row = root.createDiv('gd-section');
      row.createEl('strong', { text: title });
      return row.createDiv({ text, attr: { role: 'status' } });
    };
    const relay = line('本地中继', '等待检测');
    const ext = line('浏览器扩展', plugin.extensionVerifiedAt
      ? '上次收到扩展回执 · ' + new Date(plugin.extensionVerifiedAt).toLocaleTimeString()
      : '需在装有新版扩展的浏览器中打开 X，点「返回稿渡确认」。不会上传稿件。');
    button(ext.parentElement!, '打开 X 验证扩展', () => {
      const nonce = crypto.randomUUID();
      plugin.extensionCheck = { nonce, expires: Date.now() + 120000, done: () => ext.setText('已收到扩展回执，未检查 X 登录及发稿权限。') };
      window.open(X_ARTICLE_COMPOSE_URL + '#gaodu-check=' + nonce, '_blank');
      ext.setText('等待返回，2 分钟内有效。若未见验证按钮，请重载新版扩展并重试。');
    });
    const wx = line('微信公众号', plugin.hasWechatCredentials() ? '已配置，尚未联网检测' : '未配置，可以先复制图文');
    const config = plugin.getWechatAiConfig();
    let aiReady = false;
    try {
      const url = resolveWechatAiUrl(config.baseUrl);
      aiReady = !!config.model.trim() && (!!config.apiKey || ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname));
    } catch { /* Optional provider. */ }
    const ai = line('AI 服务', aiReady ? '已配置，尚未联网检测' : '未完整配置，可手动排版');
    const test = async (remote: boolean) => {
      if (running) return;
      running = true;
      const check = async (el: HTMLElement, fn: () => Promise<string>, fail: string) => {
        el.setText('检测中…');
        let timer = 0;
        try {
          el.setText(await Promise.race([fn(), new Promise<string>((_, reject) => {
            timer = window.setTimeout(reject, 30000);
          })]));
        } catch { el.setText(fail); }
        finally { window.clearTimeout(timer); }
      };
      const tasks = [check(relay, async () => {
        const client = plugin.makeClient();
        if (!(await client.health()).ok) throw new Error();
        const drafts = await client.listDrafts();
        return '队列可读 · ' + drafts.filter(d => d.status === 'pending').length + ' 篇待上传';
      }, '无法读取队列，请检查中继进程、地址和令牌。')];
      if (remote && plugin.hasWechatCredentials()) tasks.push(check(wx, async () => {
        await plugin.makeWechatClient().draftCount();
        return '可读取草稿数量';
      }, '请在设置中检查接口权限和 IP 白名单。'));
      if (remote && aiReady) tasks.push(check(ai, async () => {
        const result = await plugin.testWechatAiConnection(config);
        return '模型响应 · ' + result.latencyMs + ' ms';
      }, '请在设置中检查模型、额度和地址。'));
      await Promise.all(tasks);
      running = false;
    };
    root.createDiv({ text: '联网检测会测试已配置的公众号和 AI 服务，AI 测试可能计费。扩展须单独确认。' });
    const actions = root.createDiv('gd-actions');
    button(actions, '一键联网检测', () => test(true), true);
    button(actions, '打开设置', () => { modal.close(); settings(); });
    if (wizard) button(actions, '下一步', () => { step++; draw(); });
    void test(false);
  };
  modal.onClose = () => {
    if (plugin.extensionCheck && plugin.extensionCheck.expires < Date.now()) plugin.extensionCheck = undefined;
  };
  draw();
  modal.open();
}
