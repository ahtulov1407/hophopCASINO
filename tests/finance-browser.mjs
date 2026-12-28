import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, resolve, sep } from 'node:path';
import test, { after, before } from 'node:test';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = new URL('../', import.meta.url).pathname;
const mime = { '.mjs': 'text/javascript', '.csv': 'text/csv', '.html': 'text/html', '.css': 'text/css' };
const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (pathname === '/lab') {
    res.setHeader('content-type', 'text/html');
    res.end('<!doctype html><title>BUILD 002 test</title>');
    return;
  }
  const file = resolve(root, '.' + pathname);
  if (!file.startsWith(resolve(root) + sep) || !mime[extname(file)]) {
    res.writeHead(404).end();
    return;
  }
  try {
    const bytes = await readFile(file);
    res.writeHead(200, { 'content-type': mime[extname(file)] }).end(bytes);
  } catch {
    res.writeHead(404).end();
  }
});

let browser;
let origin;
before(async () => {
  await new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', ok);
  });
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({
    executablePath: process.env.HOPHOP_CHROMIUM || '/usr/bin/chromium',
    headless: true, args: ['--no-sandbox'],
  });
  console.log(`Chromium ${browser.version()} on ${process.platform} ${process.arch}`);
});
after(async () => {
  await browser?.close();
  await new Promise((done) => server.close(done));
});

async function laboratory(t) {
  const context = await browser.newContext();
  t.after(() => context.close());
  const page = await context.newPage();
  await page.goto(origin + '/lab');
  await page.evaluate(async () => {
    window.createCasino = (await import('/finance/casino.mjs')).createCasino;
    window.loadTeams = (await import('/football/index.mjs')).loadTeams;
    window.check = (ok, label) => { if (!ok) throw new Error(label); };
    window.rejects = async (fn, regex) => {
      try { await fn(); } catch (error) {
        if (regex.test(error.message)) return;
        throw error;
      }
      throw new Error(`Expected rejection matching ${regex}`);
    };
    window.seeded = (seed) => () => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return (seed >>> 0) / 2 ** 32;
    };
  });
  return { page, context };
}

test('IndexedDB migration, fresh balance, wallet cache repair, journal damage and real Royal Family UI', async (t) => {
  const { page, context } = await laboratory(t);
  await context.route('https://telegram.org/**', (route) => route.abort());
  await page.evaluate(async () => {
    const raw = JSON.stringify({ balance: 250.25, debt: 10.01, history: [
      { date: '2026-12-28', type: 'Вращение', amount: 0.75, balance: 250.25, debt: 10.01 },
    ] });
    localStorage.setItem('royal-family-v1-local', raw);
    const a = await createCasino('local');
    const b = await createCasino('local');
    const [one, two] = await Promise.all([a.snapshot(), b.snapshot()]);
    check(one.journal.length === 1 && two.journal.length === 1, 'Idempotent migration');
    check(one.profile.wallet.balance === 251n && one.profile.wallet.debt === 11n, 'Whole migration');
    check(one.profile.archive.raw === raw && localStorage.getItem('royal-family-v1-local') === raw, 'Legacy preserved');
    const fresh = await createCasino('12345');
    check((await fresh.snapshot()).profile.wallet.balance === 1_000_000n, 'Initial wallet');
    const { transaction, openDatabase, journalRange } = await import('/storage/indexed.mjs');
    const db = await openDatabase();
    await transaction(db, (profiles) => profiles.put({
      ...one.profile, wallet: { ...one.profile.wallet, balance: 444n },
    }));
    check((await a.snapshot()).profile.wallet.balance === 251n, 'Cache restored');
    await rejects(() => transaction(db, (profiles, journal, tx) => {
      profiles.delete('local');
      journal.delete(journalRange('local'));
      tx.abort();
    }), /aborted/);
    check((await a.snapshot()).profile.wallet.balance === 251n, 'Queued profile and journal writes rolled back');
    await transaction(db, (_, journal) => journal.delete(journalRange('12345')));
    await rejects(() => fresh.royalLoan(), /Incomplete/);
    db.close(); a.close(); b.close(); fresh.close();
  });
  await page.goto(origin + '/index.html?view=family');
  await page.waitForFunction(() => document.getElementById('account').textContent.includes('251'));
  assert.equal(await page.locator('#board .cell').count(), 40);
  assert.match(await page.locator('#history').textContent(), /Вращение/);
  page.on('dialog', (dialog) => dialog.accept(dialog.type() === 'prompt' ? '1' : undefined));
  await page.click('#loan');
  await page.waitForFunction(() => document.getElementById('history').textContent.includes('Заём'));
  await page.click('#repay');
  await page.waitForFunction(() => document.getElementById('history').textContent.includes('Погашение'));
  await page.click('#spin');
  await page.waitForFunction(() => document.getElementById('result').textContent.includes('Выплата'));
  const after = await page.evaluate(async () => {
    const casino = await (await import('/finance/casino.mjs')).createCasino('local');
    const snapshot = await casino.snapshot();
    casino.close();
    return { debt: String(snapshot.profile.wallet.debt), types: snapshot.journal.map((entry) => entry.type) };
  });
  assert.equal(after.debt, '1000010');
  assert.ok(after.types.includes('GAME_DEBIT'));
  await page.reload();
  await page.waitForFunction(() => document.getElementById('history').textContent.includes('Погашение'));
});

