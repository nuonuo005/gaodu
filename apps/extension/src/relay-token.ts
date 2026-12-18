import { DEFAULT_RELAY_BASE, normalizeRelayBase } from '@kaitox/relay-protocol';

// Never send a saved token to a different relay. Sync cleanup is an explicit
// user action because deleting a synced key also affects other devices.
export async function localToken(base: string): Promise<string | undefined> {
  const record = (await chrome.storage.local.get('gaoduRelay')).gaoduRelay;
  if (record) return record.base === normalizeRelayBase(base) ? record.token || undefined : undefined;
  const legacy = await chrome.storage.sync.get(['relayToken','relayBase']);
  if (!legacy.relayToken || normalizeRelayBase(legacy.relayBase || DEFAULT_RELAY_BASE) !== normalizeRelayBase(base)) return;
  await saveLocalToken(base, legacy.relayToken);
  return legacy.relayToken;
}

export async function saveLocalToken(base: string, token: string) {
  const record = {base:normalizeRelayBase(base), token:token.trim()};
  await chrome.storage.local.set({gaoduRelay:record});
  const saved = (await chrome.storage.local.get('gaoduRelay')).gaoduRelay;
  if (saved?.base !== record.base || saved.token !== record.token) throw new Error('中继配置未保存');
}
