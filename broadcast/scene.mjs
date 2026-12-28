const columns = [5, 23, 45, 70];
const ranks = [[34], [9, 25.5, 42.5, 59], [9, 25.5, 42.5, 59], [23, 45]];
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const lerp = (a, b, weight) => a + (b - a) * weight;
const ease = (value) => value * value * (3 - 2 * value);
const center = [52.5, 34];

export function formation(side) {
  return ranks.flatMap((rows, column) => rows.map((y) => [side ? 105 - columns[column] : columns[column], y]));
}

function playersFor(event, ball) {
  const reset = ['KICK_OFF', 'HALF_TIME', 'REGULATION_END', 'EXTRA_TIME', 'FULL_TIME'].includes(event.type);
  return [0, 1].flatMap((side) => {
    const players = formation(side);
    if (reset) return players;
    if (event.type.startsWith('PENALTY')) {
      players[0] = [104.3, side === event.side ? 48 : 34];
      players[10] = side === event.side ? [92, 34] : [70, 38];
      return players;
    }
    const forward = side ? -1 : 1;
    const territory = (ball[0] - 52.5) * 0.19;
    const advance = event.owner === side ? 4 : -3.2;
    for (let i = 0; i < players.length; i++) {
      const [x, y] = players[i];
      players[i] = i === 0
        ? [clamp(x + territory * 0.08, 2, 103), clamp(34 + (ball[1] - 34) * 0.17, 29, 39)]
        : [clamp(x + territory + forward * advance, 3, 102),
          clamp(y + (ball[1] - 34) * (event.type === 'CORNER' ? 0.2 : 0.15), 3, 65)];
    }
    if (side === event.side && !['GOAL', 'SAVE'].includes(event.type)) {
      let closest = 1;
      const distance = ([x, y]) => Math.hypot(x - ball[0], y - ball[1]);
      for (let i = 2; i < players.length; i++) if (distance(players[i]) < distance(players[closest])) closest = i;
      players[closest] = [clamp(ball[0] - 1.6 * forward, 2, 103), clamp(ball[1], 1.5, 66.5)];
    }
    return players;
  });
}

export function sceneFor(events) {
  let ball = center;
  const frames = events.map((event) => {
    ball = event.ball ?? ball;
    return { ball, players: playersFor(event, ball) };
  });
  const idle = { ball: center, players: [...formation(0), ...formation(1)] };
  const output = { ball: [...center], players: idle.players.map((position) => [...position]) };
  // Reuse the output buffer. Consumers draw it synchronously.
  return (seconds, index) => {
    const previous = frames[index] ?? idle;
    const next = frames[index + 1] ?? previous;
    const following = events[index + 1];
    const until = (following?.at ?? seconds) - seconds;
    const gap = (following?.at ?? seconds) - (events[index]?.at ?? 0);
    const flight = ['GOAL', 'PENALTY_KICK', 'SAVE', 'PASS', 'INTERCEPTION', 'SHOT_WIDE'].includes(following?.type);
    const ballWindow = Math.max(0.001, Math.min(gap, flight ? 1.35 : 0.7));
    const crewWindow = Math.max(0.001, Math.min(gap, 2.6));
    const ballWeight = ease(clamp(1 - until / ballWindow, 0, 1));
    const crewWeight = ease(clamp(1 - until / crewWindow, 0, 1));
    const isGoal = following?.type === 'GOAL' || (following?.type === 'PENALTY_KICK' && following.scored);
    for (const axis of [0, 1]) {
      const endpoint = isGoal && axis === 0 ? clamp(next.ball[axis], 0, 105) : next.ball[axis];
      output.ball[axis] = lerp(previous.ball[axis], endpoint, ballWeight);
      for (let i = 0; i < 22; i++) {
        output.players[i][axis] = lerp(previous.players[i][axis], next.players[i][axis], crewWeight);
      }
    }
    return output;
  };
}
