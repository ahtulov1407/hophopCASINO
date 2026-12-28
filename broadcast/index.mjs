import { createTimeline } from './events.mjs';
import { commentate } from './commentary.mjs';
import { createPlayback } from './playback.mjs';
import { matchIdentity } from './teams.mjs';

export { createTimeline, createPlayback, matchIdentity };
export { drawPitch, pitchSize } from './pitch.mjs';
export { createAudio } from './audio.mjs';

export function fromCommittedMatch(summary, matchIndex, seed) {
  const record = summary?.matches?.[matchIndex];
  if (!summary?.at || typeof summary.tournament !== 'string' || !Number.isInteger(summary.stage) ||
      !Number.isInteger(matchIndex) || matchIndex < 0 || !record?.result || !record.locked) {
    throw new Error('Committed stage summary required');
  }
  return {
    matchId: `${summary.tournament}:${summary.stage}:${matchIndex}`,
    seed, teams: record.locked, result: record.result,
  };
}

export function createBroadcast(input, { storage, onCheckpoint, ...options } = {}) {
  const timeline = createTimeline(input);
  const key = `hophop:broadcast:v${timeline.version}:${timeline.matchId}`;
  const signature = JSON.stringify([timeline.seed, input.teams, input.result]);
  let restored;
  try {
    const legacy = `hophop:broadcast:v1:${timeline.matchId}`;
    const saved = JSON.parse(storage?.getItem(key) ?? storage?.getItem(legacy) ?? 'null');
    if (saved?.signature === signature) restored = saved.playback;
  } catch { /* Position storage is optional and nonfinancial. */ }
  const playback = createPlayback(timeline, {
    ...options, restored, comments: commentate(timeline, input.teams),
    onCheckpoint(position) {
      try { storage?.setItem(key, JSON.stringify({ signature, playback: position })); } catch { /* Optional. */ }
      onCheckpoint?.(position);
    },
  });
  return { playback, kits: matchIdentity(input.teams), reconstructed: timeline.reconstructed };
}
