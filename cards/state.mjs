import { storageChecksum } from '../finance/wallet.mjs';
import { assertDeck, shuffledDeck } from './deck.mjs';
import { blackjack, blackjackMove, blackjackView, inactivityMs } from './blackjack.mjs';
import { botMove, difficulties, styles } from './coach.mjs';
import { clockwise, levels, poker, pokerMove, pokerView } from './poker.mjs';

const game = 'royal-cards';
const signed = ({ integrity, ...state }) => storageChecksum(JSON.stringify(state));
const dollarsUp = (cents) => (BigInt(cents) + 99n) / 100n;
const finished = (round) => ['COMPLETED', 'completed'].includes(round.state.phase);
const snapshot = ({ kind, state }, available) => kind === 'blackjack'
  ? blackjackView(state, available) : pokerView(state);

export function validateCards(profile, entries) {
  const state = profile.cards;
  const rows = entries.filter((row) => row.game === game);
  if (!state && !rows.length) return;
  if (!state || state.version !== 1 || state.integrity !== signed(state)) {
    throw new Error('Повреждено сохранение Royal Cards. Требуется сверка.');
  }
  if (state.round) assertDeck(state.round.state.deck);
  const records = [...state.history, ...(state.round && !finished(state.round) ? [state.round] : [])];
  const expected = new Map(records.flatMap(({ entries }) => entries.map((entry) => [entry.id, entry])));
  if (expected.size !== rows.length || rows.some(({ id, type, operation, delta }) => {
    const entry = expected.get(id);
    return !entry || entry.type !== type || entry.operation !== operation ||
      BigInt(entry.balance) !== delta.balance || delta.debt !== 0n || delta.reserved !== 0n;
  })) throw new Error('Журнал Royal Cards не совпадает с сохранением. Требуется сверка.');
}

function transfer(round, ledger, type, balance, operation = round.id) {
  if (balance === 0n) return;
  const id = crypto.randomUUID();
  ledger.append({ game, id, type, operation, delta: { balance, debt: 0n, reserved: 0n } });
  round.entries.push({ id, type, operation, balance: String(balance) });
}

const maxSafeCents = BigInt(Math.floor(Number.MAX_SAFE_INTEGER / 16 / 100));
const spendable = (wallet) => Number(wallet.available < maxSafeCents ? wallet.available : maxSafeCents) * 100;
const available = (session, round, wallet) => round.mode === 'cash' ? spendable(wallet) : session.training;

export function hasCardRound(profile) {
  return Boolean(profile?.cards?.round && !finished(profile.cards.round));
}

export function hideCards(profile) {
  const { cards, ...visible } = profile;
  return visible;
}

function debitBlackjack(session, ledger, round, cents) {
  if (round.mode === 'cash') {
    transfer(round, ledger, 'GAME_DEBIT', -BigInt(cents / 100),
      round.entries.length ? `${round.id}:stake:${round.entries.length}` : round.id);
  } else session.training -= cents;
  round.stakes += cents;
}

function settle(session, ledger, round, now) {
  if (!finished(round)) return;
  const rawReturned = round.kind === 'blackjack' ? round.state.returned : round.state.seats[0].stack;
  const returned = round.kind === 'blackjack' ? Number(dollarsUp(rawReturned)) * 100 : rawReturned;
  if (round.mode === 'cash') {
    const posted = round.kind === 'blackjack' ? BigInt(returned / 100) : BigInt(returned);
    transfer(round, ledger, 'GAME_PAYOUT', posted);
  } else if (round.kind === 'blackjack') session.training += returned;
  if (round.kind === 'poker') {
    session.table.stacks = round.state.seats.map(({ stack }) => stack);
    session.table.hands++;
  }
  const clock = new Date(now).toISOString();
  const result = snapshot(round, 0);
  const scale = round.kind === 'blackjack' ? 100 : 1;
  const player = round.kind === 'poker' ? round.state.seats[0] : null;
  const debit = player ? player.committed : round.stakes;
  const initial = player ? player.start : round.state.initial;
  const net = returned - (player ? initial : debit);
  const totalReturned = player ? player.committed + net : returned;
  const posted = round.mode === 'cash' ? round.entries.reduce((sum, entry) => sum + Number(entry.balance), 0) : null;
  session.history.push({ id: round.id, kind: round.kind, mode: round.mode, clock, initial, debit,
    returned: totalReturned, rawReturned, net, scale, posted, entries: round.entries, result });
}

function collectBots(round, table) {
  const state = round.state;
  while (state.active !== null && state.active !== 0) {
    const index = state.active;
    pokerMove(state, ...botMove(pokerView(state, index), index, styles[(index - 1 + table.hands) % styles.length], table.difficulty));
  }
}

