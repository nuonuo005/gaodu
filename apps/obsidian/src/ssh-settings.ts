import { Modal, Notice, Setting, type App } from 'obsidian';
import { profiles, profileKey, serverArgs, sshIp, type Server } from './wechat-ssh.js';

export function serverPicker(app: App, root: HTMLElement, legacy: string, changed: () => void) {
  const panel = root.createDiv('gd-ssh');
  function draw() {
    panel.empty();
    const state = profiles(app, legacy);
    const active = state.list[state.active];
    function commit(list: Server[], index: number) {
      app.saveLocalStorage(profileKey, {list, active:index});
      changed();
      draw();
    }
    const row = new Setting(panel).setName('SSH 服务器')
      .setDesc(active ? [active.host, active.port && '端口 ' + active.port].filter(Boolean).join(' · ') : '添加一台具有固定出口 IP 的服务器。');
    if (active) {
      row.addDropdown(menu => {
        state.list.forEach((s,i) => menu.addOption(String(i),s.name));
        menu.setValue(String(state.active)).onChange(value => commit(state.list,Number(value)));
      }).addButton(b => b.setButtonText('编辑').onClick(() => edit(state.active)));
    }
    row.addButton(b => b.setButtonText('添加服务器').onClick(() => edit(state.list.length)));

    function edit(index: number) {
      const modal = new Modal(app);
      modal.setTitle(state.list[index] ? '编辑 SSH 服务器' : '添加 SSH 服务器');
      const el = modal.contentEl;
      const draft: Server = {...(state.list[index] ?? {name:'',host:'',user:'',port:'',key:''})};
      const status = document.createElement('div');
      status.setAttribute('role','status');
      let revision = 0;
      function update(k:keyof Server,value:string) {
        draft[k] = value.trim();
        revision++;
        status.empty();
      }
      function field(k:keyof Server,label:string,hint:string) {
        return new Setting(el).setName(label).addText(t => t.setPlaceholder(hint).setValue(draft[k]).onChange(v => update(k,v)));
      }
      field('name','服务器名称','例如 香港主机');
      field('host','服务器 IP 或 SSH 别名','例如 192.0.2.10 或 wx-server');
      field('user','用户名','留空沿用系统 SSH 设置');
      field('port','端口','留空沿用 SSH 设置，默认 22');
      const key = new Setting(el).setName('私钥文件（可选）')
        .setDesc('留空使用系统密钥。仅在本机保存配置和文件路径，勿粘贴密钥内容。');
      key.addText(t => {
        t.setPlaceholder('例如 ~/.ssh/id_ed25519').setValue(draft.key).onChange(v => update('key',v));
        const file = el.createEl('input',{type:'file'});
        file.hidden = true;
        file.onchange = () => {
          const selected = file.files?.[0] as (File & {path?:string}) | undefined;
          if (!selected) return;
          let path = selected.path;
          try { path ||= require('electron').webUtils?.getPathForFile(selected); } catch { /* Older Electron */ }
          if (!path) { new Notice('无法获取路径，请手动输入私钥文件路径。'); return; }
          t.setValue(path);
          update('key',path);
        };
        key.addButton(b => b.setButtonText('选择文件').onClick(() => file.click()));
      });
      el.createEl('p',{text:'首次使用需在系统 SSH 中核对主机指纹并配置免密登录。测试会通过此服务器访问 ipify 查询出口，无需公众号密钥。'});
      el.appendChild(status);
      const message = (error:unknown) => status.setText(error instanceof Error ? error.message : '操作失败');
      new Setting(el).addButton(b => b.setButtonText('测试 SSH').onClick(async () => {
        const check = revision;
        b.setDisabled(true);
        status.setText('正在连接…');
        try {
          const {ip,latencyMs} = await sshIp({...draft});
          if (revision !== check) return;
          status.setText('已连接 · ' + ip + ' · ' + latencyMs + ' ms ');
          status.createEl('button',{text:'复制 IP'}).onclick = async () => {
            try { await navigator.clipboard.writeText(ip); new Notice('已复制出口 IP'); }
            catch { new Notice('复制失败，请手动复制出口 IP。'); }
          };
        } catch (e) { if (revision === check) message(e); }
        finally { b.setDisabled(false); }
      })).addButton(b => b.setButtonText('取消').onClick(() => modal.close()))
        .addButton(b => b.setButtonText('保存并选用').setCta().onClick(() => {
          try {
            serverArgs(draft);
            const name = draft.name || draft.host;
            if (state.list.some((s,i) => i !== index && s.name === name)) throw new Error('名称已使用，请换一个名称。');
            const list = state.list.slice();
            list[index] = {...draft,name};
            commit(list,index);
            modal.close();
            new Notice('已选用 ' + name + '，请测试公众号连接。');
          } catch (e) { message(e); }
        }));
      modal.open();
    }
  }
  draw();
  return panel;
}
