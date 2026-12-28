import { validateCards } from '../cards/state.mjs';
import { marketCategory, winningMarkets } from './bets.mjs';
import { potentialPayout } from './payout.mjs';
import { openLedger } from './wallet.mjs';

const money = (value) => typeof value === 'bigint' && value >= 0n;
const record = (value) => value && typeof value === 'object' && !Array.isArray(value);
const assert = (condition) => {
  if (!condition) throw new Error('Profile integrity check failed');
};

export function validateProfile(profile, wallet, entries) {
  assert(profile.version === 1 && entries.length > 0 && profile.user === entries[0].user);
  assert(profile.journalHead?.seq === entries.at(-1).seq &&
    profile.journalHead.seal === entries.at(-1).seal);
  assert(record(profile.tournaments));
  assert(profile.active === null || Object.hasOwn(profile.tournaments, profile.active));
  if (profile.pendingReveal !== undefined) {
    const pending = profile.pendingReveal;
    assert(record(pending) && typeof pending.tournament === 'string' && pending.tournament === profile.active &&
      Number.isInteger(pending.stage) && pending.stage >= 0 && Number.isInteger(pending.match) && pending.match >= 0);
    const { sport, checkpoints } = profile.tournaments[pending.tournament];
    const checkpoint = checkpoints[pending.stage];
    assert(pending.stage === sport.cursor - 1 && checkpoint && !checkpoint.skipped &&
      sport.stages[pending.stage]?.results?.[pending.match] && money(checkpoint.totalPayout) &&
      wallet.available >= checkpoint.totalPayout);
  }
  const source = entries[0].type === 'MIGRATION';
  assert(source === Boolean(profile.archive));
  if (source) {
    const { user, key, raw } = profile.archive;
    const archived = JSON.parse(raw);
    assert(user === profile.user && key === `royal-family-v1-${user}` && Array.isArray(archived.history));
    assert(Number.isSafeInteger(Math.ceil(archived.balance)) && Number.isSafeInteger(Math.ceil(archived.debt)));
    assert(entries[0].delta.balance === BigInt(Math.ceil(archived.balance)) &&
      entries[0].delta.debt === BigInt(Math.ceil(archived.debt)));
  } else {
    assert(entries[0].type === 'INITIAL_BALANCE' && entries[0].delta.balance === 1_000_000n);
  }
  const operations = new Map();
  for (const entry of entries) {
    if (entry.game !== 'football') continue;
    assert(['RESERVE', 'RELEASE', 'BET_DEBIT', 'PAYOUT'].includes(entry.type));
    const aggregate = operations.get(entry.operation) ?? { balance: 0n, reserved: 0n, debit: 0n, payout: 0n };
    aggregate.balance += entry.delta.balance;
    aggregate.reserved += entry.delta.reserved;
    if (entry.type === 'BET_DEBIT') aggregate.debit -= entry.delta.balance;
    if (entry.type === 'PAYOUT') aggregate.payout += entry.delta.balance;
    operations.set(entry.operation, aggregate);
  }
  let reserved = 0n;
  const ids = new Set();
  for (const [id, tournament] of Object.entries(profile.tournaments)) {
    const { sport, bets, checkpoints, baseStake } = tournament;
    assert(id === tournament.id && record(sport) && Array.isArray(bets) && record(checkpoints));
    const stageCount = { world: 9, champions: 13 }[sport.format];
    assert(stageCount && sport.version === 1 && money(baseStake) && baseStake > 0n &&
      Array.isArray(sport.stages) && sport.stages.length === stageCount &&
      Number.isInteger(sport.cursor) && sport.cursor >= 0 && sport.cursor <= stageCount);
    assert(Object.keys(checkpoints).length === sport.cursor && Boolean(sport.champion) === (sport.cursor === stageCount));
    const categories = new Set();
    const settlements = new Map();
    for (const bet of bets) {
      const { state, amount, stage, match, outcome, category, potential, payout } = bet;
      assert(typeof bet.id === 'string' && bet.id.length > 0 && !ids.has(bet.id));
      ids.add(bet.id);
      assert(bet.tournament === id && Number.isInteger(stage) && stage >= 0 && stage <= sport.cursor &&
        Number.isInteger(match) && match >= 0 && Boolean(sport.stages[stage]?.fixtures?.[match]));
      assert(category === marketCategory(outcome) && money(amount) && amount > 0n &&
        potential === potentialPayout(amount, bet.probability) && bet.odds === 1 / bet.probability);
      const flow = operations.get(bet.id);
      assert(flow);
      operations.delete(bet.id);
      if (state !== 'CANCELLED') {
        const key = `${stage}:${match}:${category}`;
        assert(!categories.has(key));
        categories.add(key);
      }
      if (state === 'RESERVED') {
        const market = sport.stages[stage]?.prepared?.[match]?.markets.find(({ id }) => id === outcome);
        assert(id === profile.active && stage === sport.cursor && payout === null &&
          market?.probability === bet.probability && market.odds === bet.odds);
        assert(flow.reserved === amount && flow.balance === 0n && flow.debit === 0n && flow.payout === 0n);
        reserved += amount;
      } else if (state === 'CANCELLED') {
        assert(payout === null && flow.reserved === 0n && flow.balance === 0n && flow.debit === 0n && flow.payout === 0n);
      } else {
        const matchResult = sport.stages[stage]?.results?.[match]?.result;
        const won = matchResult && winningMarkets(matchResult.regulation).has(outcome);
        assert(stage < sport.cursor && matchResult && state === (won ? 'WON' : 'LOST') &&
          payout === (won ? potential : 0n));
        assert(flow.reserved === 0n && flow.debit === amount && flow.payout === payout &&
          flow.balance === payout - amount);
        const settled = settlements.get(stage) ?? { stake: 0n, payout: 0n, won: 0, lost: 0 };
        settled.stake += amount;
        settled.payout += payout;
        if (won) settled.won++;
        else settled.lost++;
        settlements.set(stage, settled);
      }
    }
    for (let i = 0; i < sport.cursor; i++) {
      const checkpoint = checkpoints[i];
      const stage = sport.stages[i];
      const { stake, payout, won, lost } = settlements.get(i) ?? { stake: 0n, payout: 0n, won: 0, lost: 0 };
      assert(checkpoint && checkpoint.stage === i && checkpoint.tournament === id &&
        checkpoint.skipped === stage.skipped && Array.isArray(stage.results) &&
        stage.results.length === stage.fixtures.length && checkpoint.totalBet === stake &&
        checkpoint.totalPayout === payout && checkpoint.netResult === payout - stake &&
        checkpoint.won === won && checkpoint.lost === lost && money(checkpoint.balanceBefore) &&
        money(checkpoint.balanceAfter) && checkpoint.balanceAfter === checkpoint.balanceBefore + checkpoint.netResult);
      assert(!checkpoint.skipped || stake === 0n);
    }
  }
  assert(reserved === wallet.reserved && operations.size === 0);
  validateCards(profile, entries);
}

