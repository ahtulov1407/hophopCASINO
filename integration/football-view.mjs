import { loadTeams, tournamentTables } from '../football/index.mjs';
import { marketCategory, quoteBet } from '../finance/bets.mjs';
import {
  element as el, button, money, delta, formatNames, stageName, pairName, categoryNames,
  betStates, outcomeName, resultLabel, table, readings, panel,
} from './ui.mjs';

const tabs = { matches: 'Матчи', tables: 'Таблицы', bracket: 'Сетка', teams: 'Команды', history: 'История' };
const journalLabels = {
  INITIAL_BALANCE: 'Начальный баланс', MIGRATION: 'Перенос кошелька', RESERVE: 'Резерв ставки',
  RELEASE: 'Снятие резерва', BET_DEBIT: 'Списание ставки', PAYOUT: 'Выигрыш',
  GAME_DEBIT: 'Стоимость вращения', GAME_PAYOUT: 'Выплата за вращение',
  LOAN: 'Заём', REPAYMENT: 'Погашение', CORRECTION: 'Корректировка',
};
const matchScore = (match) => `${pairName(match.teams)} · ${resultLabel(match.result)}`;
const when = (time) => new Date(time).toLocaleString('ru-RU');

export function footballView(root, casino, { run, navigate, backup }) {
  let view = 'matches';
  let championship;
  let selectedStage;
  let selectedMatch = 0;
  let snapshot;
  let journalLimit = 40;
  const rosters = new Map();
  function select(id, stage) {
    view = 'matches';
    championship = id;
    selectedStage = stage;
    selectedMatch = 0;
  }
  function formatChooser() {
    return panel('Выберите чемпионат', el('div', { class: 'game-grid' },
      ['world', 'champions'].map((format) => el('div', { class: 'format-card' },
        el('h3', {}, formatNames[format]),
        el('p', { class: 'muted' }, format === 'world' ? '48 сборных · 104 матча' : '36 клубов · 167 матчей'),
        button(`Начать ${formatNames[format]}`, () => run(async () => {
          if (!rosters.has(format)) rosters.set(format, await loadTeams(format));
          await casino.createChampionship(format, rosters.get(format));
          select();
          return { view: 'football' };
        }), { 'data-format': format })))));
  }

  function betsList(bets, fixtures, cancel) {
    if (!bets.length) return el('p', { class: 'muted' }, 'Ставок нет.');
    return el('ul', { class: 'record-list' }, bets.map((bet) => {
      const teams = fixtures[bet.match];
      return el('li', { 'data-bet-state': bet.state },
        el('span', {}, el('strong', {}, pairName(teams)),
          el('span', { class: 'muted detail' },
            `${categoryNames[bet.category]} · ${outcomeName(bet.outcome, teams)} · ${money(bet.amount)} · ${betStates[bet.state]}`),
          bet.payout == null ? null : el('span', { class: 'detail' }, `Выплата ${money(bet.payout)}`)),
        cancel ? button('Отменить', () => cancel(bet), { 'aria-label': `Отменить: ${outcomeName(bet.outcome, teams)}` }) : null);
    }));
  }

  function marketsForm(tournament, stage, index, match, bets) {
    const markets = stage.prepared[match].markets;
    const group = Object.keys(categoryNames).map((category) =>
      el('optgroup', { label: categoryNames[category] }, markets.filter(({ id }) => marketCategory(id) === category)
        .map(({ id, displayOdds }) => el('option', { value: id }, `${outcomeName(id, stage.fixtures[match])} · ${displayOdds}`))));
    const outcome = el('select', { id: 'outcome' }, group);
    const amount = el('input', { id: 'bet-amount', type: 'text', inputmode: 'numeric', pattern: '[0-9]+', required: true });
    const preview = el('output', { id: 'bet-preview', for: 'outcome bet-amount', 'aria-live': 'polite' });
    const confirm = el('button', { type: 'submit', class: 'primary', id: 'confirm-bet' });
    const form = el('form', { class: 'bet-form' },
      el('label', { for: 'outcome' }, 'Исход', outcome),
      el('label', { for: 'bet-amount' }, 'Сумма в виртуальных долларах', amount), preview, confirm);
    const existing = () => bets.find((bet) => bet.match === match && bet.category === marketCategory(outcome.value));
    function update() {
      confirm.textContent = existing() ? 'Подтвердить изменение' : 'Подтвердить ставку';
      const value = /^\d+$/.test(amount.value) ? BigInt(amount.value) : 0n;
      const available = snapshot.profile.wallet.available + (existing()?.amount ?? 0n);
      confirm.disabled = value < 1n || value > available;
      if (value < 1n) preview.textContent = 'Минимальная ставка — $1.';
      else if (value > available) preview.textContent = `Максимум для этой ставки: ${money(available)}.`;
      else {
        const quote = quoteBet(stage, match, outcome.value, value);
        const market = markets.find(({ id }) => id === outcome.value);
        preview.textContent = `Коэффициент ${market.displayOdds} · Потенциальная выплата ${money(quote.potential)}`;
      }
    }
    outcome.onchange = () => {
      amount.value = String(existing()?.amount ?? tournament.baseStake);
      update();
    };
    amount.oninput = update;
    outcome.value = bets.find((bet) => bet.match === match)?.outcome ?? markets[0].id;
    outcome.onchange();
    form.onsubmit = (event) => {
      event.preventDefault();
      if (!confirm.disabled) void run(() => casino.placeBet(tournament.id, index, match, outcome.value, BigInt(amount.value)));
    };
    return form;
  }

  function activeStage(tournament, stage, index) {
    const bets = tournament.bets.filter((bet) => bet.stage === index && bet.state === 'RESERVED');
    selectedMatch = Math.min(selectedMatch, stage.fixtures.length - 1);
    const match = selectedMatch;
    const pick = el('select', { id: 'stage-match' }, stage.fixtures.map((teams, i) =>
      el('option', { value: i, selected: i === match }, pairName(teams))));
    pick.onchange = () => { selectedMatch = Number(pick.value); render(snapshot); root.querySelector('#stage-match')?.focus(); };
    const choose = el('label', { for: 'stage-match' }, 'Матч для ставки и показа', pick);
    const prepare = stage.prepared ? marketsForm(tournament, stage, index, match, bets)
      : button('Подготовить коэффициенты', () => run(() => casino.prepare(tournament.id, index)), { id: 'prepare-stage' });
    const runStage = (skip) => run(async () => {
      if (!skip && !stage.fixtures[match]) throw new Error('Выберите матч.');
      await casino.start(tournament.id, index, skip ? { skip } : { watchMatch: match });
      selectedStage = index;
      return skip ? { view: 'football', t: tournament.id, stage: index }
        : { view: 'watch', t: tournament.id, stage: index, match, autoplay: true };
    });
    return [
      panel('Матчи этапа', choose, prepare),
      panel('Ставки этапа', betsList(bets, stage.fixtures,
        (bet) => run(() => casino.cancelBet(tournament.id, index, bet.id)))),
      panel('Проведение этапа',
        el('div', { class: 'action-row' },
          button('START · Начать и смотреть', () => runStage(false), { id: 'start-stage', class: 'primary' }),
          button('SKIP · Без показа', () => runStage(true), { id: 'skip-stage', disabled: bets.length > 0 })),
        bets.length ? el('p', { class: 'muted' }, 'Для SKIP отмените все ставки этапа.') : null),
    ];
  }

  function completedStage(tournament, stage, index) {
    const summary = tournament.checkpoints[index];
    return [
      panel('Итоги этапа', readings([
        ['Списано', money(summary.totalBet)], ['Начислено', money(summary.totalPayout)],
        ['Итог', delta(summary.netResult)], ['Баланс до', money(summary.balanceBefore)],
        ['Баланс после', money(summary.balanceAfter)], ['Выигрыши / проигрыши', `${summary.won} / ${summary.lost}`],
      ]), tournament.sport.cursor < tournament.sport.stages.length && tournament.id === snapshot.profile.active
        ? button('К текущему этапу', () => navigate({ view: 'football' }), { id: 'current-stage', class: 'primary' }) : null),
      panel('Результаты матчей', el('ul', { class: 'record-list', id: 'match-results' }, stage.results.map((match, i) =>
        el('li', {},
          el('span', {}, matchScore(match), match.result.winner === null ? null :
            el('span', { class: 'muted detail' }, `Победитель: ${match.teams[match.result.winner]}`)),
          button('Смотреть', () => navigate({ view: 'watch', t: tournament.id, stage: index, match: i }),
            { 'aria-label': `Смотреть: ${pairName(match.teams)}` }))))),
      panel('Расчёт ставок', betsList(tournament.bets.filter((bet) => bet.stage === index), stage.fixtures)),
    ];
  }

  function calendar(tournament) {
    const { sport } = tournament;
    const index = selectedStage ?? Math.min(sport.cursor, sport.stages.length - 1);
    const stage = sport.stages[index];
    const picker = el('select', { id: 'calendar' }, sport.stages.map((item, i) =>
      el('option', { value: i, selected: i === index },
        `${stageName(item.id)} · ${item.results ? 'сыгран' : i === sport.cursor ? 'текущий' : 'предстоящий'}`)));
    picker.onchange = () => {
      selectedStage = Number(picker.value);
      selectedMatch = 0;
      render(snapshot);
      root.querySelector('#calendar')?.focus();
    };
    const label = panel('Календарь', el('label', { for: 'calendar' }, 'Этап чемпионата', picker));
    if (stage.results) return [label, ...completedStage(tournament, stage, index)];
    if (index === sport.cursor && tournament.id === snapshot.profile.active) {
      return [label, ...activeStage(tournament, stage, index)];
    }
    return [label, panel(stageName(stage.id), stage.fixtures ? el('ul', { class: 'plain-list' },
      stage.fixtures.map((pair) => el('li', {}, pairName(pair)))) : el('p', {}, 'Участники определятся после предыдущего этапа.'))];
  }

  function resultsTables(sport) {
    return panel('Турнирные таблицы', el('div', { class: 'table-grid' }, tournamentTables(sport).map((rows, i) =>
      table(sport.groups ? `Группа ${String.fromCharCode(65 + i)}` : formatNames[sport.format],
        ['Место', 'Команда', 'И', 'В', 'Н', 'П', 'РМ', 'Очки'],
        rows.map((row, rank) => [rank + 1, row.name, row.played, row.wins, row.draws, row.losses, row.gd, row.points])))));
  }

  function bracket(sport) {
    return panel('Сетка плей-офф', el('div', { class: 'bracket' }, sport.stages.filter(({ id }) => !id.startsWith('round:'))
      .map((stage) => el('section', { class: 'round-card' }, el('h3', {}, stageName(stage.id)),
        stage.results ? el('ul', { class: 'plain-list' }, stage.results.map((match) =>
          el('li', {}, matchScore(match), el('strong', { class: 'detail' }, match.teams[match.result.winner]))))
          : stage.fixtures ? el('ul', { class: 'plain-list' }, stage.fixtures.map((pair) => el('li', {}, pairName(pair))))
            : el('p', { class: 'muted' }, 'Участники пока неизвестны.')))));
  }

  function finished(tournament) {
    const checkpoints = Object.values(tournament.checkpoints);
    const sum = (field) => checkpoints.reduce((value, row) => value + row[field], 0n);
    const sport = tournament.sport;
    const matches = sport.stages.flatMap((stage) => stage.results);
    const goals = matches.reduce((total, { result }) => total + result.finalScore[0] + result.finalScore[1], 0);
    return panel('Чемпионат завершён', el('h3', { id: 'champion' }, `Победитель: ${sport.champion}`),
      readings([
        ['Матчи', String(matches.length)], ['Голы', String(goals)],
        ['Ставки', money(sum('totalBet'))], ['Выплаты', money(sum('totalPayout'))],
        ['Финансовый итог', delta(sum('netResult'))],
      ]));
  }

  function history() {
    const tournaments = Object.values(snapshot.profile.tournaments).filter(({ sport }) => sport.champion).reverse();
    const journal = [...snapshot.journal].reverse();
    const games = { football: 'Royal Football', 'royal-family': 'Royal Family', casino: 'Кошелёк' };
    return [
      panel('Завершённые чемпионаты', tournaments.length ? el('ul', { class: 'record-list' },
        tournaments.map(({ id, sport }) => el('li', {},
          el('span', {}, `${formatNames[sport.format]} · ${sport.champion}`),
          button('Открыть', () => navigate({ view: 'football', t: id })))))
        : el('p', { class: 'muted' }, 'Завершённых чемпионатов пока нет.')),
      panel('Финансовые операции', table('Журнал кошелька', ['Время', 'Игра и операция', 'Баланс Δ', 'Резерв Δ', 'Долг Δ', 'Баланс'],
        journal.slice(0, journalLimit).map((entry) => [when(entry.at), `${games[entry.game] ?? entry.game} · ${journalLabels[entry.type] ?? entry.type}`,
          delta(entry.delta.balance), delta(entry.delta.reserved), delta(entry.delta.debt), money(entry.totals.balance)])),
        journalLimit < journal.length ? button('Ещё операции', () => { journalLimit += 40; render(snapshot); }) : null),
      panel('Резервная копия', backup()),
    ];
  }

  function render(next) {
    snapshot = next;
    const { profile } = snapshot;
    if (profile.pendingReveal) {
      const { tournament, stage, match } = profile.pendingReveal;
      root.replaceChildren(panel('Этап на трансляции',
        el('p', { class: 'muted' }, 'Итоги и выплаты откроются после завершения или пропуска показа.'),
        button('Вернуться к трансляции', () => navigate({ view: 'watch', t: tournament, stage, match }),
          { id: 'resume-stage-broadcast', class: 'primary' })));
      return;
    }
    const active = profile.tournaments[profile.active];
    const tournament = profile.tournaments[championship] ?? active;
    if (selectedStage !== undefined && !tournament?.sport.stages[selectedStage]) selectedStage = undefined;
    const sport = tournament?.sport;
    const header = sport && el('div', { class: 'tournament-heading' },
      el('h2', {}, formatNames[sport.format]),
      el('span', { class: 'muted' }, sport.champion ? 'Завершён' : stageName(sport.stages[sport.cursor].id)),
      championship && championship !== profile.active
        ? button('К текущему чемпионату', () => navigate({ view: 'football' })) : null);
    const navigation = el('nav', { class: 'tabs', 'aria-label': 'Разделы чемпионата' },
      Object.entries(tabs).filter(([id]) => sport || id === 'matches' || id === 'history').map(([id, label]) =>
        button(label, () => { view = id; render(snapshot); root.querySelector(`[data-tab="${id}"]`)?.focus(); },
          { 'aria-pressed': id === view ? 'true' : 'false', 'data-tab': id })));
    let content;
    if (view === 'history') content = history();
    else if (!tournament) content = [formatChooser()];
    else if (view === 'tables') content = [resultsTables(sport)];
    else if (view === 'bracket') content = [bracket(sport)];
    else if (view === 'teams') content = [panel('Состояние команд', table('Форма и характеристики',
      ['Команда', 'ATK', 'DEF', 'STB', 'FRM'],
      Object.values(sport.teams).map((team) => [team.name, team.ATK, team.DEF, team.STB, team.FRM])))];
    else content = [
      sport.champion ? finished(tournament) : null,
      sport.champion && tournament.id === profile.active ? formatChooser() : null,
      ...calendar(tournament),
    ];
    root.replaceChildren(...[header, navigation, ...content].filter(Boolean));
  }
  return { render, select };
}
