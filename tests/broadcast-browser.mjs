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
    res.setHeader('content-type', mime[extname(file)]);
    res.end(await readFile(file));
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
  console.log(`Chromium ${browser.version()}; ${process.platform} ${process.arch}`);
});
after(async () => {
  await browser?.close();
  if (server.listening) await new Promise((done) => server.close(done));
});

test('T13–T16, T19: real demo, mobile viewport, restore, five presets, optional audio, isolated storage', async (t) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  t.after(() => context.close());
  await context.addInitScript(() => {
    const Native = window.AudioContext;
    window.audioOpened = 0;
    window.AudioContext = class extends Native {
      constructor(...args) {
        super(...args);
        window.audioOpened++;
      }
    };
  });
  const page = await context.newPage();
  const errors = [];
  const outside = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => { if (!request.url().startsWith(origin)) outside.push(request.url()); });
  await page.goto(origin + '/broadcast-demo.html');
  await page.waitForFunction(() => !document.getElementById('scenario').disabled);
  assert.equal(await page.locator('#score').textContent(), '0 : 0');
  assert.equal(await page.evaluate(() => audioOpened), 0);
  const field = await page.locator('canvas').boundingBox();
  assert.ok(field.x >= 0 && field.x + field.width <= 391 && field.y + field.height <= 844);
  assert.ok(Math.abs(field.width / field.height - 113 / 76) < 0.02);
  assert.match(await page.locator('#home').textContent(), /Argentina/);
  await page.check('#sound');
  await page.click('#play');
  await page.waitForFunction(() => audioOpened === 1 && document.getElementById('status').textContent === 'В эфире');
  await page.waitForTimeout(210);
  await page.click('#pause');
  const position = await page.evaluate(() => JSON.parse(localStorage.getItem('hophop:broadcast:v1:demo:regular')).playback.position);
  assert.ok(position > 0 && position < 10);
  await page.reload();
  await page.waitForFunction(() => document.getElementById('play').textContent === 'Продолжить');
  assert.equal(await page.locator('#status').textContent(), 'Пауза');
  assert.equal(await page.locator('#sound').isChecked(), true);
  await page.click('#play');
  await page.waitForTimeout(120);
  await page.click('#pause');
  const later = await page.evaluate(() => JSON.parse(localStorage.getItem('hophop:broadcast:v1:demo:regular')).playback.position);
  assert.ok(later > position);
  for (const [scenario, score] of [['regular', '2 : 1'], ['draw', '0 : 0'], ['extra', '3 : 2'],
    ['penalties', '1 : 1'], ['large', '8 : 3']]) {
    await page.selectOption('#scenario', scenario);
    await page.click('#skip');
    assert.equal(await page.locator('#score').textContent(), score);
    assert.ok(await page.locator('#comments li').count() <= 6);
    if (scenario === 'penalties') assert.equal(await page.locator('#penalty-score').textContent(), 'Пен. 5 : 4');
  }
  await page.reload();
  await page.selectOption('#scenario', 'large');
  assert.equal(await page.locator('#score').textContent(), '8 : 3');
  assert.ok(await page.locator('#skip').isDisabled());
  assert.deepEqual(await page.evaluate(async () => (await indexedDB.databases()).map((db) => db.name)), []);
  assert.deepEqual(errors, []);
  assert.deepEqual(outside, []);
});

test('T16–T18: blocked sound cannot stop play and committed football/finance is unchanged', async (t) => {
  const context = await browser.newContext();
  t.after(() => context.close());
  const page = await context.newPage();
  await page.goto(origin + '/broadcast-demo.html');
  const facts = await page.evaluate(async () => {
    const { createCasino } = await import('/finance/casino.mjs');
    const { loadTeams } = await import('/football/index.mjs');
    const { createBroadcast, createAudio, fromCommittedMatch } = await import('/broadcast/index.mjs');
    const casino = await createCasino('local', { name: 'broadcast-finance-check' });
    const id = await casino.createChampionship('world', await loadTeams('world'));
    await casino.prepare(id, 0);
    await casino.placeBet(id, 0, 0, 'X', 1n);
    await casino.start(id, 0);
    const summary = await casino.stageSummary(id, 0);
    const before = await casino.exportBackup();
    const input = fromCommittedMatch(summary, 0, 10);
    const sound = createAudio({
      Context: class extends AudioContext { async resume() { throw new Error('blocked'); } }, storage: null,
    });
    sound.setEnabled(true);
    const { playback } = createBroadcast(input, { storage: localStorage, onEvent: (e) => sound.play(e) });
    const enabled = await sound.resume();
    playback.start();
    await new Promise((done) => setTimeout(done, 180));
    const elapsed = playback.view().position;
    playback.skip();
    playback.destroy();
    sound.close();
    const reopened = createBroadcast(input, { storage: localStorage }).playback;
    const unchanged = (await casino.exportBackup()) === before;
    casino.close();
    return { enabled, elapsed, unchanged, score: reopened.view().stats.score, expected: input.result.finalScore,
      restored: reopened.view().status, wonOrLost: summary.won + summary.lost };
  });
  assert.equal(facts.enabled, false);
  assert.ok(facts.elapsed > 0);
  assert.ok(facts.unchanged);
  assert.deepEqual(facts.score, facts.expected);
  assert.equal(facts.restored, 'skipped');
  assert.equal(facts.wonOrLost, 1);
});

test('T20: sample Canvas 2D frame rate and frame cost over a live headless window', async (t) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  t.after(() => context.close());
  const page = await context.newPage();
  await page.goto(origin + '/broadcast-demo.html');
  const metrics = await page.evaluate(async () => {
    const { loadTeams } = await import('/football/index.mjs');
    const { createBroadcast, drawPitch, matchIdentity } = await import('/broadcast/index.mjs');
    const teams = (await loadTeams('world')).slice(0, 2);
    const canvas = document.querySelector('canvas');
    const render = drawPitch(canvas, matchIdentity(teams));
    const times = [];
    const durations = [];
    const { playback } = createBroadcast({
      matchId: 'perf', seed: 414, teams,
      result: { regulation: [8, 3], extraTime: null, penalties: null, winner: 0 },
    }, { rate: 10, onFrame(scene) {
      const start = performance.now();
      render(scene);
      times.push(start);
      durations.push(performance.now() - start);
    } });
    playback.start();
    await new Promise((done) => setTimeout(done, 1300));
    const frameCount = times.length;
    const fps = (frameCount - 1) * 1000 / (times.at(-1) - times[0]);
    durations.sort((a, b) => a - b);
    playback.pause();
    playback.destroy();
    return { frameCount, fps, p95drawMs: durations[Math.ceil(durations.length * 0.95) - 1],
      width: canvas.width, height: canvas.height };
  });
  assert.ok(metrics.frameCount >= 20, JSON.stringify(metrics));
  assert.ok(metrics.fps >= 18 && metrics.fps <= 35, JSON.stringify(metrics));
  assert.ok(metrics.width > 0 && metrics.height > 0);
  console.log(`T20 single headless sample: ${JSON.stringify(metrics)}`);
});
