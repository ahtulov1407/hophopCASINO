import { createCasino } from '../finance/casino.mjs';
import { mountRoyal } from '../royal-ui.mjs';
import { fromCommittedMatch } from '../broadcast/index.mjs';
import { mountBroadcastView } from '../broadcast/view.mjs';
import { cardsView } from '../cards/view.mjs';
import { footballView } from './football-view.mjs';
import { element as el, button, money, stageName } from './ui.mjs';

const $ = (id) => document.getElementById(id);
const views = new Set(['menu', 'family', 'football', 'watch', 'cards']);
const walletFields = ['balance', 'available', 'reserved', 'debt', 'capital'];
let storage;
try { storage = localStorage; } catch { /* Optional display settings only. */ }

function route(query = new URLSearchParams(location.search)) {
  const view = query.get('view');
  const index = (name) => /^\d+$/.test(query.get(name) ?? '') ? Number(query.get(name)) : undefined;
  return { view: views.has(view) ? view : 'menu', t: query.get('t') ?? undefined,
    stage: index('stage'), match: index('match') };
}

function path({ view, t, stage, match }) {
  const url = new URL(location.href);
  for (const [key, value] of Object.entries({ view, t, stage, match })) {
    if (value == null || value === 'menu') url.searchParams.delete(key);
    else url.searchParams.set(key, value);
  }
  return url.href;
}

function wallet(account) {
  for (const key of walletFields) $(`wallet-${key}`).textContent = money(account[key]);
}

function notice(text = '', error = false) {
  const node = $('app-status');
  node.textContent = text;
  node.hidden = !text;
  node.classList.toggle('error', error);
}

async function main() {
  const telegram = window.Telegram?.WebApp;
  telegram?.ready?.();
  telegram?.expand?.();
  const casino = await createCasino(String(telegram?.initDataUnsafe?.user?.id || 'local'));
  if (route().view !== 'cards') await casino.royalCards();
  let state;
  let current;
  let royal;
  const cards = cardsView($('cards-content'), casino, { onWallet: wallet, storage });
  let matchView;
  let generation = 0;
  let busy = false;
  function watchLink() {
    if (current?.view !== 'watch') return;
    const label = $('watch-summary');
    const stage = state.profile.tournaments?.[current.t]?.sport.stages[current.stage];
    label.textContent = stage ? `К итогам · ${stageName(stage.id)}` : 'К чемпионату';
  }
  async function refresh() {
    const latest = await casino.presentation();
    state = latest;
    wallet(state.profile.wallet);
    if (current?.view === 'football') football.render(state);
    watchLink();
  }
  async function show(destination) {
    const ticket = ++generation;
    current = destination;
    document.body.dataset.view = destination.view;
    matchView?.destroy();
    matchView = undefined;
    $('watch-content').replaceChildren();
    for (const name of views) $(`screen-${name}`).hidden = name !== destination.view;
    for (const link of document.querySelectorAll('.masthead [data-view]')) {
      if (link.dataset.view === (destination.view === 'watch' ? 'football' : destination.view)) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    if (destination.view === 'football') football.select(destination.t, destination.stage);
    await refresh();
    if (ticket !== generation) return;
    if (destination.view === 'family') {
      if (!royal) royal = mountRoyal(casino, { onWallet: wallet });
      else await (await royal).refresh();
      await royal;
    } else if (destination.view === 'cards') {
      await cards.refresh();
    } else if (destination.view === 'watch') {
      const { t, stage, match, autoplay } = destination;
      const summaryLink = $('watch-summary');
      summaryLink.href = path({ view: 'football', t, stage });
      const summary = await casino.broadcastMatch(t, stage, match);
      if (ticket !== generation) return;
      matchView = mountBroadcastView($('watch-content'), storage);
      matchView.select(fromCommittedMatch(summary, match, 'royal-football'), autoplay, async () => {
        try {
          if (await casino.revealStage(t, stage, match)) {
            await refresh();
            if (current?.view === 'family' && royal) await (await royal).refresh();
          }
        } catch (error) {
          notice(`Не удалось открыть итоги: ${error.message}`, true);
        }
      });
    }
  }
  async function navigate(destination) {
    if (path(destination) !== location.href) history.pushState(null, '', path(destination));
    window.scrollTo(0, 0);
    try {
      await show(destination);
    } catch (error) {
      if (destination.view === 'watch') {
        const fallback = { view: 'football' };
        history.replaceState(null, '', path(fallback));
        await show(fallback);
      }
      notice(error.message, true);
    }
  }
  async function run(operation) {
    if (busy) return;
    busy = true;
    $('screen-football').inert = true;
    notice('Сохранение…');
    try {
      const destination = await operation();
      notice();
      if (destination?.view) await navigate(destination);
      else await refresh();
    } catch (error) {
      try { await refresh(); } catch { /* Keep the original error. */ }
      notice(`Операция не выполнена: ${error.message}`, true);
    } finally {
      busy = false;
      $('screen-football').inert = false;
    }
  }
  function backup() {
    const file = el('input', { type: 'file', accept: '.json,application/json', hidden: true });
    file.onchange = () => {
      const selected = file.files[0];
      if (!selected) return;
      void run(async () => {
        const replaced = await casino.importBackup(await selected.text(), ({ wallet: account, entries }) =>
          window.confirm(`Заменить текущий кошелёк и чемпионаты копией? Баланс ${money(account.balance)}, операций: ${entries}.`));
        file.value = '';
        if (replaced) return { view: 'football' };
      });
    };
    return el('div', { class: 'action-row' },
      button('Экспорт JSON', () => run(async () => {
        const url = URL.createObjectURL(new Blob([await casino.exportBackup()], { type: 'application/json' }));
        const link = el('a', { href: url, download: 'royal-casino-backup.json' });
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      })),
      button('Импорт JSON', () => file.click()), file);
  }
  const football = footballView($('football-content'), casino, { run, navigate, backup });
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[data-view]');
    if (!link || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (busy) return;
    notice();
    void navigate(route(new URL(link.href).searchParams));
  });
  async function refreshFromBank() {
    if (!current || document.hidden) return;
    try {
      await refresh();
      if (current.view === 'family' && royal) await (await royal).refresh();
      if (current.view === 'cards') await cards.refresh();
    } catch (error) {
      notice(`Кошелёк недоступен: ${error.message}`, true);
    }
  }
  casino.bank.subscribe(() => void refreshFromBank());
  document.addEventListener('visibilitychange', () => void refreshFromBank());
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) void refreshFromBank();
  });
  window.addEventListener('popstate', () => { notice(); void navigate(route()); });
  await navigate(route());
  if (!$('app-status').classList.contains('error')) notice();
}

main().catch((error) => {
  $('screen-menu').hidden = false;
  notice(`Кошелёк недоступен: ${error.message}`, true);
});
