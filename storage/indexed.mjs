import { openLedger } from '../finance/wallet.mjs';

export const schemaVersion = 1;
const initialBalance = 1_000_000n;
const zero = { balance: 0n, debt: 0n, reserved: 0n };

function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function openDatabase(name = 'hophop-casino') {
  const pending = indexedDB.open(name, schemaVersion);
  pending.onupgradeneeded = () => {
    pending.result.createObjectStore('profiles', { keyPath: 'user' });
    pending.result.createObjectStore('journal', { keyPath: ['user', 'seq'] });
  };
  const db = await new Promise((resolve, reject) => {
    pending.onsuccess = () => resolve(pending.result);
    pending.onerror = () => reject(pending.error);
    pending.onblocked = () => {
      pending.onsuccess = () => pending.result.close();
      reject(new Error('Close other tabs before updating storage'));
    };
  });
  db.onversionchange = () => db.close();
  return db;
}

function legacyAmount(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 ||
      !Number.isSafeInteger(Math.ceil(value))) throw new Error('Invalid legacy money');
  return BigInt(Math.ceil(value));
}

function initialize(user, legacy) {
  const key = `royal-family-v1-${user}`;
  const raw = legacy(key);
  const source = raw === null ? null : JSON.parse(raw);
  if (raw !== null && (!source || !Array.isArray(source.history))) throw new Error('Invalid Royal Family save');
  const ledger = openLedger(user);
  const archive = source ? { key, user, raw } : null;
  ledger.append({
    id: 'opening', operation: 'opening', game: source ? 'royal-family' : 'casino',
    type: source ? 'MIGRATION' : 'INITIAL_BALANCE',
    delta: source
      ? { ...zero, balance: legacyAmount(source.balance), debt: legacyAmount(source.debt) }
      : { ...zero, balance: initialBalance },
  });
  return {
    ledger,
    profile: { user, version: schemaVersion, archive, tournaments: {}, active: null,
      wallet: ledger.wallet, journalHead: ledger.head },
  };
}

export function journalRange(user) {
  return IDBKeyRange.bound([user, 1], [user, Number.MAX_SAFE_INTEGER]);
}

export async function transaction(db, work) {
  const tx = db.transaction(['profiles', 'journal'], 'readwrite');
  const completed = new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error ?? new Error('Storage transaction aborted'));
  });
  // Register immediately, including while waiting for queued reads.
  completed.catch(() => {});
  try {
    const value = await work(tx.objectStore('profiles'), tx.objectStore('journal'), tx);
    await completed;
    return value;
  } catch (error) {
    try { tx.abort(); } catch { /* Already aborted or completed. */ }
    await completed.catch(() => {});
    throw error;
  }
}

export async function access(db, user, legacy, validate, action, onCommit) {
  let changed = false;
  const value = await transaction(db, async (profiles, history) => {
    const [existing, entries] = await Promise.all([
      request(profiles.get(user)), request(history.getAll(journalRange(user))),
    ]);
    if (Boolean(existing) !== Boolean(entries.length)) throw new Error('Incomplete wallet storage');
    let profile;
    let ledger;
    if (existing) {
      profile = existing;
      ledger = openLedger(user, entries);
      validate(profile, ledger.wallet, entries);
    } else {
      ({ profile, ledger } = initialize(user, legacy));
    }
    const repair = !ledger.checkCache(profile.wallet) ||
      profile.wallet.available !== ledger.wallet.available || profile.wallet.capital !== ledger.wallet.capital;
    profile.wallet = ledger.wallet;
    const result = action(profile, ledger, entries);
    const appended = ledger.appended;
    profile.wallet = ledger.wallet;
    profile.journalHead = ledger.head;
    if (result.changed || repair || appended.length) {
      validate(profile, profile.wallet, [...entries, ...appended]);
      changed = true;
      profiles.put(profile);
      for (const entry of appended) history.add(entry);
    }
    return result.value;
  });
  if (changed) onCommit?.();
  return value;
}

export async function replaceBackup(db, user, snapshot, beforeReplace) {
  return transaction(db, async (profiles, history) => {
    if (beforeReplace) beforeReplace(await request(profiles.get(user)));
    history.delete(journalRange(user));
    for (const entry of snapshot.journal) history.add(entry);
    profiles.put(snapshot.profile);
  });
}
