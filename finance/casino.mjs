import { advanceStage, createTournament, prepareStage, tournamentTables } from '../football/index.mjs';
import { royalCost, royalDraw, royalPayout } from '../royal-family.mjs';
import { exportSnapshot, readBackup } from '../storage/backup.mjs';
import { access, openDatabase, replaceBackup } from '../storage/indexed.mjs';
import { quoteBet, winningMarkets } from './bets.mjs';
import { validateProfile } from './profile.mjs';

const royal = 'royal-family';
const football = 'football';
const million = 1_000_000n;
const read = (value) => ({ value, changed: false });
const write = (value) => ({ value, changed: true });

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
  const run = (action) => access(db, user, legacy, validateProfile, action);
  const snapshot = () => run((profile, ledger, entries) =>
    read({ profile, journal: [...entries, ...ledger.appended] }));
  return {
    close() { db.close(); },
    royalAccount() {
      return run((profile, ledger, entries) => read({
        wallet: ledger.wallet,
        archive: profile.archive,
        history: entries.filter(({ game }) => game === royal),
      }));
    },
    royalSpin(count, stake) {
      const cost = royalCost(count, stake);
      return run((_, ledger) => {
        const operation = crypto.randomUUID();
        journal(ledger, royal, operation, 'GAME_DEBIT', -cost);
        const board = royalDraw();
        const { payout, legend } = royalPayout(board, count, stake);
        if (payout) journal(ledger, royal, operation, 'GAME_PAYOUT', payout);
        return write({ board, legend, payout, wallet: ledger.wallet });
      });
    },
    royalLoan() {
      return run((_, ledger) => {
        if (ledger.wallet.balance > million) throw new Error('Loan unavailable');
        journal(ledger, royal, crypto.randomUUID(), 'LOAN', million, million);
        return write(ledger.wallet);
      });
    },
    royalRepay(amount) {
      return run((_, ledger) => {
        whole(amount);
        journal(ledger, royal, crypto.randomUUID(), 'REPAYMENT', -amount, -amount);
        return write(ledger.wallet);
      });
    },
    snapshot,
    createChampionship(format, roster, baseStake = 1n) {
      whole(baseStake);
      return run((profile, ledger) => {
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
    start(id, index, { skip = false } = {}) {
      if (typeof skip !== 'boolean') throw new TypeError('Invalid skip option');
      return run((profile, ledger) => {
        const saved = getTournament(profile, id).checkpoints[index];
        if (Number.isInteger(index) && saved) return read(saved);
        const tournament = current(profile, id, index);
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
        return write(checkpoint);
      });
    },
    stageSummary(id, index) {
      return run((profile) => {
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
    async exportBackup() { return exportSnapshot(await snapshot()); },
    async importBackup(text, confirm) {
      const snapshot = await readBackup(text, user);
      if (typeof confirm !== 'function' || await confirm({
        user, wallet: snapshot.profile.wallet, entries: snapshot.journal.length,
      }) !== true) return false;
      await replaceBackup(db, user, snapshot);
      return true;
    },
  };
}
