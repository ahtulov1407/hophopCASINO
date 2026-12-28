import { createAudio, createBroadcast, drawPitch, matchIdentity } from './index.mjs';

const markup = `
  <section class="scoreboard panel" aria-label="Табло">
    <div id="home" class="team"></div>
    <div class="score">
      <span id="phase" class="phase">Загрузка</span>
      <output id="score" aria-label="Текущий счёт">0 : 0</output>
      <span id="penalty-score" class="penalty" hidden></span>
    </div>
    <div id="away" class="team away"></div>
  </section>
  <div class="broadcast">
    <section class="panel stage" aria-label="Матч">
      <canvas id="pitch" width="678" height="456" role="img"
        aria-label="Футбольное поле, вид сверху, две команды по 11 игроков и мяч"></canvas>
      <div class="controls">
        <button id="play" class="primary" disabled>Начать</button>
        <button id="pause" disabled>Пауза</button>
        <button id="skip" disabled>Пропустить показ</button>
        <span class="audio-controls">
          <label><input id="sound" type="checkbox"> Звук</label>
          <label class="volume">Громкость <input id="volume" type="range" min="0" max="100" aria-label="Громкость"></label>
        </span>
      </div>
      <p id="status" role="status">Загрузка трансляции…</p>
    </section>
    <section class="panel commentary" aria-label="Ход матча">
      <h2>Ход матча</h2>
      <ol id="comments" aria-live="polite"></ol>
    </section>
  </div>
  <section class="panel statistics" aria-label="Статистика">
    <h2>Статистика</h2><div id="stats" class="stats-grid"></div>
  </section>`;
const labels = {
  possession: 'Владение', shots: 'Удары', onTarget: 'В створ', corners: 'Угловые',
  fouls: 'Нарушения', offsides: 'Офсайды',
};
const statuses = {
  idle: 'Готов к запуску', playing: 'В эфире', paused: 'Пауза', finished: 'Матч завершён',
  skipped: 'Показ пропущен. На табло — зафиксированный результат.',
};
const phases = {
  first: '1-й тайм', second: '2-й тайм', 'extra-first': '1-й доп. тайм',
  'extra-second': '2-й доп. тайм', post: 'Пенальти',
};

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

export function mountBroadcastView(root, storage) {
  root.innerHTML = markup;
  const $ = (id) => root.querySelector(`#${id}`);
  const audio = createAudio({ storage: storage ?? null });
  let playback;
  let lastUi = -Infinity;
  let lastComment = '';
  const cells = Object.fromEntries(Object.entries(labels).map(([field, label]) => {
    const box = document.createElement('div');
    box.className = 'stat';
    const value = document.createElement('strong');
    box.append(label, value);
    $('stats').append(box);
    return [field, value];
  }));
  function drawUi() {
    if (!playback) return;
    const { minute, phase, type, status, stats } = playback.view();
    const ended = status === 'finished' || status === 'skipped';
    $('score').textContent = stats.score.join(' : ');
    $('phase').textContent = ended ? 'Финальный счёт' : type === 'HALF_TIME' ? 'Перерыв' :
      type === 'REGULATION_END' ? 'Основное время завершено' :
        phase === 'post' ? 'Пенальти' : `${phases[phase]} · ${minute}′`;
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
  function play() { void audio.resume(); playback?.start(); }
  $('play').onclick = play;
  $('pause').onclick = () => playback?.pause();
  $('skip').onclick = () => playback?.skip();
  $('sound').checked = audio.settings.enabled;
  $('volume').value = audio.settings.volume * 100;
  $('sound').onchange = () => {
    audio.setEnabled($('sound').checked);
    if (playback?.view().status === 'playing' && $('sound').checked) void audio.resume();
  };
  $('volume').oninput = () => {
    audio.setVolume(Number($('volume').value) / 100);
    if (playback?.view().status === 'playing' && audio.settings.enabled) void audio.resume();
  };
  const resize = () => { if (!document.hidden) playback?.draw(); };
  const hide = () => { playback?.pause(); audio.pause(); };
  const visibility = () => { if (document.hidden) audio.pause(); };
  window.addEventListener('resize', resize, { passive: true });
  window.addEventListener('pagehide', hide);
  document.addEventListener('visibilitychange', visibility);
  return {
    select(input, autoplay = false, onComplete) {
      playback?.destroy();
      audio.pause();
      const kits = matchIdentity(input.teams);
      const pitch = drawPitch($('pitch'), kits);
      showTeam($('home'), kits[0]);
      showTeam($('away'), kits[1]);
      ({ playback } = createBroadcast(input, {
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
          if (status === 'finished' || status === 'skipped') onComplete?.();
        },
      }));
      playback.draw();
      drawUi();
      const { status } = playback.view();
      if (status === 'finished' || status === 'skipped') onComplete?.();
      else if (autoplay && status === 'idle') play();
    },
    destroy() {
      playback?.destroy();
      audio.close();
      window.removeEventListener('resize', resize);
      window.removeEventListener('pagehide', hide);
      document.removeEventListener('visibilitychange', visibility);
    },
  };
}