test('All 67 outcomes, regulation only, and Royal Family whole-dollar ceiling', async (t) => {
  const { page } = await laboratory(t);
  await page.evaluate(async () => {
    const { winningMarkets, marketCategory } = await import('/finance/bets.mjs');
    const covered = new Set();
    for (let a = 0; a <= 7; a++) for (let b = 0; b <= 7; b++) {
      const winners = [...winningMarkets([a, b])];
      check(winners.length === 9, 'Nine markets per score');
      for (const id of winners) {
        marketCategory(id);
        covered.add(id);
        const [type, x, y] = id.split(':');
        check({
          1: a > b, X: a === b, 2: a < b,
          score: x === 'other' ? Math.max(a, b) > 6 : a === +x && b === +y,
          over: a + b > +x, under: a + b < +x, btts: (a > 0 && b > 0) === (x === 'yes'),
        }[type], id);
      }
    }
    check(covered.size === 67, 'Catalog coverage');
    check(winningMarkets([1, 1]).has('X') && winningMarkets([7, 0]).has('score:other'), 'Regulation inputs');
    const { royalPayout } = await import('/royal-family.mjs');
    const board = Array.from({ length: 40 }, (_, i) => i % 4);
    board.splice(0, 8, 0, 0, 0, 0, 1, 2, 1, 2);
    check(royalPayout(board, 5, 1).payout === 1n, 'Round original 0.75 up once');
  });
});

