import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import test, { after, before } from 'node:test';

const { chromium } = createRequire(import.meta.url)('playwright');
let browser;
let server;
let url;

before(async () => {
  const socket = createServer();
  await new Promise((resolve) => socket.listen(0, '127.0.0.1', resolve));
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  server = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1'],
    { cwd: new URL('../', import.meta.url), stdio: ['ignore', 'ignore', 'ignore'] });
  url = `http://127.0.0.1:${port}/index.html`;
  for (let i = 0; i < 50; i++) {
    if (await fetch(url).then(({ ok }) => ok, () => false)) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  browser = await chromium.launch({ executablePath: process.env.HOPHOP_CHROMIUM || '/usr/bin/chromium',
    headless: true, args: ['--no-sandbox'] });
});

after(async () => {
  await browser?.close();
  server?.kill();
});

async function open(t) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  t.after(() => context.close());
  await context.route('https://telegram.org/**', (route) => route.abort());
  await context.addInitScript(() => {
    window.Telegram = { WebApp: { initDataUnsafe: { user: { id: 1264 } }, ready() {}, expand() {} } };
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(url + '?view=cards');
  await page.getByRole('button', { name: 'DEAL', exact: true }).waitFor();
  return { context, page };
}

test('Royal Cards UI: local SVG, hidden dealer, reload, orientation and persisted animation setting', async (t) => {
  const { page } = await open(t);
  await page.getByLabel('Скорость').selectOption('instant');
  await page.evaluate(() => {
    const prefix = [0, 5, 14, 21, 8, 24];
    const copy = Array.from({ length: 52 }, (_, i) => i);
    const target = [...prefix, ...copy.filter((i) => !prefix.includes(i))];
    const indices = [];
    for (let i = 51; i > 0; i--) {
      const j = copy.indexOf(target[i]);
      indices.push(j);
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    const original = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = (out) => {
      if (indices.length && out instanceof Uint32Array && out.length === 1) {
        out[0] = indices.shift();
        return out;
      }
      return original(out);
    };
  });
  await page.getByRole('button', { name: 'DEAL', exact: true }).click();
  const hidden = page.getByAltText('Закрытая карта');
  await hidden.waitFor();
  assert.equal(await hidden.evaluate((image) => image.decode().then(() => image.naturalWidth > 0)), true);
  await page.reload();
  await hidden.waitFor();
  assert.equal(await page.getByLabel('Скорость').inputValue(), 'instant');
  await page.setViewportSize({ width: 844, height: 390 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.getByRole('button', { name: 'STAND', exact: true }).click();
  await page.getByRole('button', { name: 'REBET', exact: true }).waitFor();
  assert.equal(await hidden.count(), 0);
  await page.getByRole('button', { name: 'Разобрать решения' }).click();
  await page.getByText('оптимально:', { exact: false }).waitFor();
  assert.match(await page.locator('#wallet-balance').textContent(), /1\D000\D000/);
});

test('Royal Cards finance: stale command, duplicated settlement, expiry, corruption and whole-dollar rounding', async (t) => {
  const { page } = await open(t);
  const proof = await page.evaluate(async () => {
    const { createCasino } = await import('/finance/casino.mjs');
    const casino = await createCasino('1264');
    const tab = await createCasino('1264');
    function fixed(prefix) {
      const original = crypto.getRandomValues.bind(crypto);
      const positions = [];
      const deck = Array.from({ length: 52 }, (_, i) => i);
      const target = [...prefix, ...deck.filter((i) => !prefix.includes(i))];
      for (let i = 51; i > 0; i--) {
        const j = deck.indexOf(target[i]);
        positions.push(j);
        [deck[i], deck[j]] = [deck[j], deck[i]];
      }
      crypto.getRandomValues = (out) => {
        if (positions.length && out instanceof Uint32Array && out.length === 1) {
          out[0] = positions.shift();
          return out;
        }
        return original(out);
      };
      return () => { crypto.getRandomValues = original; };
    }
    let restore = fixed([12, 4, 8, 10]);
    const deal = { type: 'deal', kind: 'blackjack', mode: 'cash', stake: 100, revision: 0 };
    await Promise.all([casino.royalCards(deal), tab.royalCards(deal)]);
    restore();
    const first = await casino.snapshot();
    restore = fixed([0, 5, 14, 21, 8, 24]);
    const active = await casino.royalCards({ ...deal, revision: 1 });
    restore();
    const visible = await casino.presentation();
    const clock = Date.now;
    Date.now = () => active.round.deadline + 1;
    const finished = await tab.royalCards();
    await casino.royalCards({ type: 'move', move: 'stand', revision: 2 });
    Date.now = clock;
    const last = await casino.snapshot();
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open('hophop-casino');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction('profiles', 'readwrite');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      const profiles = tx.objectStore('profiles');
      const read = profiles.get('1264');
      read.onsuccess = () => {
        const profile = read.result;
        profile.cards.round.state.deck[0] = profile.cards.round.state.deck[1];
        profiles.put(profile);
      };
    });
    let corrupted = false;
    try { await casino.royalSpin(5, 1); } catch (error) { corrupted = /Повреждено сохранение/.test(error.message); }
    db.close();
    casino.close();
    tab.close();
    return { first: first.journal.map((row) => row.delta.balance), firstHistory: first.profile.cards.history.length,
      finalHistory: last.profile.cards.history.length, phase: finished.round.phase,
      activeDealer: active.round.dealer, visibleCards: Object.hasOwn(visible.profile, 'cards'), corrupted };
  });
  assert.deepEqual(proof.first, [1000000n, -1n, 3n]);
  assert.equal(proof.firstHistory, 1);
  assert.equal(proof.finalHistory, 2);
  assert.equal(proof.phase, 'COMPLETED');
  assert.deepEqual(proof.activeDealer, [5, null]);
  assert.equal(proof.visibleCards, false);
  assert.equal(proof.corrupted, true);
});

test('Royal Cards Poker UI: variant options, sealed cards, cash ledger and training isolation', async (t) => {
  const { page } = await open(t);
  await page.getByRole('button', { name: 'Poker', exact: true }).click();
  await page.getByLabel('Игра', { exact: true }).selectOption('omaha');
  await page.getByLabel('Места').selectOption('2');
  await page.getByRole('button', { name: 'DEAL', exact: true }).click();
  await page.getByRole('button', { name: 'FOLD', exact: true }).waitFor();
  assert.equal(await page.getByAltText('Закрытая карта').count(), 4);
  await page.reload();
  await page.getByRole('button', { name: 'FOLD', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Итог раздачи' }).waitFor();
  assert.match(await page.locator('#wallet-balance').textContent(), /1\D000\D000/);
  const cash = await page.evaluate(async () => {
    const { createCasino } = await import('/finance/casino.mjs');
    const api = await createCasino('1264');
    let view = await api.royalCards();
    view = await api.royalCards({ ...view.table, type: 'deal', kind: 'poker',
      mode: 'cash', level: 'bronze', revision: view.revision });
    if (view.round.actions) view = await api.royalCards({ type: 'move', move: 'fold', revision: view.revision });
    const data = await api.snapshot();
    api.close();
    return { wallet: data.profile.wallet.balance, moves: data.journal.slice(1).map((row) => row.delta.balance) };
  });
  assert.equal(cash.moves.length, 2);
  assert.equal(cash.moves[0], -1000n);
  assert.equal(cash.wallet, 1000000n + cash.moves[0] + cash.moves[1]);
});

test('Tournament: independent chips, reload after inactivity, blind growth and no payout', async (t) => {
  const { page } = await open(t);
  const result = await page.evaluate(async () => {
    const { createCasino } = await import('/finance/casino.mjs');
    let casino = await createCasino('1264');
    let view = await casino.royalCards();
    const deal = { type: 'deal', kind: 'poker', mode: 'tournament', variant: 'holdem',
      level: 'bronze', seats: 2, difficulty: 'amateur' };
    view = await casino.royalCards({ ...deal, revision: view.revision });
    const first = view.round;
    const clock = Date.now;
    Date.now = () => clock() + 10 * 86_400_000;
    casino.close();
    casino = await createCasino('1264');
    view = await casino.royalCards();
    const unchanged = JSON.stringify(first) === JSON.stringify(view.round);
    const blinds = [];
    for (let hand = 0; hand < 11; hand++) {
      if (hand) view = await casino.royalCards({ ...deal, revision: view.revision });
      blinds.push(view.round.bb);
      if (view.round.actions) view = await casino.royalCards({ type: 'move', move: 'fold', revision: view.revision });
    }
    const snapshot = await casino.snapshot();
    casino.close();
    Date.now = clock;
    return { unchanged, blinds, stacks: view.table.stacks, entries: snapshot.journal.length };
  });
  assert.equal(result.unchanged, true);
  assert.deepEqual(result.blinds, [...Array(10).fill(100), 200]);
  assert.equal(result.stacks.reduce((a, b) => a + b), 20000);
  assert.equal(result.entries, 1);
});
