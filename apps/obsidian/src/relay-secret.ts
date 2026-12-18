import type { SecretStorage } from 'obsidian';

export function migrateRelayToken(data: Record<string, unknown>, store: SecretStorage) {
  if (typeof data.relayToken !== 'string') return;
  const value = data.relayToken.trim();
  if (value) {
    const id = 'gaodu-relay-' + crypto.randomUUID();
    store.setSecret(id, value);
    if (store.getSecret(id) !== value) throw new Error('中继密钥迁移未完成，原配置已保留。');
    data.relaySecretId = id;
  }
  delete data.relayToken;
}
