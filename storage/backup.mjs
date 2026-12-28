import { validateSnapshot } from '../finance/profile.mjs';

const version = 1;
const encode = (value) => JSON.stringify(value, (_, item) =>
  typeof item === 'bigint' ? { $bigint: item.toString() } : item);
const decode = (text) => JSON.parse(text, (_, item) => {
  if (!item || typeof item !== 'object' || !Object.hasOwn(item, '$bigint')) return item;
  if (Object.keys(item).length !== 1 || typeof item.$bigint !== 'string' ||
      !/^-?(0|[1-9]\d*)$/.test(item.$bigint)) throw new Error('Invalid backup integer');
  return BigInt(item.$bigint);
});

async function checksum(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function exportSnapshot(snapshot) {
  const payload = encode(snapshot);
  return JSON.stringify({ version, user: snapshot.profile.user, checksum: await checksum(payload), payload });
}

export async function readBackup(text, user) {
  const backup = JSON.parse(text);
  if (backup?.version !== version || backup.user !== user || typeof backup.payload !== 'string' ||
      typeof backup.checksum !== 'string' || (await checksum(backup.payload)) !== backup.checksum) {
    throw new Error('Incompatible or damaged backup');
  }
  const snapshot = decode(backup.payload);
  validateSnapshot(snapshot, user);
  return snapshot;
}
