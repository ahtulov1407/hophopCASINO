import { button, element as el, money, readings, table } from '../integration/ui.mjs';
import { cardLabel, rank, suit } from './deck.mjs';
import { points } from './blackjack.mjs';
import { variants, levels } from './poker.mjs';
import { assessment, coaching, difficulties } from './coach.mjs';
import { combinationNames } from './poker-rank.mjs';
import { asCsv, summarize } from './analytics.mjs';
import { cardAudio } from './audio.mjs';

const settingsKey = 'royal-cards:settings';
const stakeLimit = Math.floor(Number.MAX_SAFE_INTEGER / 16 / 100);
const modes = { training: 'TRAINING', cash: 'CASH TABLE', tournament: 'TOURNAMENT' };
const results = { win: 'Победа', loss: 'Проигрыш', natural: 'Blackjack', push: 'Push', surrender: 'Сдача' };
const moves = { fold: 'FOLD', check: 'CHECK', call: 'CALL', raise: 'BET/RAISE', 'all-in': 'ALL-IN',
  hit: 'HIT', stand: 'STAND', double: 'DOUBLE', split: 'SPLIT', surrender: 'SURRENDER', exchange: 'Обмен' };
const phaseNames = { preflop: 'Первый круг', flop: 'Флоп', turn: 'Тёрн', river: 'Ривер',
  exchange: 'Обмен', 'after draw': 'После обмена', completed: 'Итог раздачи' };
const denominations = [1, 5, 10, 25, 50, 100, 500, 1000, 5000, 10000, 25000, 50000, 100000, 1000000];
const cents = (value) => money(value / 100);
const labels = ['A♠ J♥ 9♦ 6♣ 2♠', 'A♠ A♥ 9♦ 6♣ 2♠', 'A♠ A♥ 9♦ 9♣ 2♠', 'A♠ A♥ A♦ 6♣ 2♠',
  '5♠ 4♥ 3♦ 2♣ A♠', 'A♠ J♠ 9♠ 6♠ 2♠', 'A♠ A♥ A♦ 6♣ 6♠', 'K♠ K♥ K♦ K♣ 2♠',
  '9♠ 8♠ 7♠ 6♠ 5♠', 'A♠ K♠ Q♠ J♠ 10♠'];

function select(entries, selected, change, label) {
  const node = el('select', { 'aria-label': label }, entries.map(([id, label]) => el('option', { value: id }, label)));
  node.value = selected;
  node.onchange = () => change(node.value);
  return node;
}

function asset(card) {
  if (card === null) return 'back.svg';
  const face = { 11: 'jack', 12: 'queen', 13: 'king', 14: 'ace' }[rank(card)] ?? rank(card);
  return `${face}_of_${['clubs', 'diamonds', 'hearts', 'spades'][suit(card)]}.svg`;
}

function cardFace(card, best) {
  return el('img', { class: best?.includes(card) ? 'card-face best' : 'card-face',
    src: new URL(`./assets/deck/${asset(card)}`, import.meta.url).href,
    alt: card === null ? 'Закрытая карта' : cardLabel(card), draggable: 'false' });
}

function cardsRow(cards, best) {
  return el('div', { class: 'card-row' }, cards.map((card) => cardFace(card, best)));
}