test('Atomic START, reserve edits, two tabs, reload, backups and no-market skip', async (t) => {
  const { page, context } = await laboratory(t);
  const id = await page.evaluate(async () => {
    let fail = false;
    const random = seeded(32);
    const a = await createCasino('local', { rng: () => { if (fail) throw new Error('test interruption'); return random(); } });
    window.a = a;
    const id = await a.createChampionship('world', await loadTeams('world'), 25n);
    const stage = await a.prepare(id, 0);
    const bet = await a.placeBet(id, 0, 0, 'X');
    check(bet.potential >= bet.amount && bet.amount === 25n, 'Base stake');
    const edited = await a.placeBet(id, 0, 0, '1', 17n);
    check(edited.id === bet.id && edited.amount === 17n, 'Same category edit');
    await rejects(() => a.placeBet(id, 0, 0, '2', 0n), /positive/);
    await rejects(() => a.placeBet(id, 0, 1, 'X', 1_000_000n), /reserve/);
    await rejects(() => a.start(id, 0, { skip: true }), /Cancel/);
    await a.cancelBet(id, 0, bet.id);
    await a.placeBet(id, 0, 1, 'X', 1_000_000n);
    check((await a.snapshot()).profile.wallet.available === 0n, 'Entire available balance');
    await rejects(() => a.royalSpin(5, 1), /reserve/);
    check((await a.prepare(id, 0)).prepared[1].markets[0].probability === stage.prepared[1].markets[0].probability,
      'Locked odds survive the rejected operations');
    const before = await a.exportBackup();
    fail = true;
    await rejects(() => a.start(id, 0), /interruption/);
    fail = false;
    check(await a.exportBackup() === before, 'Rollback after attempted debit');
    window.preparedBackup = before;
    return id;
  });
  const other = await context.newPage();
  await other.goto(origin + '/lab');
  await other.evaluate(async () => {
    window.b = await (await import('/finance/casino.mjs')).createCasino('local');
  });
  const [ours, theirs] = await Promise.all([
    page.evaluate(async (id) => (await a.start(id, 0)).at, id),
    other.evaluate(async (id) => (await b.start(id, 0)).at, id),
  ]);
  assert.equal(ours, theirs);
  const state = await page.evaluate(async (id) => {
    const s = await a.snapshot();
    const summary = await a.stageSummary(id, 0);
    check(s.journal.filter((entry) => entry.type === 'BET_DEBIT').length === 1, 'One debit');
    check(s.journal.filter((entry) => entry.type === 'PAYOUT').length === summary.won, 'At most one payout');
    check(summary.totalBet === 1_000_000n && summary.matches.length === 24, 'Stage summary');
    check(summary.balanceAfter === summary.balanceBefore + summary.netResult, 'Summary arithmetic');
    await rejects(() => a.placeBet(id, 0, 0, 'X', 1n), /current/);
    await rejects(() => a.cancelBet(id, 0, summary.matches[1].bets[0].id), /current/);
    const backup = await a.exportBackup();
    check(!await a.importBackup(preparedBackup, () => false), 'Explicit confirmation required');
    check((await a.exportBackup()) === backup, 'Cancelled import changes nothing');
    const invalid = JSON.parse(backup);
    invalid.checksum = '0'.repeat(64);
    await rejects(() => a.importBackup(JSON.stringify(invalid), () => true), /damaged/);
    invalid.version = 2;
    await rejects(() => a.importBackup(JSON.stringify(invalid), () => true), /Incompatible/);
    const { exportSnapshot } = await import('/storage/backup.mjs');
    s.profile.wallet.reserved = 1n;
    const inconsistent = await exportSnapshot(s);
    await rejects(() => a.importBackup(inconsistent, () => true), /integrity/);
    return { backup, preparedBackup, journalSize: s.journal.length };
  }, id);
  await page.reload();
  await page.evaluate(async ({ id, state }) => {
    const { createCasino } = await import('/finance/casino.mjs');
    const a = await createCasino('local');
    if (await a.exportBackup() !== state.backup) throw new Error('State lost on reload');
    const copy = await createCasino('local', { name: 'finance-restore' });
    if (!await copy.importBackup(state.preparedBackup, () => true)) throw new Error('Backup import failed');
    const reserved = await copy.snapshot();
    if (reserved.profile.wallet.reserved !== 1_000_000n) throw new Error('Prepared reserve lost');
    await copy.importBackup(state.backup, () => true);
    await copy.start(id, 0);
    if (await copy.exportBackup() !== state.backup) throw new Error('Completed stage repeated');
    const old = Number.prototype.toFixed;
    Number.prototype.toFixed = () => { throw new Error('Skip calculated markets'); };
    try { await a.start(id, 1, { skip: true }); } finally { Number.prototype.toFixed = old; }
    const skipped = await a.snapshot();
    if (skipped.journal.length !== state.journalSize || !skipped.profile.tournaments[id].sport.stages[1].skipped) {
      throw new Error('Skip wrote financial operations or did not advance');
    }
    copy.close(); a.close();
  }, { id, state });
});

