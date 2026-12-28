import { cardRequest, hasCardRound, hideCards } from '../cards/state.mjs';
import { advanceStage, createTournament, prepareStage, tournamentTables } from '../football/index.mjs';
import { royalCost, royalDraw, royalPayout } from '../royal-family.mjs';
import { exportSnapshot, readBackup } from '../storage/backup.mjs';
import { access, openDatabase, replaceBackup } from '../storage/indexed.mjs';
import { quoteBet, winningMarkets } from './bets.mjs';
import { validateProfile } from './profile.mjs';
import { walletView } from './wallet.mjs';

const royal = 'royal-family';
const football = 'football';
const million = 1_000_000n;
const read = (value) => ({ value, changed: false });
const write = (value) => ({ value, changed: true });
const watchRequired = 'Завершите или пропустите текущую трансляцию.';

function assertBackupAvailable(profile) {
  assertRevealed(profile);
  if (hasCardRound(profile)) throw new Error('Сначала завершите раздачу Royal Cards.');
}

function assertRevealed(profile) {
  if (profile?.pendingReveal) throw new Error(watchRequired);
}

function maskedBets(profile) {
  const pending = profile.pendingReveal;
  if (!pending) return [];
  return profile.tournaments[pending.tournament].bets.filter((bet) => bet.stage === pending.stage && bet.state === 'WON');
}

function visibleWallet(profile, wallet) {
  const pending = profile.pendingReveal;
  if (!pending) return wallet;
  const held = profile.tournaments[pending.tournament].checkpoints[pending.stage].totalPayout;
  return walletView({ ...wallet, balance: wallet.balance - held });
}

function royalHistory(profile, entries) {
  const hidden = new Set(maskedBets(profile).map(({ id }) => id));
  let deducted = 0n;
  const history = [];
  for (const entry of entries) {
    if (entry.game === football && entry.type === 'PAYOUT' && hidden.has(entry.operation)) deducted += entry.delta.balance;
    if (entry.game === royal) history.push(deducted
      ? { ...entry, totals: { ...entry.totals, balance: entry.totals.balance - deducted } } : entry);
  }
  return history;
}

const sameWatch = (pending, tournament, stage, match) =>
  pending.tournament === tournament && pending.stage === stage && pending.match === match;

function whole(value, minimum = 1n) {
  if (typeof value !== 'bigint' || value < minimum) throw new RangeError('Expected whole virtual dollars');
  return value;
}

function journal(ledger, game, operation, type, balance = 0n, debt = 0n, reserved = 0n) {
  ledger.append({
    id: crypto.randomUUID(), game, operation, type, delta: { balance, debt, reserved },
  });
}

function getTournament(profile, id) {
  if (!Object.hasOwn(profile.tournaments, id)) throw new Error('Unknown championship');
  return profile.tournaments[id];
}

function current(profile, id, index) {
  assertRevealed(profile);
  const tournament = getTournament(profile, id);
  if (profile.active !== id || !Number.isInteger(index) || index !== tournament.sport.cursor ||
      !tournament.sport.stages[index]) throw new Error('Stage is no longer current');
  return tournament;
}

