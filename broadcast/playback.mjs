import { eventIndex, matchClock } from './timeline.mjs';
import { sceneFor } from './scene.mjs';
import { statisticsFor } from './statistics.mjs';

const terminal = new Set(['finished', 'skipped']);

export function createPlayback(timeline, {
  comments = [], restored, rate = 1, now = () => performance.now(),
  requestFrame = (fn) => requestAnimationFrame(fn), cancelFrame = (id) => cancelAnimationFrame(id),
  onFrame = () => {}, onEvent = () => {}, onState = () => {}, onCheckpoint = () => {},
  visibility = globalThis.document,
} = {}) {
  if (!Number.isFinite(rate) || rate <= 0) throw new RangeError('Invalid playback rate');
  const { events, duration } = timeline;
  const scene = sceneFor(events);
  const stats = statisticsFor(events);
  let position = Number.isFinite(restored?.position) ? Math.min(duration, Math.max(0, restored.position)) : 0;
  let status = terminal.has(restored?.status) && position === duration ? restored.status :
    restored ? 'paused' : 'idle';
  let index = eventIndex(events, position);
  let dispatched = restored ? index : -1;
  let frameId;
  let lastTime;
  let lastFrame = -Infinity;
  let lastCheckpoint = -Infinity;
  let frameBudget = 0;
  let disposed = false;

  function checkpoint() { return { position, status }; }
  function view() {
    return {
      position, status, duration, minute: matchClock(timeline, position),
      phase: events[index]?.phase ?? 'first', type: events[index]?.type,
      stats: stats(position, index),
    };
  }
  function checkpointNow() {
    lastCheckpoint = now();
    onCheckpoint(checkpoint());
  }
  function paint() {
    const started = now();
    onFrame(scene(position, index), checkpoint());
    frameBudget = frameBudget * 0.9 + (now() - started) * 0.1;
  }
  function stop(next, at = position) {
    if (frameId !== undefined) cancelFrame(frameId);
    frameId = undefined;
    status = next;
    position = at;
    index = eventIndex(events, position);
    dispatched = index;
    checkpointNow();
    onState(status);
    paint();
  }
  function emit() {
    while (dispatched < index) onEvent(events[++dispatched]);
  }
  function tick(timestamp) {
    frameId = undefined;
    if (status !== 'playing') return;
    position = Math.min(duration, position + Math.max(0, timestamp - lastTime) * rate / 1000);
    lastTime = timestamp;
    index = eventIndex(events, position);
    emit();
    if (position === duration) {
      stop('finished', duration);
      return;
    }
    if (timestamp - lastCheckpoint >= 5000) checkpointNow();
    const frameInterval = frameBudget > 18 ? 50 : 1000 / 30;
    if (timestamp - lastFrame >= frameInterval - 1) {
      paint();
      lastFrame = timestamp;
    }
    if (status === 'playing') frameId = requestFrame(tick);
  }
  function start() {
    if (disposed || status === 'playing' || terminal.has(status) || visibility?.hidden) return;
    status = 'playing';
    lastTime = now();
    lastFrame = -Infinity;
    onState(status);
    emit();
    checkpointNow();
    frameId = requestFrame(tick);
  }
  function pause() {
    if (status === 'playing') stop('paused');
  }
  function hide() { if (visibility.hidden) pause(); }
  visibility?.addEventListener('visibilitychange', hide);

  return {
    start, resume: start, pause,
    finish() { if (!disposed && !terminal.has(status)) stop('finished', duration); },
    skip() { if (!disposed && !terminal.has(status)) stop('skipped', duration); },
    checkpoint, view, draw: paint,
    history() { return comments.slice(0, index + 1).filter(Boolean); },
    recent(limit = 6) {
      const recent = [];
      for (let i = index; i >= 0 && recent.length < limit; i--) {
        if (comments[i]) recent.push(comments[i]);
      }
      return recent.reverse();
    },
    destroy() {
      pause();
      disposed = true;
      visibility?.removeEventListener('visibilitychange', hide);
    },
  };
}