function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = el('a', { href: url, download: name });
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function cardsView(root, casino, { onWallet, storage }) {
  const audio = cardAudio();
  const settings = { speed: 'normal', sound: false, volume: 0.35, coach: 'beginner', hints: true };
  try { Object.assign(settings, JSON.parse(storage?.getItem(settingsKey) ?? '{}')); } catch { /* Display settings. */ }
  const opened = new Date();
  const preferences = { kind: 'blackjack', mode: 'training', variant: 'holdem', level: 'bronze', seats: 4, difficulty: 'amateur' };
  const draws = new Set();
  let selectedStake = 100;
  let filter = 'session';
  let revealCoach = false;
  let blackjackReview;
  let reviewWorker;
  let coachCache;
  let rulesOpen = false;
  let statisticsOpen = false;
  let data;
  let account;
  let timer;
  let busy = false;
  let message = '';
  let effect = '';
  let betting = false;
  let requested = false;
  let first = true;
  const active = () => data.round && !['COMPLETED', 'completed'].includes(data.round.phase);

  function saveSettings() {
    try { storage?.setItem(settingsKey, JSON.stringify(settings)); } catch { /* Display settings. */ }
  }

  async function refresh(command) {
    if (busy) {
      requested ||= !command;
      return;
    }
    busy = true;
    root.inert = true;
    try {
      const previous = data;
      data = await casino.royalCards(command && { ...command, revision: data.revision });
      account = (await casino.royalAccount()).wallet;
      onWallet(account);
      message = command && data.revision === previous?.revision ? 'Состояние уже обновлено в другой вкладке.' : '';
      if (first && data.round) {
        preferences.kind = data.round.kind;
        preferences.mode = data.round.mode;
        if (data.table) {
          const { variant, level, seats, difficulty } = data.table;
          Object.assign(preferences, { variant, level: ['training', 'tournament'].includes(level) ? 'bronze' : level, seats, difficulty });
        }
      }
      first = false;
      if (data.round?.deadline) {
        clearTimeout(timer);
        timer = setTimeout(() => void refresh(), Math.max(0, data.round.deadline - Date.now()));
      }
      if (command && previous?.revision !== data.revision) {
        const round = data.round;
        const ended = round && ['COMPLETED', 'completed'].includes(round.phase);
        if (ended) {
          const last = data.history.at(-1);
          const special = round.hands?.some((hand) => hand.result === 'natural') ||
            (round.kind === 'poker' && assessment(round).best?.category === 9);
          effect = 'payout';
          audio.play(special ? 'special' : last.net > 0 ? 'win' : last.net < 0 ? 'loss' : 'flip', settings);
        } else {
          effect = command.move === 'split' ? 'split' : command.type === 'deal' || command.move === 'hit' ? 'deal' : 'highlight';
          audio.play(command.move === 'check' || command.move === 'fold' ? command.move : 'deal', settings);
        }
        betting = false;
        draws.clear();
        revealCoach = false;
        reviewWorker?.terminate();
        reviewWorker = undefined;
        blackjackReview = undefined;
      }
    } catch (error) {
      message = error.message;
      if (command) {
        try {
          data = await casino.royalCards();
          account = (await casino.royalAccount()).wallet;
          onWallet(account);
        } catch { /* Keep the original message. */ }
      }
    } finally {
      busy = false;
      root.inert = false;
      render();
      if (requested) {
        requested = false;
        void refresh();
      }
    }
  }

  function send(command) {
    audio.unlock(settings.sound);
    void refresh(command);
  }
  const move = (action, amount) => send({ type: 'move', move: action, amount });

  function setup() {
    return el('div', { class: 'action-row cards-options' },
      ...['blackjack', 'poker'].map((kind) => button(kind === 'blackjack' ? 'Blackjack' : 'Poker', () => {
        preferences.kind = kind;
        if (kind === 'blackjack' && preferences.mode === 'tournament') preferences.mode = 'training';
        betting = true;
        render();
      }, { 'aria-pressed': kind === preferences.kind, disabled: active() })),
      select(Object.entries(modes).filter(([mode]) => preferences.kind === 'poker' || mode !== 'tournament'),
        preferences.mode, (mode) => { preferences.mode = mode;
          if (mode === 'tournament' && data.tournament) {
            const { variant, seats, difficulty } = data.tournament;
            Object.assign(preferences, { variant, seats, difficulty });
          }
          betting = true;
          render(); }));
  }

  function blackjackTable(round) {
    const current = round?.kind === 'blackjack' && (!betting || active()) ? round : null;
    const mode = active() ? round.mode : preferences.mode;
    const maximum = mode === 'cash' ? Math.min(stakeLimit, Number(account.available)) : Math.floor(data.training / 100);
    const actions = [];
    if (!current) {
      const update = (stake) => {
        audio.unlock(settings.sound);
        audio.play('chip', settings);
        selectedStake = stake;
        effect = 'chip';
        render();
      };
      actions.push(el('div', { class: 'action-row cards-chips' }, denominations.map((chip) =>
        button(money(chip), () => update(selectedStake + chip * 100), { disabled: selectedStake / 100 + chip > maximum }))));
      actions.push(el('div', { class: 'action-row' },
        button('MIN', () => update(100), { disabled: maximum < 1 }),
        button('CLEAR', () => update(0)),
        button('MAX', () => update(maximum * 100), { disabled: maximum < 1 }),
        button('DEAL', () => send({ type: 'deal', kind: 'blackjack', mode, stake: selectedStake }),
          { disabled: selectedStake < 100 || selectedStake / 100 > maximum }),
        mode === 'training' && maximum < 1 ? button('Пополнить учебные фишки', () => send({ type: 'refill' })) : null));
    } else if (active()) {
      actions.push(el('div', { class: 'action-row' }, ['hit', 'stand', 'double', 'split', 'surrender'].map((action) =>
        button(moves[action], () => move(action), { disabled: !current.actions.includes(action) }))));
    } else {
      actions.push(el('div', { class: 'action-row' },
        button('NEW BET', () => { selectedStake = 100; betting = true; render(); }),
        button('REBET', () => send({ type: 'deal', kind: 'blackjack', mode, stake: current.initial }),
          { disabled: current.initial / 100 > maximum })));
    }
    const dealer = current?.dealer ?? [];
    const dealerPoints = dealer.length ? points(dealer.filter((card) => card !== null)).total : '—';
    const last = current && !active() ? data.history.at(-1) : null;
    return el('div', { class: 'cards-center' },
      el('p', { class: 'cards-balance' }, mode === 'training' ? `Учебные фишки ${cents(data.training)}` : `Доступно ${money(account.available)}`,
        ` · Ставка ${cents(current?.initial ?? selectedStake)}`),
      el('div', { class: 'cards-felt' },
        el('div', {}, el('h3', {}, `Дилер · ${dealerPoints}`), cardsRow(dealer)),
        el('div', { class: 'cards-hands' }, (current?.hands ?? []).map((hand, index) =>
          el('div', { class: active() && current.active === index ? 'card-seat current' : 'card-seat' },
            el('h3', {}, `Рука ${index + 1} · ${points(hand.cards).total}`), cardsRow(hand.cards),
            el('p', {}, `${cents(hand.stake)}${hand.result ? ` · ${results[hand.result]}` : ''}`))))),
      last ? el('p', { role: 'status' }, `Возврат ${cents(last.returned)}`) : null,
      actions,
      last && current.decisions.length ? blackjackReview ?? button('Разобрать решения', () => {
        blackjackReview = el('p', { role: 'status' }, 'Расчёт решений…');
        const fail = (worker) => {
          worker?.terminate();
          reviewWorker = undefined;
          blackjackReview = el('p', { role: 'status' }, 'Разбор решений недоступен.');
          render();
        };
        try {
          const worker = new Worker(new URL('./blackjack-review-worker.mjs', import.meta.url), { type: 'module' });
          reviewWorker = worker;
          worker.onmessage = ({ data: report }) => {
            if (reviewWorker !== worker) return;
            if (report.error) return fail(worker);
            worker.terminate();
            reviewWorker = undefined;
            blackjackReview = el('div', { class: 'cards-coach' },
              el('p', {}, 'Ожидание на доллар исходной ставки по картам, известным в момент решения, с действующим округлением выплат.'),
              el('ol', {}, report.analysis.map(({ move, best, choices }) => el('li', {},
                `${moves[move]} (${choices[move].toFixed(3)}) · оптимально: ${moves[best]} (${choices[best].toFixed(3)})`))));
            render();
          };
          worker.onerror = (event) => {
            event.preventDefault();
            if (reviewWorker === worker) fail(worker);
          };
          worker.postMessage(current.decisions);
          render();
        } catch { fail(); }
      }) : null);
  }

  function pokerOptions(round) {
    const config = active() ? data.table : preferences;
    const { mode, level, variant, seats, difficulty } = config;
    const levelEntries = Object.entries(levels).filter(([id]) => id !== 'training')
      .map(([id, bb]) => [id, `${id} · ${bb / 2}/${bb}`]);
    const choices = el('div', { class: 'action-row cards-options' },
      el('label', {}, 'Игра', select(Object.entries(variants), variant, (value) => { preferences.variant = value; render(); }, 'Игра')),
      mode === 'cash' ? el('label', {}, 'Уровень', select(levelEntries, level, (value) => { preferences.level = value; render(); }, 'Уровень')) : null,
      el('label', {}, 'Места', select([2, 3, 4, 5, 6].map((n) => [n, n]), seats, (value) => { preferences.seats = Number(value); render(); }, 'Места')),
      el('label', {}, 'Сложность', select(difficulties.map((id) => [id, id]), difficulty, (value) => { preferences.difficulty = value; render(); }, 'Сложность')));
    if (active()) {
      for (const control of choices.querySelectorAll('select')) control.disabled = true;
      return choices;
    }
    return el('div', {}, choices, el('div', { class: 'action-row' },
      button(round ? 'Следующая раздача' : 'DEAL', () => send({ ...preferences, type: 'deal',
        level: mode === 'training' ? 'training' : level }),
      { disabled: mode === 'cash' && BigInt(levels[level] * 100) > account.available })));
  }

  function playerActions(round) {
    const { actions } = round;
    if (!actions) return null;
    if (actions.exchange) return button(`Обменять ${draws.size} · 0 = оставить`, () => move('exchange', [...draws]));
    const bet = actions.raise;
    const controls = [button('FOLD', () => move('fold')),
      button(actions.check ? 'CHECK' : `CALL ${money(actions.call)}`, () => move(actions.check ? 'check' : 'call')),
      button('ALL-IN', () => move('all-in'), { disabled: !actions.allIn })];
    if (!bet) return el('div', { class: 'action-row' }, controls);
    const slider = el('input', { type: 'range', min: bet.min, max: bet.max, step: 1, value: bet.min,
      'aria-label': 'Размер повышения' });
    const exact = el('input', { type: 'number', min: bet.min, max: bet.max, step: 1, value: bet.min,
      'aria-label': 'Точная сумма повышения' });
    const submit = button(moves.raise, () => move('raise', exact.valueAsNumber));
    function set(value) {
      exact.value = value;
      slider.value = value;
      submit.disabled = !exact.checkValidity() || !exact.value;
    }
    slider.oninput = () => set(slider.value);
    exact.oninput = () => set(exact.value);
    return el('div', {}, el('div', { class: 'action-row' }, controls, slider, exact, submit),
      el('div', { class: 'action-row cards-chips' }, denominations.map((chip) => button(money(chip), () => {
        set(Math.min(bet.max, Number(exact.value) + chip));
        audio.unlock(settings.sound);
        audio.play('chip', settings);
      }, { disabled: chip > bet.max - bet.min }))));
  }

  function pokerTable(round) {
    const current = round?.kind === 'poker' ? round : null;
    if (!current) return el('div', {}, pokerOptions(null));
    const { seats, dealer, active: turn, board, pot } = current;
    const { label, best } = assessment(current);
    const seat = ({ cards, stack, action, folded, start, blind }, index) => {
      const exchange = index === 0 && current.actions?.exchange;
      const row = exchange ? el('div', { class: 'card-row' }, cards.map((card, position) => {
        const control = button('', () => {
          if (draws.has(position)) draws.delete(position);
          else draws.add(position);
          render();
        }, { 'aria-label': `Обменять ${cardLabel(card)}`, 'aria-pressed': draws.has(position) });
        control.append(cardFace(card, best?.cards));
        return control;
      })) : cardsRow(cards, index === 0 ? best?.cards : null);
      return el('div', { class: `card-seat${index === turn ? ' current' : ''}${folded ? ' folded' : ''}` },
        el('h3', {}, index === 0 ? 'Вы' : `Место ${index + 1}`, index === dealer ? ' · D' : '', blind ? ' · ' + blind : ''),
        row, el('p', {}, money(stack), !start ? ' · выбыло' : action ? ' · ' + (moves[action] ?? action) : ''));
    };
    const mode = data.table?.mode;
    const last = current.phase === 'completed' ? data.history.at(-1) : null;
    const tournament = mode === 'tournament' ? data.table : null;
    const winner = tournament?.stacks.filter(Boolean).length === 1 ? tournament.stacks.findIndex(Boolean) : null;
    return el('div', { class: 'cards-center' }, pokerOptions(current),
      el('div', { class: 'cards-felt cards-poker-felt' },
        el('div', { class: 'cards-opponents' }, seats.slice(1).map((player, index) => seat(player, index + 1))),
        el('div', { class: 'cards-board' }, el('h3', {}, `${phaseNames[current.phase]} · Банк ${money(pot)} · ${current.bb / 2}/${current.bb}`), cardsRow(board, best?.cards)),
        el('div', { class: 'cards-player' }, seat(seats[0], 0), el('p', {}, label))),
      tournament ? el('details', {}, el('summary', {}, 'Призовые места'),
        el('p', {}, `Турнир · рук ${tournament.hands}`, winner === null ? '' : winner === 0 ? ' · Вы победили' : ` · Победило место ${winner + 1}`),
        table('Выплаты отключены', ['Место', 'Выплата'], Array.from({ length: tournament.seats }, (_, i) => [i + 1, '—']))) : null,
      last ? el('p', { role: 'status' }, `Итог раздачи ${last.net > 0 ? '+' : ''}${money(last.net)}`) : null,
      playerActions(current));
  }

  function rules(kind) {
    const panel = el('details', { class: 'cards-sidebar', open: rulesOpen }, el('summary', {}, 'Правила'),
      kind === 'blackjack' ? el('p', {}, 'До 21. Туз даёт 1 или 11, картинки дают 10. Дилер проверяет Blackjack до хода игрока и стоит на любых 17. Natural оплачивается 3:2. Удвоение даёт одну карту. Одно разделение, тузы получают по одной карте. Поздняя сдача возвращает половину ставки.')
        : el('div', {}, el('p', {}, 'Hold’em: любая пятёрка. Omaha: ровно две карманные и три общие. Draw: один обмен, ante равен малому блайнду.'),
          el('ol', {}, combinationNames.map((name, i) => el('li', {}, `${name} · ${labels[i]}`)).reverse()),
          el('p', {}, 'Турнир: 10 000 фишек, 50/100, удвоение каждые 10 рук до 10 000/20 000. Призовой фонд не начисляется.')));
    panel.ontoggle = () => { rulesOpen = panel.open; };
    return panel;
  }

  function coach(round) {
    if (round?.kind !== 'poker') return null;
    const ended = round.phase === 'completed';
    const allowed = settings.hints && (settings.coach === 'beginner' || (settings.coach === 'learner' && revealCoach));
    if (!ended && !allowed) return settings.hints && settings.coach === 'learner'
      ? button('Подсказка', () => { revealCoach = true; render(); }) : null;
    if (!ended && !round.seats[0].start) return null;
    if (coachCache?.round !== round) coachCache = { round, result: coaching(round) };
    const { result } = coachCache;
    return el('div', { class: 'cards-coach' }, el('h3', {}, ended ? 'Разбор' : 'Наставник'),
      el('p', {}, result.label),
      ended ? el('p', {}, round.log.filter(({ seat }) => seat === 0).map(({ move, phase }) =>
        `${phaseNames[phase]} · ${moves[move]}`).join(', ') || 'Действий игрока не было.')
        : el('p', {}, result.advice),
      result.threat ? el('p', {}, result.threat) : null,
      result.estimate ? el('p', {}, `${result.estimate.metric}: ≈${Math.round(result.estimate.improvements / result.estimate.samples * 100)}% · Monte Carlo, ${result.estimate.samples} выборок.`) : null);
  }

  function stats(kind, mode) {
    const list = data.history.filter((row) => row.kind === kind && row.mode === mode && (
      filter === 'all' || (filter === 'session' ? new Date(row.clock) >= opened :
        new Date(row.clock).toDateString() === new Date().toDateString())));
    const range = select([['session', 'Сессия'], ['day', 'День'], ['all', 'Всё']], filter,
      (value) => { filter = value; render(); });
    let cumulative = 0;
    const series = [0, ...list.map((row) => (cumulative += row.posted ?? row.net / row.scale))];
    const min = series.reduce((a, b) => Math.min(a, b));
    const max = series.reduce((a, b) => Math.max(a, b));
    const layout = el('details', { class: 'cards-sidebar', open: statisticsOpen }, el('summary', {}, 'Статистика'));
    layout.ontoggle = () => { statisticsOpen = layout.open; };
    layout.append(el('label', {}, 'Период', range), readings(summarize(list, kind)),
      el('div', { class: 'action-row' },
        button('CSV', () => download('royal-cards.csv', asCsv(list), 'text/csv;charset=utf-8')),
        button('JSON', () => download('royal-cards.json', JSON.stringify(list, null, 2), 'application/json'))));
    if (list.length) {
      const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      target.setAttribute('viewBox', '0 0 180 55');
      target.setAttribute('role', 'img');
      target.setAttribute('aria-label', 'Накопительный результат за период');
      const line = document.createElementNS(target.namespaceURI, 'polyline');
      line.setAttribute('points', series.map((y, i) => `${i * 180 / list.length},${50 - (y - min) / (max - min || 1) * 45}`).join(' '));
      line.setAttribute('fill', 'none');
      line.setAttribute('stroke', 'currentColor');
      target.append(line);
      layout.append(target, table('История', ['Дата', 'Итог'],
        list.slice(-12).reverse().map((row) => [new Date(row.clock).toLocaleString('ru-RU'), money(row.posted ?? row.net / row.scale)])));
    }
    return layout;
  }

  function options() {
    const sound = el('input', { type: 'checkbox', checked: settings.sound });
    const hints = el('input', { type: 'checkbox', checked: settings.hints });
    const volume = el('input', { type: 'range', min: 0, max: 1, step: 0.05, value: settings.volume });
    sound.onchange = () => { settings.sound = sound.checked; saveSettings(); audio.unlock(settings.sound); };
    hints.onchange = () => { settings.hints = hints.checked; saveSettings(); render(); };
    volume.oninput = () => { settings.volume = volume.valueAsNumber; saveSettings(); };
    return el('div', { class: 'action-row cards-options' },
      el('label', {}, 'Скорость', select(['normal', 'fast', 'instant'].map((id) => [id, id.toUpperCase()]),
        settings.speed, (speed) => { settings.speed = speed; saveSettings(); render(); })),
      el('label', {}, sound, ' Звук'), el('label', {}, 'Громкость', volume),
      el('label', {}, hints, ' Подсказки'),
      el('label', {}, 'Наставник', select([['beginner', 'Новичок'], ['learner', 'По запросу'], ['independent', 'Самостоятельно']],
        settings.coach, (value) => { settings.coach = value; saveSettings(); render(); })));
  }

  function render() {
    if (!data || !account) {
      root.replaceChildren(el('p', { role: 'alert' }, message || 'Загрузка…'));
      return;
    }
    const round = data.round;
    const isActive = active();
    const kind = isActive ? round.kind : preferences.kind;
    const mode = isActive ? round.mode : preferences.mode;
    const heading = setup();
    if (isActive) heading.querySelector('select').disabled = true;
    root.dataset.speed = settings.speed;
    root.dataset.effect = effect;
    root.replaceChildren(heading, message ? el('p', { role: 'alert' }, message) : null,
      el('div', { class: 'cards-layout' }, el('aside', {}, kind === 'poker' ? coach(round) : null, stats(kind, mode)),
        kind === 'blackjack' ? blackjackTable(round) : pokerTable(round), el('aside', {}, rules(kind))), options());
    effect = '';
  }
  return { refresh };
}
