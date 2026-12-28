import { eventIndex } from './timeline.mjs';

const blank = () => ({
  score: [0, 0], possession: [0, 0], shots: [0, 0], onTarget: [0, 0],
  corners: [0, 0], fouls: [0, 0], offsides: [0, 0], penalties: [0, 0], penaltyKicks: [0, 0],
});

export function statisticsFor(events) {
  const totals = blank();
  let owner = null;
  let previous = 0;
  function advance(event) {
    if (owner !== null) totals.possession[owner] += event.at - previous;
    if (Object.hasOwn(event, 'owner')) owner = event.owner;
    previous = event.at;
    const side = event.side;
    switch (event.type) {
      case 'SHOT':
      case 'SHOT_WIDE': totals.shots[side]++; break;
      case 'GOAL': totals.score[side]++; totals.onTarget[side]++; break;
      case 'SAVE': totals.onTarget[1 - side]++; break;
      case 'CORNER': totals.corners[side]++; break;
      case 'FOUL': totals.fouls[side]++; break;
      case 'OFFSIDE': totals.offsides[side]++; break;
      case 'PENALTY_KICK': totals.penaltyKicks[side]++; totals.penalties[side] += Number(event.scored); break;
    }
    return { totals: structuredClone(totals), owner, at: event.at };
  }
  const frames = events.map(advance);
  return (seconds, index = eventIndex(events, seconds)) => {
    const frame = frames[index];
    const current = frame?.totals ?? blank();
    const elapsed = frame?.owner === null || !frame ? 0 : Math.max(0, seconds - frame.at);
    const total = current.possession[0] + current.possession[1] + elapsed;
    const first = total ? Math.round((current.possession[0] + (frame.owner === 0 ? elapsed : 0)) / total * 100) : 50;
    return { ...structuredClone(current), possession: [first, 100 - first] };
  };
}
