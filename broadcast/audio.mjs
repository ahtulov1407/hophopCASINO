const key = 'hophop:broadcast:sound:v1';
const whistles = new Set(['KICK_OFF', 'FOUL', 'OFFSIDE', 'HALF_TIME', 'REGULATION_END', 'FULL_TIME']);
const kicks = new Set(['PASS', 'SHOT', 'SHOT_WIDE', 'PENALTY_KICK', 'CORNER', 'FREE_KICK']);

export function createAudio({
  Context = globalThis.AudioContext ?? globalThis.webkitAudioContext, storage = globalThis.localStorage,
} = {}) {
  let enabled = false;
  let volume = 0.35;
  let context;
  let gain;
  let crowd;
  let noise;
  let active = false;
  let starting = false;
  let openingWhistle = false;
  let tail;
  try {
    const value = JSON.parse(storage?.getItem(key) ?? 'null');
    enabled = value?.enabled === true;
    if (Number.isFinite(value?.volume)) volume = Math.max(0, Math.min(1, value.volume));
  } catch { /* Optional local setting. */ }

  function persist() {
    try { storage?.setItem(key, JSON.stringify({ enabled, volume })); } catch { /* Optional local setting. */ }
  }
  function init() {
    context = new Context();
    gain = context.createGain();
    gain.gain.value = volume;
    gain.connect(context.destination);
    noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
    const data = noise.getChannelData(0);
    let smooth = 0;
    for (let i = 0; i < data.length; i++) {
      smooth = smooth * 0.86 + (Math.random() * 2 - 1) * 0.14;
      data[i] = smooth * 0.6;
    }
  }
  function burst({ length, level, frequency }) {
    const source = frequency ? context.createOscillator() : context.createBufferSource();
    if (frequency) {
      source.type = 'sine';
      source.frequency.value = frequency;
    } else source.buffer = noise;
    const envelope = context.createGain();
    const at = context.currentTime;
    envelope.gain.setValueAtTime(0.001, at);
    envelope.gain.exponentialRampToValueAtTime(level, at + 0.018);
    envelope.gain.exponentialRampToValueAtTime(0.001, at + length);
    source.connect(envelope).connect(gain);
    source.onended = () => { source.disconnect(); envelope.disconnect(); };
    source.start(at);
    source.stop(at + length);
  }
  return {
    get settings() { return { enabled, volume }; },
    setEnabled(value) {
      enabled = Boolean(value);
      persist();
      if (!enabled) this.pause();
    },
    setVolume(value) {
      if (!Number.isFinite(value)) return;
      volume = Math.min(1, Math.max(0, value));
      if (gain) gain.gain.value = volume;
      persist();
    },
    async resume() {
      clearTimeout(tail);
      active = enabled;
      if (!active || !Context) return false;
      starting = true;
      try {
        if (!context) init();
        await context.resume();
        if (!active || context.state !== 'running') return false;
        if (!crowd) {
          crowd = context.createBufferSource();
          crowd.buffer = noise;
          crowd.loop = true;
          const bed = context.createGain();
          bed.gain.value = 0.14;
          crowd.connect(bed).connect(gain);
          crowd.start();
        }
        if (openingWhistle) burst({ length: 0.17, level: 0.14, frequency: 1600 });
        return true;
      } catch {
        return false;
      } finally {
        starting = false;
        openingWhistle = false;
      }
    },
    pause() {
      clearTimeout(tail);
      active = false;
      openingWhistle = false;
      if (context?.state === 'running') void context.suspend().catch(() => {});
    },
    end() {
      if (active && context?.state === 'running') tail = setTimeout(() => this.pause(), 210);
      else this.pause();
    },
    play(event) {
      if (!active) return;
      if (context?.state !== 'running') {
        if (starting && event.type === 'KICK_OFF') openingWhistle = true;
        return;
      }
      try {
        if (event.type === 'GOAL' || (event.type === 'PENALTY_KICK' && event.scored)) {
          burst({ length: 0.9, level: 0.65 });
        } else if (whistles.has(event.type)) {
          burst({ length: 0.17, level: 0.14, frequency: event.type === 'FULL_TIME' ? 1380 : 1600 });
        } else if (kicks.has(event.type)) burst({ length: 0.09, level: 0.18 });
      } catch { /* Audio availability never gates playback. */ }
    },
    close() {
      clearTimeout(tail);
      active = false;
      if (context && context.state !== 'closed') void context.close().catch(() => {});
    },
  };
}
