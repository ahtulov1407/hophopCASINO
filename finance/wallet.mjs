const version = 1;
const types = new Set([
  'INITIAL_BALANCE', 'MIGRATION', 'RESERVE', 'RELEASE', 'BET_DEBIT', 'PAYOUT',
  'GAME_DEBIT', 'GAME_PAYOUT', 'LOAN', 'REPAYMENT', 'CORRECTION',
]);
const opening = new Set(['INITIAL_BALANCE', 'MIGRATION']);
const singleUse = new Set(['BET_DEBIT', 'PAYOUT', 'GAME_DEBIT', 'GAME_PAYOUT']);
const empty = () => ({ balance: 0n, debt: 0n, reserved: 0n });

export function walletView({ balance, debt, reserved }) {
  return { balance, debt, reserved, available: balance - reserved, capital: balance - debt };
}

function assertWallet({ balance, debt, reserved }) {
  if ([balance, debt, reserved].some((value) => typeof value !== 'bigint' || value < 0n) ||
      reserved > balance) throw new RangeError('Invalid balance, debt or reserve');
}

function validateChange(type, { balance, debt, reserved }) {
  if ([balance, debt, reserved].some((value) => typeof value !== 'bigint')) {
    throw new TypeError('Wallet changes must be BigInt');
  }
  const noDebtOrReserve = debt === 0n && reserved === 0n;
  const allowed = {
    INITIAL_BALANCE: balance > 0n && noDebtOrReserve,
    MIGRATION: balance >= 0n && debt >= 0n && reserved === 0n,
    RESERVE: balance === 0n && debt === 0n && reserved > 0n,
    RELEASE: balance === 0n && debt === 0n && reserved < 0n,
    BET_DEBIT: balance < 0n && debt === 0n && reserved === balance,
    PAYOUT: balance > 0n && noDebtOrReserve,
    GAME_DEBIT: balance < 0n && noDebtOrReserve,
    GAME_PAYOUT: balance > 0n && noDebtOrReserve,
    LOAN: balance > 0n && debt === balance && reserved === 0n,
    REPAYMENT: balance < 0n && debt === balance && reserved === 0n,
    CORRECTION: balance !== 0n || debt !== 0n || reserved !== 0n,
  };
  if (!Object.hasOwn(allowed, type) || !allowed[type]) throw new RangeError('Invalid journal change');
}

function add(wallet, delta) {
  const next = {
    balance: wallet.balance + delta.balance,
    debt: wallet.debt + delta.debt,
    reserved: wallet.reserved + delta.reserved,
  };
  assertWallet(next);
  return next;
}

function sameTotals(a, b) {
  return a?.balance === b.balance && a.debt === b.debt && a.reserved === b.reserved;
}

function seal(previous, entry) {
  const data = JSON.stringify([previous, entry.id, entry.user, entry.type, entry.game, entry.operation,
    entry.delta.balance.toString(), entry.delta.debt.toString(), entry.delta.reserved.toString(),
    entry.seq, entry.at, entry.version]);
  return storageChecksum(data);
}

// Detect accidental storage edits without treating the checksum as authentication.
export function storageChecksum(data) {
  let checksum = 2166136261;
  for (let i = 0; i < data.length; i++) checksum = Math.imul(checksum ^ data.charCodeAt(i), 16777619);
  return (checksum >>> 0).toString(16).padStart(8, '0');
}

// Wallet units are indivisible integers. Currency conversion belongs at the game boundary.
export function openLedger(user, entries = []) {
  if (typeof user !== 'string' || user.length === 0 || !Array.isArray(entries)) {
    throw new TypeError('Invalid ledger');
  }
  let totals = empty();
  let seq = 0;
  let previous = '';
  const ids = new Set();
  const settled = new Map();
  const appended = [];

  function apply(entry, replay) {
    const { id, type, game, operation, delta, at } = entry;
    if (![id, game, operation].every((value) => typeof value === 'string' && value.length) ||
        typeof at !== 'string' || !Number.isFinite(Date.parse(at)) ||
        !types.has(type) || opening.has(type) !== (seq === 0) || ids.has(id)) {
      throw new Error('Invalid or duplicate journal entry');
    }
    validateChange(type, delta);
    const key = (kind) => JSON.stringify([game, operation, kind]);
    if (singleUse.has(type) && settled.has(key(type))) throw new Error('Duplicate debit or payout');
    if (type === 'PAYOUT' && !settled.has(key('BET_DEBIT'))) throw new Error('Payout without a debit');
    if (type === 'GAME_PAYOUT' && !settled.has(key('GAME_DEBIT'))) throw new Error('Payout without a debit');
    const next = add(totals, delta);
    const row = { id, user, type, game, operation, delta: { ...delta }, totals: { ...next }, seq: seq + 1, at, version };
    row.seal = seal(previous, row);
    if (replay && (entry.seq !== seq + 1 || entry.version !== version || entry.user !== user ||
        entry.seal !== row.seal || !sameTotals(entry.totals, next))) throw new Error('Journal integrity check failed');
    totals = next;
    previous = row.seal;
    seq++;
    ids.add(id);
    if (singleUse.has(type)) settled.set(key(type), true);
    if (!replay) appended.push(row);
  }

  for (const entry of entries) apply(entry, true);
  return {
    get wallet() { return walletView(totals); },
    get head() { return { seq, seal: previous }; },
    get appended() { return structuredClone(appended); },
    append({ id, type, game, operation, delta, at = new Date().toISOString() }) {
      apply({ id, type, game, operation, delta, at }, false);
    },
    checkCache(cache) { return sameTotals(cache, totals); },
  };
}
