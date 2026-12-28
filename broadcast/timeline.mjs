export const generatorVersion = 1;

export function broadcastRandom(matchId, seed) {
  let state = 2166136261;
  for (const character of JSON.stringify([generatorVersion, matchId, seed])) {
    state = Math.imul(state ^ character.codePointAt(0), 16777619);
  }
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

export function periods(extraTime) {
  const regular = [
    { start: 0, end: 120, minute: 0, minutes: 45, name: 'first' },
    { start: 130, end: 250, minute: 45, minutes: 45, name: 'second' },
  ];
  return extraTime ? [...regular,
    { start: 250, end: 290, minute: 90, minutes: 15, name: 'extra-first' },
    { start: 295, end: 335, minute: 105, minutes: 15, name: 'extra-second' },
  ] : regular;
}

export function matchClock(timeline, seconds) {
  for (const period of timeline.periods) {
    if (seconds < period.start) return period.minute;
    if (seconds < period.end) {
      return Math.floor(period.minute + (seconds - period.start) * period.minutes / (period.end - period.start));
    }
  }
  return timeline.periods.at(-1).minute + timeline.periods.at(-1).minutes;
}

export function eventIndex(events, seconds) {
  let left = 0;
  let right = events.length;
  while (left < right) {
    const mid = (left + right) >>> 1;
    if (events[mid].at <= seconds) left = mid + 1;
    else right = mid;
  }
  return left - 1;
}