export function validateSnapshot(snapshot, user) {
  assert(snapshot.profile?.user === user && Array.isArray(snapshot.journal) && snapshot.journal.length);
  const ledger = openLedger(user, snapshot.journal);
  const wallet = ledger.wallet;
  assert(Object.keys(wallet).every((key) => snapshot.profile.wallet?.[key] === wallet[key]));
  validateProfile(snapshot.profile, wallet, snapshot.journal);
  for (const { sport } of Object.values(snapshot.profile.tournaments)) validateSport(sport);
}

const score = (value) => Array.isArray(value) && value.length === 2 &&
  value.every((goal) => Number.isSafeInteger(goal) && goal >= 0);

function validateSport({ teams, lottery, stages, cursor, format, groups, champion, thirdPlace }) {
  const counts = format === 'world'
    ? [24, 24, 24, 16, 8, 4, 2, 1, 1]
    : [18, 18, 18, 18, 18, 18, 18, 18, 8, 8, 4, 2, 1];
  const names = Object.keys(teams);
  const teamCount = format === 'world' ? 48 : 36;
  assert(names.length === teamCount && Object.keys(lottery).length === teamCount &&
    new Set(Object.values(lottery)).size === teamCount &&
    names.every((name) => teams[name].name === name && Number.isInteger(lottery[name])));
  assert(format === 'world'
    ? Array.isArray(groups) && groups.length === 12 &&
      groups.every((group) => Array.isArray(group) && group.length === 4) &&
      new Set(groups.flat()).size === teamCount && groups.flat().every((name) => Object.hasOwn(teams, name))
    : groups === null);
  const playedLeague = format === 'world' ? 3 : 8;
  for (const [i, stage] of stages.entries()) {
    assert(typeof stage.id === 'string' && (i < playedLeague ? stage.id === `round:${i + 1}` : !stage.id.startsWith('round:')));
    if (i <= cursor || i < playedLeague) assert(Array.isArray(stage.fixtures));
    if (stage.fixtures !== null) {
      assert(Array.isArray(stage.fixtures) && stage.fixtures.length === counts[i] &&
        new Set(stage.fixtures.flat()).size === 2 * counts[i] &&
        stage.fixtures.every((pair) => Array.isArray(pair) && pair.length === 2 &&
          pair.every((name) => Object.hasOwn(teams, name))));
    }
    if (stage.prepared) {
      assert(i === cursor && stage.prepared.length === counts[i]);
      for (const [match, { locked, markets }] of stage.prepared.entries()) {
        assert(Array.isArray(locked) && locked.length === 2 &&
          locked.every(({ name, UNP }, index) => name === stage.fixtures[match][index] &&
            Number.isInteger(UNP) && UNP >= 1 && UNP <= 100));
        assert(Array.isArray(markets) && markets.length === 67 && new Set(markets.map(({ id }) => id)).size === 67 &&
          markets.every(({ id, probability, odds, displayOdds }) => marketCategory(id) &&
            probability > 0 && probability < 1 && odds === 1 / probability && /^\d+\.\d{2}$/.test(displayOdds)));
      }
    }
    if (i >= cursor) {
      assert(!stage.results);
      continue;
    }
    for (const [match, { teams: pair, result }] of stage.results.entries()) {
      assert(Array.isArray(pair) && pair.length === 2 && pair.every((name, side) => name === stage.fixtures[match][side]));
      assert(score(result.regulation) && (result.extraTime === null || score(result.extraTime)) &&
        score(result.finalScore) && result.finalScore.every((goals, side) =>
          goals === result.regulation[side] + (result.extraTime?.[side] ?? 0)));
      const decision = result.penalties?.goals ?? result.finalScore;
      assert(score(decision) && result.winner === (decision[0] === decision[1] ? null : decision[0] > decision[1] ? 0 : 1) &&
        (i < playedLeague ? result.extraTime === null && result.penalties === null : result.winner !== null));
    }
  }
  const winner = (stage) => stage?.results?.[0]?.teams[stage.results[0].result.winner];
  assert(champion === (cursor === stages.length ? winner(stages.at(-1)) : null));
  assert(thirdPlace === (format === 'world' && cursor > 7 ? winner(stages[7]) : null));
}
