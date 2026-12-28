import { loadTeams } from '../football/index.mjs';
import { mountBroadcastView } from './view.mjs';

const penaltyKicks = Array.from({ length: 10 }, (_, i) => ({ side: i % 2, scored: i < 9 }));
const cases = {
  regular: { names: ['Argentina', 'France'], regulation: [2, 1], winner: 0 },
  draw: { names: ['Morocco', 'Japan'], regulation: [0, 0], winner: null },
  extra: { names: ['Madrid Royal', 'München Adler'], regulation: [2, 2], extraTime: [1, 0], winner: 0 },
  penalties: { names: ['London Crown', 'Paris Élite'], regulation: [1, 1], extraTime: [0, 0],
    penalties: { goals: [5, 4], kicks: [5, 5] }, penaltyKicks, winner: 0 },
  large: { names: ['Brazil', 'Canada'], regulation: [8, 3], winner: 0 },
};
const scenario = document.getElementById('scenario');
let storage;
try { storage = localStorage; } catch { /* Optional display settings only. */ }
const view = mountBroadcastView(document.getElementById('broadcast-view'), storage);
try {
  const all = await Promise.all([loadTeams('world'), loadTeams('champions')]);
  const roster = new Map(all.flat().map((team) => [team.name, team]));
  scenario.onchange = () => {
    const { names, regulation, extraTime = null, penalties = null, penaltyKicks: sequence, winner } = cases[scenario.value];
    view.select({
      matchId: `demo:${scenario.value}`, seed: `royal-${scenario.value}-1`,
      teams: names.map((name) => roster.get(name)),
      result: { regulation, extraTime, penalties, ...(sequence ? { penaltyKicks: sequence } : {}), winner },
    });
  };
  scenario.onchange();
  scenario.disabled = false;
} catch (error) {
  document.getElementById('status').textContent = `Стенд недоступен. ${error.message}`;
}
