import { saveLocalToken, localToken } from './relay-token.js';
/**
 * 设置 popup（点工具栏图标弹出，也注册为 options 页），React 渲染。
 * 暴露常用项：relay 地址、上传按钮和自动上传；其余（token/queryId）走内置默认。
 */
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DEFAULT_RELAY_BASE } from './xsession.js';
import { useRelaySettings } from './use-relay-settings.js';
import { HelpIcon, LogoIcon } from './icons.js';
import product from '../../../branding/product.json';

function SettingsPage() {
  const s = useRelaySettings();
  const [token, setToken] = useState('');
  const [status, setStatus] = useState('');
  const [legacy, setLegacy] = useState(false);
  useEffect(() => {
    void chrome.storage.sync.get('relayToken').then(v => setLegacy(!!v.relayToken)).catch(() => {});
  }, []);
  const [helpOpen, setHelpOpen] = useState(false);

  // 回填完真实值再显示页面（CSS 以 body.kx-ready 控制），避免默认开关状态先闪一下。
  useEffect(() => {
    if (s.ready) document.body.classList.add('kx-ready');
  }, [s.ready]);

  return (
    <div className="kx-page">
      <header className="kx-topbar">
        <span className="kx-topbar-title">
          <LogoIcon size={24} />
          {product.name}
        </span>
        <span className="kx-topbar-right">
          <span className={`kx-pill kx-pill-${s.pill.state}`}>
            <span className="kx-dot" />
            <span>{s.pill.text}</span>
          </span>
          <button className="kx-help" type="button" title="帮助" aria-label="帮助" onClick={() => setHelpOpen((v) => !v)}>
            <HelpIcon size={18} />
          </button>
        </span>
      </header>

      {helpOpen && (
        <div className="kx-help-box">
          在终端启动稿渡本地中继（<code>npm run relay</code>，默认 127.0.0.1:8765），再从 Obsidian「稿渡」推送草稿，然后打开 x.com/compose/articles 手动上传；开启自动上传后可直接打开带草稿 ID 的跳转链接。
        </div>
      )}

      <p className="kx-section-title">中继</p>
      <section className="kx-card">
        <div className="kx-field">
          <label htmlFor="kx-relay-base">Relay 地址</label>
          <input
            id="kx-relay-base"
            type="text"
            spellCheck={false}
            placeholder={DEFAULT_RELAY_BASE}
            value={s.relayBase}
            onChange={(e) => s.setRelayBase(e.target.value)}
            onBlur={() => void s.commitRelayBase()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void s.commitRelayBase();
            }}
          />
        </div>
      </section>

      <section className="kx-card">
        <div className="kx-field">
          <label htmlFor="gd-token">中继 Token（可选，仅存本机）</label>
          <input id="gd-token" type="password" autoComplete="off" value={token}
            placeholder="输入新值以替换，已保存的值不回显" onChange={e => setToken(e.target.value)} />
          <button disabled={!token.trim()} onClick={async () => {
            try {
              await saveLocalToken(s.relayBase,token);
              setToken('');
              setStatus('已保存到本机，仅用于当前中继地址。');
            } catch { setStatus('保存失败，请检查中继地址和存储权限。'); }
          }}>保存 Token</button>
          <button onClick={async () => {
            if (!window.confirm('清除本机保存的中继 Token？')) return;
            try { await saveLocalToken(s.relayBase,''); setToken(''); setStatus('已清除本机 Token。'); }
            catch { setStatus('清除失败，请检查中继地址。'); }
          }}>清除本机 Token</button>
          {legacy && <button onClick={async () => {
            if (!window.confirm('确认清除 Chrome 同步中的旧 Token？尚未迁移的其他设备需要重新填写。')) return;
            try {
              const old = (await chrome.storage.sync.get('relayToken')).relayToken;
              if (!old || await localToken(s.relayBase) !== old) {
                setStatus('本机与同步值不同，已保留同步副本。'); return;
              }
              await chrome.storage.sync.remove('relayToken');
              setLegacy(false); setStatus('已保留本机配置并清除旧同步副本。');
            } catch { setStatus('迁移未完成，请检查配置。'); }
          }}>清除旧同步副本</button>}
          <span role="status">{status}</span>
        </div>
      </section>
      <p className="kx-section-title">X 设置</p>
      <section className="kx-card">
        <div className="kx-row-between kx-row-toggle">
          <span className="kx-label">在文章草稿页显示上传按钮</span>
          <button
            className="kx-toggle"
            type="button"
            role="switch"
            aria-checked={s.showButton}
            aria-label="在文章草稿页显示上传按钮"
            onClick={() => void s.flipShowButton()}
          >
            <span className="kx-knob" />
          </button>
        </div>
        <div className="kx-row-between kx-row-toggle">
          <span className="kx-label">跳转到页面立即自动上传</span>
          <button
            className="kx-toggle"
            type="button"
            role="switch"
            aria-checked={s.autoUploadAfterOpen}
            aria-label="跳转到页面立即自动上传"
            onClick={() => void s.flipAutoUploadAfterOpen()}
          >
            <span className="kx-knob" />
          </button>
        </div>
      </section>
      <p className="kx-section-title">{product.englishName} · 作者 {product.owner}</p>
    </div>
  );
}

createRoot(document.getElementById('kx-root')!).render(<SettingsPage />);
