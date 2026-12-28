import { loadTeams } from '../football/index.mjs';
import { createAudio, createBroadcast, drawPitch, matchIdentity } from './index.mjs';

const $ = (id) => document.getElementById(id);
let storage;
try { storage = localStorage; } catch { /* Optional display settings only. */ }
const audio = createAudio({ storage: storage ?? null });
const penaltyKicks = Array.from({ length: 10 }, (_, i) => ({ side: i % 2, scored: i < 9 }));
const cases = {
  regular: { names: ['Argentina', 'France'], regulation: [2, 1], winner: 0 },
  draw: { names: ['Morocco', 'Japan'], regulation: [0, 0], winner: null },
  extra: { names: ['Madrid Royal', 'München Adler'], regulation: [2, 2], extraTime: [1, 0], winner: 0 },
  penalties: { names: ['London Crown', 'Paris Élite'], regulation: [1, 1], extraTime: [0, 0],
    penalties: { goals: [5, 4], kicks: [5, 5] }, penaltyKicks, winner: 0 },
  large: { names: ['Brazil', 'Canada'], regulation: [8, 3], winner: 0 },
};
const labels = {
  possession: 'Владение', shots: 'Удары', onTarget: 'В створ', corners: 'Угловые',
  fouls: 'Нарушения', offsides: 'Офсайды',
};
const statuses = {
  idle: 'Готов к запуску', playing: 'В эфире', paused: 'Пауза', finished: 'Матч завершён',
  skipped: 'Показ пропущен. На табло — зафиксированный результат.',
};
const phaseLabel = {
  first: '1-й тайм', second: '2-й тайм', 'extra-first': '1-й доп. тайм',
  'extra-second': '2-й доп. тайм', post: 'Пенальти',
};

let playback;
let roster;
let lastUi = -Infinity;
let lastComment = '';
const cells = Object.fromEntries(Object.entries(labels).map(([field, label]) => {
  const box = document.createElement('div');
  box.className = 'stat';
  box.append(label);
  const value = document.createElement('strong');
  box.append(value);
  $('stats').append(box);
  return [field, value];
}));

function showTeam(element, kit) {
  const badge = document.createElement('span');
  badge.className = 'badge';
  badge.dataset.shape = kit.badge;
  badge.style.setProperty('--badge-color', kit.badgeColor);
  badge.textContent = kit.initials;
  badge.setAttribute('aria-hidden', 'true');
  const shirt = document.createElement('span');
  shirt.className = 'kit';
  shirt.style.background = kit.shirt;
  shirt.setAttribute('aria-hidden', 'true');
  element.replaceChildren(badge, kit.name, shirt);
}

function drawUi() {
  if (!playback) return;
  const { minute, phase, type, status, stats } = playback.view();
  const ended = status === 'finished' || status === 'skipped';
  $('score').textContent = stats.score.join(' : ');
  $('phase').textContent = ended ? 'Финальный счёт' : type === 'HALF_TIME' ? 'Перерыв' :
    type === 'REGULATION_END' ? 'Основное время завершено' :
      phase === 'post' ? 'Пенальти' : `${phaseLabel[phase]} · ${minute}′`;
  $('penalty-score').hidden = !stats.penaltyKicks.some(Boolean) && !(phase === 'post' && !ended);
  $('penalty-score').textContent = `Пен. ${stats.penalties.join(' : ')}`;
  if ($('status').textContent !== statuses[status]) $('status').textContent = statuses[status];
  $('play').disabled = ended || status === 'playing';
  $('play').textContent = status === 'paused' ? 'Продолжить' : 'Начать';
  $('pause').disabled = status !== 'playing';
  $('skip').disabled = ended;
  for (const [field, element] of Object.entries(cells)) {
    const suffix = field === 'possession' ? '%' : '';
    const text = stats[field].map((value) => value + suffix).join(' : ');
    if (text !== element.textContent) element.textContent = text;
  }
  const comments = status === 'idle' ? [] : playback.recent();
  const joined = comments.join('\n');
  if (joined !== lastComment) {
    lastComment = joined;
    $('comments').replaceChildren(...comments.map((text) => {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    }));
  }
}

function selectScenario() {
  playback?.destroy();
  audio.pause();
  const scenario = $('scenario').value;
  const { names, regulation, extraTime = null, penalties = null, penaltyKicks, winner } = cases[scenario];
  const teams = names.map((name) => roster.get(name));
  const kits = matchIdentity(teams);
  const pitch = drawPitch($('pitch'), kits);
  showTeam($('home'), kits[0]);
  showTeam($('away'), kits[1]);
  const { playback: next } = createBroadcast({
    matchId: `demo:${scenario}`, seed: `royal-${scenario}-1`, teams,
    result: { regulation, extraTime, penalties, ...(penaltyKicks ? { penaltyKicks } : {}), winner },
  }, {
    storage,
    onFrame(scene) {
      pitch(scene);
      if (performance.now() - lastUi >= 180) {
        lastUi = performance.now();
        drawUi();
      }
    },
    onEvent(event) { audio.play(event); },
    onState(status) {
      if (status === 'finished') audio.end();
      else if (status !== 'playing') audio.pause();
      drawUi();
    },
  });
  playback = next;
  playback.draw();
  drawUi();
}

$('scenario').onchange = selectScenario;
$('play').onclick = () => { void audio.resume(); playback.start(); };
$('pause').onclick = () => playback.pause();
$('skip').onclick = () => playback.skip();
$('sound').checked = audio.settings.enabled;
$('volume').value = audio.settings.volume * 100;
$('sound').onchange = () => {
  audio.setEnabled($('sound').checked);
  if (playback?.view().status === 'playing' && $('sound').checked) void audio.resume();
};
$('volume').oninput = () => audio.setVolume(Number($('volume').value) / 100);
window.addEventListener('resize', () => { if (!document.hidden) playback?.draw(); }, { passive: true });
window.addEventListener('pagehide', () => { playback?.pause(); audio.pause(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) audio.pause(); });

try {
  const all = await Promise.all([loadTeams('world'), loadTeams('champions')]);
  roster = new Map(all.flat().map((team) => [team.name, team]));
  selectScenario();
  $('scenario').disabled = false;
} catch (error) {
  $('status').textContent = `Стенд недоступен. ${error.message}`;
}
