import assert from 'node:assert/strict';
import test from 'node:test';
import { openLedger } from '../finance/wallet.mjs';
import { potentialPayout } from '../finance/payout.mjs';

function post(ledger, id, type, [balance = 0n, debt = 0n, reserved = 0n] = [], operation = id) {
  ledger.append({
    id, type, game: 'test', operation, delta: { balance, debt, reserved },
    at: '2026-12-28T00:00:00.000Z',
  });
}

test('Payout ceilings use the locked binary probability without monetary precision loss', () => {
  const big = 2n ** 90n + 1n;
  assert.equal(potentialPayout(1n, 0.75), 2n);
  assert.equal(potentialPayout(big, 0.75), (4n * big + 2n) / 3n);
  assert.equal(potentialPayout(big, 1), big);
  assert.equal(potentialPayout(1n, Number.MIN_VALUE), 1n << 1074n);
  assert.equal(potentialPayout(2n ** 53n, 0.1), 90071992547409916n);
  for (const probability of [0, -0.5, 1.01, Infinity, NaN]) {
    assert.throws(() => potentialPayout(1n, probability));
  }
  assert.throws(() => potentialPayout(0n, 0.5));
});

test('Wallet replays an exact ledger and detects a stale cache', () => {
  const ledger = openLedger('local');
  const initial = 2n ** 90n + 1n;
  post(ledger, 'open', 'INITIAL_BALANCE', [initial]);
  post(ledger, 'loan', 'LOAN', [20n, 20n]);
  post(ledger, 'reserve', 'RESERVE', [0n, 0n, 5n], 'bet');
  post(ledger, 'reserve-more', 'RESERVE', [0n, 0n, 3n], 'bet');
  post(ledger, 'release', 'RELEASE', [0n, 0n, -2n], 'bet');
  post(ledger, 'bet-debit', 'BET_DEBIT', [-6n, 0n, -6n], 'bet');
  post(ledger, 'win', 'PAYOUT', [9n], 'bet');
  post(ledger, 'repay', 'REPAYMENT', [-3n, -3n]);
  const replay = openLedger('local', ledger.appended);
  assert.deepEqual(replay.wallet, {
    balance: initial + 20n, debt: 17n, reserved: 0n, available: initial + 20n, capital: initial + 3n,
  });
  assert.equal(replay.checkCache(ledger.wallet), true);
  assert.equal(replay.checkCache({ ...ledger.wallet, balance: 0n }), false);
  assert.deepEqual(replay.appended, []);
});

test('Invalid reserve and duplicate or corrupt journal operations leave the wallet intact', () => {
  const ledger = openLedger('local');
  post(ledger, 'open', 'MIGRATION', [10n, 11n]);
  assert.equal(ledger.wallet.capital, -1n);
  assert.throws(() => post(ledger, 'open2', 'INITIAL_BALANCE', [10n]));
  assert.throws(() => post(ledger, 'open', 'LOAN', [1n, 1n]));
  assert.throws(() => post(ledger, 'too-much', 'RESERVE', [0n, 0n, 11n], 'bet'));
  assert.throws(() => post(ledger, 'too-early', 'PAYOUT', [5n], 'bet'));
  assert.equal(ledger.wallet.balance, 10n);
  post(ledger, 'reserve-all', 'RESERVE', [0n, 0n, 10n], 'bet');
  assert.equal(ledger.wallet.available, 0n);
  post(ledger, 'debit', 'BET_DEBIT', [-10n, 0n, -10n], 'bet');
  post(ledger, 'payout', 'PAYOUT', [17n], 'bet');
  assert.throws(() => post(ledger, 'payout-duplicate', 'PAYOUT', [17n], 'bet'));
  assert.equal(ledger.wallet.balance, 17n);
  const damaged = ledger.appended;
  damaged[1].totals.reserved = 9n;
  assert.throws(() => openLedger('local', damaged), /integrity/);
  assert.throws(() => openLedger('another-user', ledger.appended), /integrity/);
});