function startPoker(session, action) {
  const { mode, variant, seats, difficulty } = action;
  const level = mode === 'tournament' ? 'tournament' : action.level;
  if (!Number.isInteger(seats) || seats < 2 || seats > 6 || !difficulties.includes(difficulty) ||
      !['training', 'cash', 'tournament'].includes(mode) ||
      (mode === 'training' && level !== 'training') ||
      (mode === 'cash' && (!Object.hasOwn(levels, level) || level === 'training'))) throw new Error('Проверьте параметры стола.');
  let table = mode === 'tournament' ? session.tournament : session.table;
  const same = table && table.mode === mode && table.variant === variant && table.level === level &&
    table.seats === seats && table.difficulty === difficulty;
  const liveTournament = table?.mode === 'tournament' && table.stacks.filter(Boolean).length > 1;
  if (liveTournament && !same) throw new Error('Сначала завершите текущий турнир.');
  if (!same || (mode === 'tournament' && !liveTournament)) {
    table = { mode, variant, level, seats, difficulty, stacks: Array(seats).fill(10_000), hands: 0, dealer: null };
  }
  const bb = mode === 'tournament' ? Math.min(20_000, 100 * 2 ** Math.floor(table.hands / 10)) : levels[level];
  const stacks = mode === 'tournament' ? table.stacks : Array(seats).fill(bb * 100);
  table.dealer = table.dealer === null ? 0 : clockwise(stacks, table.dealer, (stack) => stack > 0);
  session.table = table;
  if (mode === 'tournament') session.tournament = table;
  return poker({ variant, bb, dealer: table.dealer, stacks, deck: shuffledDeck() });
}

export function cardRequest(profile, ledger, wallet, request, now = Date.now()) {
  const session = profile.cards ?? { version: 1, revision: 0, training: 20_000, table: null, round: null, history: [] };
  const existing = session.round;
  let changed = false;
  function save() {
    changed = true;
    session.revision++;
    session.integrity = signed(session);
    profile.cards = session;
  }
  if (existing?.kind === 'blackjack' && !finished(existing) && now >= existing.state.deadline) {
    const expiry = existing.state.deadline;
    while (!finished(existing)) {
      blackjackMove(existing.state, 'stand', available(session, existing, wallet), expiry - inactivityMs);
    }
    settle(session, ledger, existing, now);
    save();
  }
  if (request && request.revision === session.revision) {
    if (request.type === 'deal') {
      if (existing && !finished(existing)) throw new Error('Сначала завершите текущую раздачу.');
      const { kind, mode } = request;
      if (!['blackjack', 'poker'].includes(kind) || !['cash', 'training', 'tournament'].includes(mode) ||
          (kind === 'blackjack' && mode === 'tournament')) throw new Error('Неизвестный режим.');
      const round = { id: crypto.randomUUID(), kind, mode, entries: [], stakes: 0 };
      if (kind === 'blackjack') {
        round.state = blackjack(request.stake, available(session, round, wallet), shuffledDeck(), now);
        debitBlackjack(session, ledger, round, request.stake);
      } else {
        const bb = levels[request.level];
        if (mode === 'cash' && (!bb || BigInt(bb * 100) > wallet.available)) throw new Error('Недостаточно средств для стека 100 BB.');
        round.state = startPoker(session, request);
        if (mode === 'cash') transfer(round, ledger, 'GAME_DEBIT', -BigInt(round.state.seats[0].start));
        collectBots(round, session.table);
      }
      session.round = round;
      settle(session, ledger, round, now);
      save();
    } else if (request.type === 'refill' && (!existing || finished(existing))) {
      session.training = Math.max(session.training, 20_000);
      save();
    } else if (request.type === 'move' && existing && !finished(existing)) {
      if (existing.kind === 'blackjack') {
        const debit = blackjackMove(existing.state, request.move, available(session, existing, wallet), now);
        if (debit) debitBlackjack(session, ledger, existing, debit);
      } else {
        if (existing.state.active !== 0) throw new Error('Ожидайте своего хода.');
        pokerMove(existing.state, request.move, request.amount);
        collectBots(existing, session.table);
      }
      settle(session, ledger, existing, now);
      save();
    } else throw new Error('Действие недоступно.');
  }
  const round = session.round;
  const walletNow = wallet.available + ledger.appended.reduce((sum, row) =>
    row.game === game ? sum + row.delta.balance : sum, 0n);
  return { changed, value: {
    revision: session.revision, training: session.training, table: session.table, tournament: session.tournament,
    round: round ? { kind: round.kind, mode: round.mode,
      ...snapshot(round, available(session, round, { available: walletNow })) } : null,
    history: session.history.map(({ entries, ...row }) => row),
  } };
}
