import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, resolve, sep } from 'node:path';
import test, { after, before } from 'node:test';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = resolve(new URL('../', import.meta.url).pathname);
const mime = { '.mjs': 'text/javascript', '.csv': 'text/csv', '.html': 'text/html', '.css': 'text/css' };
const server = createServer(async (req, res) => {
  const file = resolve(root, '.' + new URL(req.url, 'http://localhost').pathname);
  try {
    if (!file.startsWith(root + sep) || !mime[extname(file)]) throw new Error('Unsupported asset');
    res.setHeader('content-type', mime[extname(file)]).end(await readFile(file));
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
  console.log(`BUILD 004 Chromium ${browser.version()}, ${process.platform} ${process.arch}`);
});
after(async () => {
  await browser?.close();
  if (server.listening) await new Promise((done) => server.close(done));
});

async function open(t, viewport, telegram) {
  const context = await browser.newContext({ viewport, acceptDownloads: true });
  t.after(() => context.close());
  await context.route('https://telegram.org/**', (route) => route.abort());
  if (telegram) await context.addInitScript(() => {
    window.telegramCalls = [];
    window.Telegram = { WebApp: {
      initDataUnsafe: { user: { id: 4242 } },
      ready: () => telegramCalls.push('ready'), expand: () => telegramCalls.push('expand'),
    } };
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(origin + '/index.html');
  await page.locator('#screen-menu').waitFor();
  return page;
}

const shown = (page, selector, text) => page.waitForFunction(({ selector, text }) =>
  document.querySelector(selector)?.textContent.includes(text), { selector, text });
const getWallet = (page, key, value) => page.waitForFunction(({ key, value }) =>
  document.getElementById(`wallet-${key}`).textContent.replace(/\s/g, '') === '$' + value, { key, value });

async function stored(page, backup = false) {
  return page.evaluate(async (backup) => {
    const { createCasino } = await import('/finance/casino.mjs');
    const casino = await createCasino(String(window.Telegram?.WebApp?.initDataUnsafe?.user?.id || 'local'));
    try { return await (backup ? casino.exportBackup() : casino.snapshot()); } finally { casino.close(); }
  }, backup);
}

async function bet(page, choice, amount, reserve) {
  await page.selectOption('#outcome', choice);
  await page.fill('#bet-amount', String(amount));
  assert.match(await page.locator('#bet-preview').textContent(), /Коэффициент \d+\.\d{2} · Потенциальная выплата \$/);
  await page.click('#confirm-bet');
  await getWallet(page, 'reserved', reserve);
}

test('T01–T16, T19: mobile menu, two games, 67 markets, bets, committed broadcast, reload and skips', async (t) => {
  const page = await open(t, { width: 390, height: 844 }, true);
  await getWallet(page, 'balance', 1_000_000);
  assert.deepEqual(await page.evaluate(() => telegramCalls), ['ready', 'expand']);
  await page.click('.masthead [data-view=football]');
  assert.match(await page.locator('#football-content').textContent(), /48 сборных · 104 матча/);
  assert.match(await page.locator('#football-content').textContent(), /36 клубов · 167 матчей/);
  await page.click('[data-format=world]');
  await page.waitForSelector('#calendar');
  assert.equal(await page.locator('#calendar option').count(), 9);
  assert.equal(await page.locator('#stage-match option').count(), 24);
  await page.click('[data-tab=tables]');
  assert.equal(await page.locator('#football-content table').count(), 12);
  await page.click('[data-tab=teams]');
  assert.equal(await page.locator('#football-content tbody tr').count(), 48);
  await page.click('[data-tab=matches]');
  await page.selectOption('#stage-match', '3');
  await page.click('#prepare-stage');
  await page.waitForSelector('#outcome');
  assert.deepEqual(await page.locator('#outcome optgroup').evaluateAll((groups) => groups.map((group) => group.children.length)),
    [3, 50, 12, 2]);
  assert.equal(await page.locator('#outcome option').count(), 67);
  await bet(page, 'X', 12, 12);
  const first = await stored(page);
  const id = first.profile.active;
  assert.equal(first.profile.user, '4242');
  const original = first.profile.tournaments[id].bets[0];
  assert.equal(original.match, 3);
  await bet(page, '1', 17, 17);
  const edited = (await stored(page)).profile.tournaments[id].bets;
  assert.equal(edited.length, 1);
  assert.equal(edited[0].id, original.id);
  assert.equal(edited[0].amount, 17n);
  assert.ok(await page.locator('#skip-stage').isDisabled());
  await page.getByRole('button', { name: /^Отменить:/ }).click();
  await getWallet(page, 'reserved', 0);
  await bet(page, 'score:0:0', 10, 10);
  await bet(page, 'over:0.5', 15, 25);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const prepared = await stored(page, true);
  await page.reload();
  await getWallet(page, 'reserved', 25);
  await page.waitForSelector('#outcome');
  assert.equal(await page.locator('#outcome option').count(), 67);
  assert.equal(await stored(page, true), prepared);

  await page.click('.masthead [data-view=family]');
  await page.waitForFunction(() => document.querySelectorAll('#board .cell').length === 40);
  await getWallet(page, 'reserved', 25);
  await page.click('#spin');
  await shown(page, '#result', 'Выплата');
  assert.ok((await stored(page)).journal.some(({ type }) => type === 'GAME_DEBIT'));
  await page.click('.masthead [data-view=menu]');
  await page.locator('#screen-menu').waitFor();
  await getWallet(page, 'reserved', 25);
  await page.click('.masthead [data-view=football]');
  await page.selectOption('#stage-match', '3');
  const pair = await page.locator('#stage-match option:checked').textContent();
  await page.click('#start-stage');
  await page.waitForURL(/view=watch.*match=3/);
  await shown(page, '#status', 'В эфире');
  const settled = await stored(page);
  const stage = settled.profile.tournaments[id];
  assert.equal(stage.sport.cursor, 1);
  assert.equal(stage.checkpoints[0].totalBet, 25n);
  assert.equal(stage.checkpoints[0].won, 1);
  assert.equal(stage.checkpoints[0].lost, 1);
  assert.equal(stage.checkpoints[0].totalPayout, stage.bets.find(({ state }) => state === 'WON').potential);
  assert.equal(settled.profile.wallet.reserved, 0n);
  assert.deepEqual(settled.profile.pendingReveal, { tournament: id, stage: 0, match: 3 });
  const { pendingReveal, ...durable } = settled.profile;

  await page.setViewportSize({ width: 844, height: 390 });
  const field = await page.locator('#pitch').boundingBox();
  assert.ok(field.width / field.height > 1.45 && field.width / field.height < 1.53);
  assert.ok(field.width <= 844 && field.height <= 390);
  await page.click('#pause');
  await shown(page, '#status', 'Пауза');
  await page.reload();
  await shown(page, '#play', 'Продолжить');
  await page.click('#play');
  await shown(page, '#status', 'В эфире');
  await page.click('#skip');
  await shown(page, '#status', 'Показ пропущен');
  await page.click('#watch-summary');
  await page.waitForSelector('#match-results');
  assert.equal(await page.locator('#match-results li').count(), 24);
  assert.match(await page.locator('#match-results').textContent(), new RegExp(pair.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.equal(await page.locator('[data-bet-state=WON]').count(), 1);
  assert.equal(await page.locator('[data-bet-state=LOST]').count(), 1);
  await page.getByRole('button', { name: `Смотреть: ${pair}` }).click();
  await shown(page, '#status', 'Показ пропущен');
  const revealed = await stored(page);
  assert.deepEqual(revealed.profile, durable);
  assert.deepEqual(revealed.journal, settled.journal);
  await page.click('#watch-summary');
  await page.click('#current-stage');
  await page.click('#start-stage');
  await shown(page, '#status', 'В эфире');
  await page.click('#skip');
  await page.click('#watch-summary');
  await page.click('#current-stage');
  await page.click('#skip-stage');
  await page.waitForSelector('#match-results');
  const progressed = await stored(page);
  assert.equal(progressed.journal.length, settled.journal.length);
  assert.equal(progressed.profile.tournaments[id].checkpoints[1].totalBet, 0n);
  assert.equal(progressed.profile.tournaments[id].checkpoints[2].skipped, true);
});

test('T03–T05, T10, T12–T18: both championships finish in the UI, history and JSON backup survive', async (t) => {
  const page = await open(t, { width: 1280, height: 800 });
  await page.click('.masthead [data-view=football]');
  for (const [format, teams, games, stages, league] of [['world', 48, 104, 9, 3], ['champions', 36, 167, 13, 8]]) {
    await page.click(`[data-format=${format}]`);
    await page.waitForFunction((count) => document.querySelectorAll('#calendar option').length === count, stages);
    assert.equal(await page.locator('#calendar option').count(), stages);
    await page.click('[data-tab=teams]');
    assert.equal(await page.locator('#football-content tbody tr').count(), teams);
    await page.click('[data-tab=matches]');
    for (let i = 0; i < stages; i++) {
      await page.click('#skip-stage');
      await page.waitForSelector('#match-results');
      if (i === league - 1) {
        await page.click('[data-tab=bracket]');
        assert.ok(await page.locator('.round-card li').count() > 0);
        await page.click('[data-tab=matches]');
      }
      if (i < stages - 1) await page.click('#current-stage');
    }
    await shown(page, '#champion', 'Победитель');
    const snapshot = await stored(page);
    const tournament = snapshot.profile.tournaments[snapshot.profile.active];
    assert.equal(tournament.sport.stages.flatMap(({ results }) => results).length, games);
    assert.ok(tournament.sport.champion);
    assert.equal(snapshot.profile.wallet.balance, 1_000_000n);
  }
  await page.click('[data-tab=history]');
  assert.equal(await page.getByRole('button', { name: 'Открыть', exact: true }).count(), 2);
  await page.getByRole('button', { name: 'Открыть', exact: true }).last().click();
  await shown(page, '#champion', 'Победитель');
  await page.click('[data-tab=history]');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Экспорт JSON' }).click()]);
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const buffer = Buffer.concat(chunks);
  assert.equal(JSON.parse(buffer).user, 'local');
  const restored = await open(t, { width: 800, height: 600 });
  await restored.click('.masthead [data-view=football]');
  await restored.click('[data-tab=history]');
  restored.once('dialog', (dialog) => dialog.accept());
  await restored.locator('input[type=file]').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer });
  await shown(restored, '#champion', 'Победитель');
  await restored.click('[data-tab=history]');
  assert.equal(await restored.getByRole('button', { name: 'Открыть', exact: true }).count(), 2);
  assert.equal(await stored(restored, true), buffer.toString());
});

test('B004-D01: a pending broadcast masks the committed payout across games, routes, tabs and reload', async (t) => {
  const page = await open(t, { width: 1100, height: 800 });
  await page.click('.masthead [data-view=football]');
  await page.click('[data-format=world]');
  await page.click('#prepare-stage');
  await bet(page, 'score:0:0', 500_000, 500_000);
  await bet(page, 'over:0.5', 500_000, 1_000_000);
  await page.click('#start-stage');
  await shown(page, '#status', 'В эфире');
  await getWallet(page, 'balance', 0);
  await getWallet(page, 'available', 0);
  await getWallet(page, 'reserved', 0);
  await getWallet(page, 'capital', 0);
  const watch = page.url();
  const committed = await stored(page);
  const id = committed.profile.active;
  assert.ok(committed.profile.wallet.balance > 0n);
  assert.deepEqual(committed.profile.pendingReveal, { tournament: id, stage: 0, match: 0 });

  await page.click('#watch-summary');
  await page.waitForSelector('#resume-stage-broadcast');
  assert.equal(await page.locator('#match-results, [data-tab=history], [data-tab=tables], #champion').count(), 0);
  const access = await page.evaluate(async (id) => {
    const { createCasino } = await import('/finance/casino.mjs');
    const casino = await createCasino('local');
    const rejects = (action) => action().then(() => false, () => true);
    try {
      return {
        summary: await rejects(() => casino.stageSummary(id, 0)),
        export: await rejects(() => casino.exportBackup()),
        otherMatch: await rejects(() => casino.broadcastMatch(id, 0, 1)),
        nextStage: await rejects(() => casino.start(id, 1, { skip: true })),
        spin: await rejects(() => casino.royalSpin(25, 10)),
        start: await casino.start(id, 0, { watchMatch: 0 }),
      };
    } finally { casino.close(); }
  }, id);
  assert.deepEqual(access, { summary: true, export: true, otherMatch: true, nextStage: true, spin: true,
    start: { tournament: id, stage: 0, match: 0 } });
  assert.deepEqual((await stored(page)).journal, committed.journal);

  await page.click('.masthead [data-view=menu]');
  await getWallet(page, 'balance', 0);
  const other = await page.context().newPage();
  await other.goto(origin + '/index.html?view=family');
  await getWallet(other, 'balance', 0);
  await other.waitForFunction(() => document.getElementById('account').textContent.includes('Баланс: $0'));
  assert.ok(await other.locator('#spin').isDisabled());
  assert.ok(await other.locator('#loan').isEnabled());
  other.on('dialog', (dialog) => dialog.accept());
  await other.click('#loan');
  await getWallet(other, 'balance', 1_000_000);
  const history = (await other.locator('#history').textContent()).replace(/\s/g, '');
  assert.match(history, /баланс1000000\|долг1000000/);
  assert.equal((await stored(other)).profile.wallet.balance, committed.profile.wallet.balance + 1_000_000n);
  await other.close();

  await page.goto(watch.replace('match=0', 'match=1'));
  await page.waitForSelector('#resume-stage-broadcast');
  assert.equal(await page.locator('#pitch').count(), 0);
  await page.click('#resume-stage-broadcast');
  await shown(page, '#play', 'Продолжить');
  await page.reload();
  await shown(page, '#play', 'Продолжить');
  await getWallet(page, 'balance', 1_000_000);
  await page.click('#skip');
  await getWallet(page, 'balance', Number(committed.profile.wallet.balance + 1_000_000n));
  await page.click('#watch-summary');
  await page.waitForSelector('#match-results');
  assert.equal(await page.locator('[data-bet-state=WON]').count(), 1);
  const revealed = await stored(page);
  assert.equal(revealed.profile.pendingReveal, undefined);
  assert.deepEqual(revealed.journal.slice(0, -1), committed.journal);
  assert.equal(revealed.journal.at(-1).type, 'LOAN');
});

test('B004-D01/D02: natural playback reveals once, and the team UI omits UNP', async (t) => {
  const page = await open(t, { width: 1000, height: 800 });
  await page.clock.install();
  await page.click('.masthead [data-view=football]');
  await page.click('[data-format=world]');
  await page.click('[data-tab=teams]');
  assert.deepEqual(await page.locator('#football-content th').allTextContents(), ['Команда', 'ATK', 'DEF', 'STB', 'FRM']);
  assert.equal(await page.locator('#football-content tbody tr').count(), 48);
  assert.doesNotMatch(await page.locator('#football-content').textContent(), /UNP|25–90/);
  const initial = await stored(page);
  assert.deepEqual(initial.profile.tournaments[initial.profile.active].sport.teams.Russia.UNP, [25, 90]);
  await page.click('[data-tab=matches]');
  await page.click('#start-stage');
  await shown(page, '#status', 'В эфире');
  const before = await stored(page);
  assert.ok(before.profile.pendingReveal);
  await page.clock.fastForward(251_000);
  await shown(page, '#status', 'Матч завершён');
  await shown(page, '#watch-summary', 'К итогам');
  const complete = await stored(page);
  assert.equal(complete.profile.pendingReveal, undefined);
  assert.deepEqual(complete.journal, before.journal);
  await page.reload();
  await shown(page, '#status', 'Матч завершён');
  assert.deepEqual(await stored(page), complete);
});