export async function createCasino(user, {
  name, legacy = (key) => localStorage.getItem(key), rng,
} = {}) {
  if (typeof user !== 'string' || !/^(?:local|[1-9]\d*)$/.test(user)) throw new Error('Invalid local user ID');
  const db = await openDatabase(name);
  let channel = typeof window !== 'undefined' && typeof BroadcastChannel === 'function'
    ? new BroadcastChannel(JSON.stringify(['hophop-bank', db.name, user]))
    : null;
  const notify = () => channel?.postMessage(null);
  const run = (action) => access(db, user, legacy, validateProfile, action, notify);
  const snapshot = () => run((profile, ledger, entries) =>
    read({ profile, journal: [...entries, ...ledger.appended] }));
  const account = () => run((profile, ledger, entries) => read({
    wallet: visibleWallet(profile, ledger.wallet),
    archive: profile.archive,
    history: royalHistory(profile, entries),
  }));

  function bankOperation(game, operation, type, amount, apply) {
    if (typeof operation !== 'string' || !operation.trim()) throw new TypeError('Operation ID required');
    return run((profile, ledger, entries) => {
      const current = visibleWallet(profile, ledger.wallet);
      const previous = entries.find((entry) => entry.game === game && entry.operation === operation);
      if (previous) {
        if (previous.type !== type || previous.delta.balance !== amount) {
          throw new Error('Operation ID already in use');
        }
        return read({ wallet: current, duplicate: true });
      }
      const result = apply(ledger, current);
      return write({ ...result, wallet: visibleWallet(profile, ledger.wallet), duplicate: false });
    });
  }

  const bank = {
    account,
    subscribe(listener) {
      channel?.addEventListener('message', listener);
      return () => channel?.removeEventListener('message', listener);
    },
    loan(operation) {
      return bankOperation(royal, operation, 'LOAN', million, (ledger, wallet) => {
        if (wallet.balance > million) throw new Error('Loan unavailable');
        journal(ledger, royal, operation, 'LOAN', million, million);
      });
    },
    repay(operation, amount) {
      whole(amount);
      return bankOperation(royal, operation, 'REPAYMENT', -amount, (ledger, wallet) => {
        if (amount > wallet.available || amount > wallet.debt) throw new Error('Repayment unavailable');
        journal(ledger, royal, operation, 'REPAYMENT', -amount, -amount);
      });
    },
    settleSpin(game, operation, cost, outcome, { interestPercent = 0n } = {}) {
      whole(cost);
      whole(interestPercent, 0n);
      return bankOperation(game, operation, 'GAME_DEBIT', -cost, (ledger, wallet) => {
        if (cost > wallet.available) {
          if (cost <= wallet.balance) throw new RangeError('Invalid balance, debt or reserve');
          throw new Error('Недостаточно доступных средств.');
        }
        const result = outcome();
        whole(result.payout, 0n);
        const interest = wallet.debt > 0n ? (cost * interestPercent + 99n) / 100n : 0n;
        journal(ledger, game, operation, 'GAME_DEBIT', -cost);
        if (result.payout) journal(ledger, game, operation, 'GAME_PAYOUT', result.payout);
        // Keep the journal readable by already open casino tabs using the existing schema.
        if (interest) journal(ledger, game, operation, 'CORRECTION', 0n, interest);
        return { ...result, interest };
      });
    },
  };
  return {
    bank,
    close() {
      channel?.close();
      channel = null;
      db.close();
    },
    royalAccount: account,
    async royalSpin(count, stake) {
      const cost = royalCost(count, stake);
      const { duplicate, ...result } = await bank.settleSpin(royal, crypto.randomUUID(), cost, () => {
        const board = royalDraw();
        return { board, ...royalPayout(board, count, stake) };
      });
      return result;
    },
    async royalLoan() {
      return (await bank.loan(crypto.randomUUID())).wallet;
    },
    async royalRepay(amount) {
      return (await bank.repay(crypto.randomUUID(), amount)).wallet;
    },
    snapshot,
    royalCards(request) {
      return run((profile, ledger) => cardRequest(profile, ledger, visibleWallet(profile, ledger.wallet), request));
    },
    presentation() {
      return run((profile, ledger, entries) => read(profile.pendingReveal
        ? { profile: { wallet: visibleWallet(profile, ledger.wallet), pendingReveal: profile.pendingReveal } }
        : { profile: hideCards(profile), journal: [...entries, ...ledger.appended] }));
    },
    createChampionship(format, roster, baseStake = 1n) {
      whole(baseStake);
      return run((profile, ledger) => {
        assertRevealed(profile);
        const active = profile.tournaments[profile.active];
        if (active && !active.sport.champion) throw new Error('Finish the active championship first');
        if (ledger.wallet.reserved) throw new Error('Cancel reserved bets first');
        const id = crypto.randomUUID();
        const sport = createTournament(format, roster, rng);
        profile.tournaments[id] = { id, sport, baseStake, bets: [], checkpoints: {} };
        profile.active = id;
        return write(id);
      });
    },
    prepare(id, index) {
      return run((profile) => {
        const tournament = current(profile, id, index);
        if (tournament.sport.stages[index].prepared) return read(tournament.sport.stages[index]);
        tournament.sport = prepareStage(tournament.sport, rng);
        return write(tournament.sport.stages[index]);
      });
    },
    setBaseStake(id, index, amount) {
      whole(amount);
      return run((profile) => {
        current(profile, id, index).baseStake = amount;
        return write(amount);
      });
    },
    placeBet(id, index, match, outcome, amount) {
      return run((profile, ledger) => {
        const tournament = current(profile, id, index);
        if (!Number.isInteger(match) || match < 0) throw new Error('Invalid match');
        const quote = quoteBet(tournament.sport.stages[index], match, outcome, amount ?? tournament.baseStake);
        let bet = tournament.bets.find((item) => item.state === 'RESERVED' && item.stage === index &&
          item.match === match && item.category === quote.category);
        const previous = bet?.amount ?? 0n;
        if (!bet) {
          bet = { id: crypto.randomUUID() };
          tournament.bets.push(bet);
        }
        const delta = quote.amount - previous;
        if (delta) {
          journal(ledger, football, bet.id, delta > 0n ? 'RESERVE' : 'RELEASE', 0n, 0n, delta);
        }
        Object.assign(bet, quote, { tournament: id, stage: index, match, state: 'RESERVED', payout: null });
        return write(bet);
      });
    },
    cancelBet(id, index, betId) {
      return run((profile, ledger) => {
        const tournament = current(profile, id, index);
        const bet = tournament.bets.find(({ id }) => id === betId);
        if (bet?.state === 'CANCELLED' && bet.stage === index) return read(bet);
        if (!bet || bet.stage !== index || bet.state !== 'RESERVED') throw new Error('Bet cannot be cancelled');
        journal(ledger, football, bet.id, 'RELEASE', 0n, 0n, -bet.amount);
        bet.state = 'CANCELLED';
        return write(bet);
      });
    },
    start(id, index, { skip = false, watchMatch } = {}) {
      if (typeof skip !== 'boolean' || (skip && watchMatch !== undefined)) throw new TypeError('Invalid stage options');
      return run((profile, ledger) => {
        const saved = getTournament(profile, id).checkpoints[index];
        if (Number.isInteger(index) && saved) {
          if (profile.pendingReveal) {
            if (!sameWatch(profile.pendingReveal, id, index, watchMatch)) throw new Error(watchRequired);
            return read(profile.pendingReveal);
          }
          return read(saved);
        }
        const tournament = current(profile, id, index);
        if (watchMatch !== undefined && (!Number.isInteger(watchMatch) ||
            !tournament.sport.stages[index].fixtures[watchMatch])) throw new Error('Unknown broadcast match');
        const bets = tournament.bets.filter((bet) => bet.stage === index && bet.state === 'RESERVED');
        if (skip && ledger.wallet.reserved) throw new Error('Cancel reserved bets before skipping');
        const balanceBefore = ledger.wallet.balance;
        let totalBet = 0n;
        let totalPayout = 0n;
        let won = 0;
        let lost = 0;
        for (const bet of bets) {
          bet.state = 'ACCEPTED';
          totalBet += bet.amount;
          journal(ledger, football, bet.id, 'BET_DEBIT', -bet.amount, 0n, -bet.amount);
        }
        tournament.sport = advanceStage(tournament.sport, { skip, rng });
        const stage = tournament.sport.stages[index];
        for (const bet of bets) {
          if (winningMarkets(stage.results[bet.match].result.regulation).has(bet.outcome)) {
            bet.state = 'WON';
            bet.payout = bet.potential;
            totalPayout += bet.payout;
            won++;
            journal(ledger, football, bet.id, 'PAYOUT', bet.payout);
          } else {
            bet.state = 'LOST';
            bet.payout = 0n;
            lost++;
          }
        }
        const checkpoint = {
          tournament: id, stage: index, skipped: skip, at: new Date().toISOString(),
          balanceBefore, balanceAfter: ledger.wallet.balance,
          totalBet, totalPayout, netResult: totalPayout - totalBet, won, lost,
        };
        tournament.checkpoints[index] = checkpoint;
        if (watchMatch !== undefined) {
          profile.pendingReveal = { tournament: id, stage: index, match: watchMatch };
          return write(profile.pendingReveal);
        }
        return write(checkpoint);
      });
    },
    broadcastMatch(id, index, match) {
      return run((profile) => {
        if (profile.pendingReveal && !sameWatch(profile.pendingReveal, id, index, match)) {
          throw new Error(watchRequired);
        }
        const tournament = getTournament(profile, id);
        const stage = tournament.sport.stages[index];
        const record = stage?.results?.[match];
        if (!Number.isInteger(index) || !Number.isInteger(match) || !record) throw new Error('Показ доступен после завершения этапа.');
        return read({ tournament: id, stage: index, at: tournament.checkpoints[index].at, stageId: stage.id,
          matches: { [match]: { result: record.result, locked: record.locked } } });
      });
    },
    revealStage(id, index, match) {
      return run((profile) => {
        if (!profile.pendingReveal || !sameWatch(profile.pendingReveal, id, index, match)) return read(false);
        delete profile.pendingReveal;
        return write(true);
      });
    },
    stageSummary(id, index) {
      return run((profile) => {
        assertRevealed(profile);
        const tournament = getTournament(profile, id);
        const checkpoint = tournament.checkpoints[index];
        if (!Number.isInteger(index) || !checkpoint) throw new Error('Stage is not complete');
        const bets = tournament.bets.filter((bet) => bet.stage === index);
        return read({
          ...checkpoint,
          matches: tournament.sport.stages[index].results.map((match, i) => ({
            ...match, bets: bets.filter((bet) => bet.match === i),
          })),
          tables: tournamentTables({ ...tournament.sport, stages: tournament.sport.stages.slice(0, index + 1) }),
        });
      });
    },
    async exportBackup() {
      const state = await snapshot();
      assertBackupAvailable(state.profile);
      return exportSnapshot(state);
    },
    async importBackup(text, confirm) {
      await run((profile) => { assertBackupAvailable(profile); return read(null); });
      const incoming = await readBackup(text, user);
      assertBackupAvailable(incoming.profile);
      if (typeof confirm !== 'function' || await confirm({
        user, wallet: incoming.profile.wallet, entries: incoming.journal.length,
      }) !== true) return false;
      await replaceBackup(db, user, incoming, assertBackupAvailable);
      notify();
      return true;
    },
  };
}