test('Playoff settlement pays regulation wins even when extra time changes the score', async (t) => {
  const { page } = await laboratory(t);
  await page.evaluate(async () => {
    const random = seeded(153);
    const forced = [];
    const casino = await createCasino('local', { rng: () => forced.length ? forced.shift() : random() });
    const id = await casino.createChampionship('champions', await loadTeams('champions'));
    for (let i = 0; i < 8; i++) await casino.start(id, i, { skip: true });
    await casino.prepare(id, 8);
    for (const outcome of ['X', 'score:0:0', 'under:0.5', 'btts:no']) {
      await casino.placeBet(id, 8, 0, outcome, 1n);
    }
    forced.push(...Array(6).fill(0.5), 0.99999, 0.99999, 0, 0.99999, 0.99999);
    await casino.start(id, 8);
    const first = (await casino.stageSummary(id, 8)).matches[0];
    check(first.result.regulation.join() === '0,0' && first.result.finalScore.join() === '1,0',
      'Forced regulation draw and extra-time goal');
    check(first.bets.every((bet) => bet.state === 'WON' && bet.payout === bet.potential), 'Regulation payouts');
    casino.close();
    const empty = await createCasino('21', { legacy: () => '{"balance":0,"debt":0,"history":[]}' });
    const withoutBets = await empty.createChampionship('champions', await loadTeams('champions'));
    const round = await empty.start(withoutBets, 0, { skip: true });
    check(round.balanceAfter === 0n && round.skipped, 'Championship can progress at zero balance');
    empty.close();
  });
});

for (const [format, matches, stages] of [['world', 104, 9], ['champions', 167, 13]]) {
  test(`${format}: full championship with bets, shared wallet and measured persistence`, async (t) => {
    const { page } = await laboratory(t);
    const measured = await page.evaluate(async ({ format, matches, stages }) => {
      const casino = await createCasino('local', { rng: seeded(20261228) });
      const id = await casino.createChampionship(format, await loadTeams(format));
      const entriesBefore = (await casino.snapshot()).journal.length;
      let totalMatches = 0;
      let won = 0;
      let lost = 0;
      let preparationMs;
      let transactionMs;
      for (let i = 0; i < stages; i++) {
        const started = performance.now();
        const stage = await casino.prepare(id, i);
        if (i === 0) preparationMs = performance.now() - started;
        totalMatches += stage.fixtures.length;
        const outcomes = ['X', 'score:other', 'over:1.5', 'btts:yes'];
        for (const outcome of outcomes) await casino.placeBet(id, i, 0, outcome, 1n);
        const before = performance.now();
        const summary = await casino.start(id, i);
        if (i === 0) transactionMs = performance.now() - before;
        check(summary.totalBet === 4n && summary.won + summary.lost === 4, 'All four bets settled');
        won += summary.won;
        lost += summary.lost;
      }
      const before = performance.now();
      const { profile, journal } = await casino.snapshot();
      const recoveryMs = performance.now() - before;
      const tournament = profile.tournaments[id];
      check(totalMatches === matches && tournament.sport.cursor === stages && tournament.sport.champion,
        'Championship completed');
      check(journal.length === entriesBefore + 8 * stages + won && won > 0 && lost > 0, 'Settled ledger');
      check(profile.wallet.reserved === 0n && tournament.bets.length === 4 * stages, 'No open bets');
      const spent = await casino.royalSpin(5, 1);
      check(spent.wallet.balance === profile.wallet.balance - 5n + spent.payout, 'Shared wallet');
      const newId = await casino.createChampionship(format, await loadTeams(format));
      const next = await casino.snapshot();
      check(next.profile.wallet.balance === spent.wallet.balance && next.profile.tournaments[id] &&
        next.profile.active === newId, 'Wallet and history retained');
      const bytes = (value) => new TextEncoder().encode(JSON.stringify(value,
        (_, item) => typeof item === 'bigint' ? item.toString() : item)).byteLength;
      const { potentialPayout } = await import('/finance/payout.mjs');
      const { winningMarkets } = await import('/finance/bets.mjs');
      const financialStart = performance.now();
      for (const bet of tournament.bets) {
        potentialPayout(bet.amount, bet.probability);
        winningMarkets(tournament.sport.stages[bet.stage].results[bet.match].result.regulation);
      }
      const financialMs = performance.now() - financialStart;
      casino.close();
      return { preparationMs, transactionMs, recoveryMs, financialMs,
        tournamentBytes: bytes(tournament), journalBytes: bytes(journal), bets: 4 * stages, won, lost };
    }, { format, matches, stages });
    console.log(`${format}: ${JSON.stringify(measured)}`);
  });
}

