import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DraftListItem } from '@kaitox/relay-protocol';
import { getRelayClient, getSettings } from './xsession.js';
import { UploadSteps } from './upload-steps.js';
import { ReviewRequired, runRelayUploadFlow, uploadErrorMessage } from './upload-flow.js';
import { AlertIcon, CheckIcon, CloseIcon, LogoIcon, RefreshIcon } from './icons.js';

const AUTO_UPLOAD_PARAM = 'kaitoxAutoUpload';
const DRAFT_ID_PARAM = 'kaitoxDraftId';

type AutoPhase = 'uploading' | 'success' | 'error' | 'warning';

interface AutoState {
  phase: AutoPhase;
  title?: string;
  message: string;
  restId?: string;
  review?: boolean;
}

let host: HTMLElement | null = null;
let root: Root | null = null;
let active = false;
let checking = false;

function autoUploadPayloadFromUrl(): { draftId: string | null } | null {
  const url = new URL(location.href);
  if (url.searchParams.get(AUTO_UPLOAD_PARAM) !== '1') return null;
  const draftId = url.searchParams.get(DRAFT_ID_PARAM)?.trim() || null;
  url.searchParams.delete(AUTO_UPLOAD_PARAM);
  url.searchParams.delete(DRAFT_ID_PARAM);
  history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
  return { draftId };
}

function ensureRoot(): Root {
  if (!host) host = document.createElement('div');
  if (!host.isConnected) document.body.append(host);
  if (!root) root = createRoot(host);
  return root;
}

function unmount(): void {
  active = false;
  root?.unmount();
  root = null;
  host?.remove();
  host = null;
}

/** Consume the one-shot auto-upload URL parameters and start the modal if enabled. */
export function maybeStartAutoUploadFromUrl(): void {
  if (active || checking) return;
  const payload = autoUploadPayloadFromUrl();
  if (!payload) return;

  checking = true;
  void (async () => {
    try {
      const settings = await getSettings();
      if (!settings.autoUploadAfterOpen) return;
      active = true;
      ensureRoot().render(<AutoUploadModal draftId={payload.draftId} onClose={unmount} />);
    } finally {
      checking = false;
    }
  })();
}

function AutoUploadModal({ draftId, onClose }: { draftId: string | null; onClose: () => void }) {
  const [state, setState] = useState<AutoState>({ phase: 'uploading', message: '正在连接本地中继…' });
  const started = useRef(false);
  const timer = useRef<number | undefined>(undefined);

  const openDraftBox = useCallback(() => {
    document.querySelector<HTMLButtonElement>('#kaitox-hdr-btn .kx-hdr-btn')?.click();
    onClose();
  }, [onClose]);

  const navigateToRestId = useCallback((restId: string) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => location.assign(`/compose/articles/edit/${encodeURIComponent(restId)}`), 700);
  }, []);

  const run = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (!draftId) {
      setState({ phase: 'error', message: '自动上传链接缺少草稿 ID。请从 Obsidian 或 skill 生成新的跳转链接。' });
      return;
    }

    setState({ phase: 'uploading', message: '正在连接本地中继…' });
    try {
      const client = await getRelayClient();
      await client.health();
      setState({ phase: 'uploading', message: '正在查找草稿…' });
      const item = (await client.listDrafts()).find((d) => d.id === draftId) as DraftListItem | undefined;
      if (!item) throw new Error(`本地队列中找不到草稿：${draftId}`);
      const result = await runRelayUploadFlow({
        id: draftId,
        client,
        onBundle: (bundle) => setState((s) => ({ ...s, title: bundle.title })),
        onProgress: (message) => setState((s) => ({ ...s, phase: 'uploading', title: s.title || item.title, message })),
      });

      const warning = result.warning || (!result.restId ? '未找到编辑页编号，请去 X 文章列表确认。' : '');
      setState({ phase: warning ? 'warning' : 'success', title: item.title, restId: result.restId,
        message: warning || '草稿已保存，正在打开 X 编辑页…' });
      if (!warning && result.restId) navigateToRestId(result.restId);
    } catch (err) {
      setState(s => ({ ...s, phase: 'error', review: err instanceof ReviewRequired, message: uploadErrorMessage(err) }));
    }
  }, [draftId, navigateToRestId]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void run();
    return () => window.clearTimeout(timer.current);
  }, [run]);

  const busy = state.phase === 'uploading';

  return (
    <div className="kx-auto-overlay" onMouseDown={busy ? undefined : onClose}>
      <div className="kx-auto-card" onMouseDown={(e) => e.stopPropagation()}>
        <button className="kx-auto-close" type="button" title="关闭" disabled={busy} onClick={onClose}>
          <CloseIcon size={18} />
        </button>
        <div className={`kx-auto-mark kx-auto-mark-${state.phase}`}>
          {state.phase === 'uploading' ? <LogoIcon size={34} /> : state.phase === 'success' ? <CheckIcon size={24} /> : <AlertIcon size={24} />}
        </div>
        <div className="kx-auto-title">
          {state.phase === 'success' ? '自动上传完成' : state.phase === 'error' ? '上传已暂停' : state.phase === 'warning' ? '请核对草稿' : '正在上传到 X'}
        </div>
        {state.title && <div className="kx-auto-draft">{state.title}</div>}
        {busy && <UploadSteps message={state.message} />}
        <div className="kx-auto-message" role="status">{state.message}</div>
        <div className="kx-auto-id">{draftId ? `ID ${draftId}` : '未提供草稿 ID'}</div>
        {state.phase === 'warning' && <div className="kx-auto-actions">
          <button className="kx-auto-primary" type="button" onClick={() => state.restId ? navigateToRestId(state.restId) : onClose()}>
            {state.restId ? '打开原草稿' : '查看文章列表'}
          </button>
        </div>}
        {state.phase === 'error' && (
          <div className="kx-auto-actions">
            <button className="kx-auto-secondary" type="button" onClick={openDraftBox}>
              打开草稿箱
            </button>
            {!state.review && <button className="kx-auto-primary" type="button" onClick={() => void run()}>
              <RefreshIcon size={16} />
              重试
            </button>}
          </div>
        )}
      </div>
    </div>
  );
}
