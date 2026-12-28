const effects = {
  deal: [0.09, 160, 94, 0.18],
  flip: [0.11, 350, 190, 0.16],
  chip: [0.10, 850, 390, 0.16],
  check: [0.08, 270, 155, 0.13],
  fold: [0.12, 210, 105, 0.14],
  win: [0.25, 370, 625, 0.18],
  loss: [0.17, 200, 150, 0.11],
  special: [0.36, 420, 1050, 0.20],
};

export function cardAudio() {
  let context;
  return {
    unlock(enabled) {
      if (!enabled) return;
      try {
        const Audio = globalThis.AudioContext ?? globalThis.webkitAudioContext;
        context ??= new Audio();
        if (context.state !== 'running') void context.resume().catch(() => {});
      } catch { /* Optional audio. */ }
    },
    play(name, settings) {
      if (!settings.sound || context?.state !== 'running' || !settings.volume) return;
      const [duration, from, to, gain] = effects[name];
      try {
        const at = context.currentTime;
        const source = context.createOscillator();
        const level = context.createGain();
        source.type = ['deal', 'flip', 'fold'].includes(name) ? 'triangle' : 'sine';
        source.frequency.setValueAtTime(from, at);
        source.frequency.exponentialRampToValueAtTime(to, at + duration);
        level.gain.setValueAtTime(0.001, at);
        level.gain.exponentialRampToValueAtTime(Math.max(0.001, settings.volume * gain), at + 0.018);
        level.gain.exponentialRampToValueAtTime(0.001, at + duration);
        source.connect(level).connect(context.destination);
        source.onended = () => { source.disconnect(); level.disconnect(); };
        source.start();
        source.stop(at + duration);
      } catch { /* Optional audio. */ }
    },
  };
}