test('Royal Family R03 shares the existing bank and settles each operation once', async (t) => {
  const { page, context } = await laboratory(t);
  await context.route('https://telegram.org/**', (route) => route.abort());
  await page.evaluate(async () => {
    localStorage.setItem('royal-family-v1-local', JSON.stringify({ balance: 450, debt: 0, history: [] }));
    localStorage.setItem('royal-family-r03-test-local', '{"balance":"999999","debt":"17","history":[]}');
    const casino = await createCasino('local');
    const other = await createCasino('local');
    const { connectRoyalBank } = await import('/royal-slots/bank.mjs');
    const r03 = await connectRoyalBank('local');

    check((await r03.account()).wallet.balance === 450n, 'Existing casino account');
    localStorage.setItem('royal-family-v1-12345', JSON.stringify({ balance: 450, debt: 0, history: [] }));
    const withoutDebt = await connectRoyalBank('12345');
    const free = await withoutDebt.spin('first', 10, 5);
    check(free.interest === 0n && free.wallet.debt === 0n, 'No interest without debt');
    check(free.wallet.balance === 400n + free.payout, 'Debit and payout settled in whole dollars');

    const [loan, duplicateLoan] = await Promise.all([
      r03.loan('loan'), other.bank.loan('loan'),
    ]);
    check(!loan.duplicate && duplicateLoan.duplicate && duplicateLoan.wallet.debt === 1_000_000n, 'Loan once across connections');
    const unsettled = await casino.snapshot();
    await rejects(() => casino.bank.settleSpin('royal-family', 'aborted', 20n, () => ({ payout: -1n })), /Expected whole/);
    check((await casino.snapshot()).journal.length === unsettled.journal.length, 'Failed outcome leaves no debit');
    const [spin, replay] = await Promise.all([
      r03.spin('second', 25, 5), r03.spin('second', 25, 5),
    ]);
    check(spin.interest === 2n && replay.duplicate, '1% rounds upward and the operation is not repeated');
    const settled = await other.snapshot();
    const rows = settled.journal.filter((entry) => entry.operation === 'second');
    check(rows.filter((entry) => entry.type === 'GAME_DEBIT').length === 1 &&
      rows.filter((entry) => entry.type === 'GAME_PAYOUT').length === Number(spin.payout > 0n) &&
      rows.filter((entry) => entry.delta.debt === 2n).length === 1, 'Atomic shared journal');
    check(settled.profile.wallet.balance === loan.wallet.balance - 125n + spin.payout &&
      settled.profile.wallet.debt === 1_000_002n, 'Shared balance and debt');
    const repaid = await r03.repay('repayment', 500n);
    const replayRepay = await other.bank.repay('repayment', 500n);
    check(repaid.wallet.debt === 999_502n && replayRepay.duplicate, 'Repayment once');
    await rejects(() => r03.repay('repayment', 501n), /already in use/);
    check(localStorage.getItem('royal-family-r03-test-local') === '{"balance":"999999","debt":"17","history":[]}', 'Experimental data untouched');
    casino.close();
    other.close();
  });

  await page.goto(origin + '/royal-slots/index.html');
  await page.waitForFunction(() => document.getElementById('account').textContent.includes('999'));
  await page.reload();
  await page.waitForFunction(() => document.getElementById('account').textContent.includes('999'));
  const r03Account = await page.locator('#account').textContent();
  const football = await context.newPage();
  await football.goto(origin + '/index.html?view=football');
  await football.waitForFunction(() => document.getElementById('wallet-debt').textContent.includes('999'));
  await page.bringToFront();
  await page.locator('#mode').selectOption('10');
  await page.locator('#spin').click();
  await page.waitForFunction(() => document.getElementById('result').textContent.includes('Проценты: $1'));
  assert.notEqual(await page.locator('#account').textContent(), r03Account);
  await football.bringToFront();
  await football.waitForFunction(() => document.getElementById('wallet-debt').textContent.replace(/\D/g, '') === '999503');
  await page.getByRole('link', { name: 'HopHopFootball' }).click();
  await page.waitForFunction(() => document.getElementById('wallet-debt').textContent.replace(/\D/g, '') === '999503');
});
