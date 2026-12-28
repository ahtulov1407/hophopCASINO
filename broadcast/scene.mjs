const columns = [5, 23, 45, 70];
const ranks = [[34], [9, 25.5, 42.5, 59], [9, 25.5, 42.5, 59], [23, 45]];
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const lerp = (a, b, weight) => a + (b - a) * weight;
const ease = (value) => value * value * (3 - 2 * value);
const center = [52.5, 34];
const breaks = new Set(['HALF_TIME', 'REGULATION_END', 'EXTRA_TIME', 'FULL_TIME']);
const flights = new Set(['GOAL', 'PENALTY_KICK', 'SAVE', 'PASS', 'INTERCEPTION', 'SHOT_WIDE']);
const loose = new Set(['GOAL', 'SHOT_WIDE', 'PENALTY_KICK']);
const receptions = new Set(['PASS', 'INTERCEPTION', 'SAVE']);
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const maxCarryDistance = 10;

function openFormation(side) {
  return ranks.flatMap((rows, column) => rows.map((y) => [side ? 105 - columns[column] : columns[column], y]));
}

export function formation(side) {
  const players = openFormation(side);
  players[9] = [side ? 54.15 : 50.85, 34];
  players[10] = [side ? 56.5 : 48.5, 45];
  return players;
}

function playersFor(event, ball, possession) {
  return [0, 1].flatMap((side) => {
    if (event.type === 'KICK_OFF' || breaks.has(event.type)) return formation(side);
    const players = openFormation(side);
    if (event.type.startsWith('PENALTY')) {
      players[0] = [104.3, side === event.side ? 48 : 34];
      players[10] = side === event.side ? [92, 34] : [70, 38];
      return players;
    }
    const forward = side ? -1 : 1;
    const territory = (ball[0] - 52.5) * 0.19;
    const advance = possession === side ? 4 : possession === null ? 0 : -3.2;
    const lateral = clamp((ball[1] - 34) * (event.type === 'CORNER' ? 0.2 : 0.15), -6, 6);
    for (let i = 0; i < players.length; i++) {
      const [x, y] = players[i];
      players[i] = i === 0
        ? [clamp(x + territory * 0.08, 2, 103), clamp(34 + (ball[1] - 34) * 0.17, 29, 39)]
        : [x + territory + forward * advance, y + lateral];
    }
    return players;
  });
}

function playerAtBall(ball, origin, side) {
  const length = distance(origin, ball);
  const x = length < 0.001 ? (side === 0 ? -1 : 1) : (origin[0] - ball[0]) / length;
  const y = length < 0.001 ? 0 : (origin[1] - ball[1]) / length;
  return [clamp(ball[0] + x * 1.65, 0.8, 104.2), clamp(ball[1] + y * 1.65, 0.8, 67.2)];
}

function ownerFor(event, side, previous, ball, moved) {
  if (side === null) return null;
  const first = 11 * side;
  if (event.type === 'KICK_OFF' && event.at === 0) return first + 9;
  if (event.type === 'PENALTY_READY') return first + 10;
  if (event.type === 'SAVE') return first;
  const old = previous.owner;
  const teammate = old !== null && Math.floor(old / 11) === side;
  const transfer = moved && (receptions.has(event.type) || distance(previous.ball, ball) > maxCarryDistance);
  if (teammate && !transfer) return old;
  const target = playerAtBall(ball, event.type === 'KICK_OFF' ? ball : previous.ball, side);
  let best = null;
  let travel = Infinity;
  const inOwnBox = (side === 0 ? ball[0] : 105 - ball[0]) <= 16.5 && Math.abs(ball[1] - 34) <= 20.16;
  for (let i = first + Number(!inOwnBox); i < first + 11; i++) {
    if (teammate && i === old) continue;
    const length = distance(previous.players[i], target);
    if (length < travel) {
      travel = length;
      best = i;
    }
  }
  return best;
}

function boundedStep(from, to, maxDistance) {
  const length = distance(from, to);
  if (!length || length <= maxDistance) return to;
  const weight = maxDistance / length;
  return [lerp(from[0], to[0], weight), lerp(from[1], to[1], weight)];
}

function frameFor(event, previous, gap) {
  const ball = event.ball ?? previous.ball;
  const moved = distance(ball, previous.ball) > 0.001;
  const side = event.type === 'PENALTY_READY' ? event.side
    : loose.has(event.type) || breaks.has(event.type) ? null : event.owner ?? null;
  const owner = ownerFor(event, side, previous, ball, moved);
  const positions = playersFor(event, ball, side);
  if (owner !== null) {
    const origin = event.type === 'KICK_OFF' ? ball : previous.ball;
    positions[owner] = owner === previous.owner && !moved
      ? previous.players[owner] : playerAtBall(ball, origin, side);
  }
  const ballWindow = Math.min(gap, flights.has(event.type) ? 1.35 : 0.7);
  const crewWindow = Math.min(gap, 2.6);
  const players = positions.map((point, i) => {
    if (i === owner) return point;
    if (gap === 0 || (i === previous.owner && !moved)) return previous.players[i];
    return boundedStep(previous.players[i], point, 4.5 * (i === previous.owner ? ballWindow : crewWindow));
  });
  return { ball, players, owner, moved, ballWindow, crewWindow };
}

export function sceneFor(events) {
  const idle = { ball: center, players: [...formation(0), ...formation(1)], owner: null };
  let last = idle;
  const frames = events.map((event, i) => {
    last = frameFor(event, last, event.at - (events[i - 1]?.at ?? 0));
    return last;
  });
  const output = { ball: [...center], players: idle.players.map((position) => [...position]), owner: null, receiver: null };
  // Reuse the output buffer. Consumers draw it synchronously.
  return (seconds, index) => {
    const previous = frames[index] ?? idle;
    const next = frames[index + 1] ?? previous;
    const following = events[index + 1];
    const until = (following?.at ?? seconds) - seconds;
    const ballWindow = Math.max(0.001, next.ballWindow ?? 0);
    const crewWindow = Math.max(0.001, next.crewWindow ?? 0);
    const ballWeight = ease(clamp(1 - until / ballWindow, 0, 1));
    const crewWeight = ease(clamp(1 - until / crewWindow, 0, 1));
    const isGoal = following?.type === 'GOAL' || (following?.type === 'PENALTY_KICK' && following.scored);
    const releasing = following && next.moved && ballWeight > 0 &&
      (flights.has(following.type) || next.owner !== previous.owner);
    output.owner = releasing ? null : previous.owner;
    output.receiver = releasing ? next.owner : null;
    for (const axis of [0, 1]) {
      const endpoint = isGoal && axis === 0 ? clamp(next.ball[axis], 0, 105) : next.ball[axis];
      output.ball[axis] = lerp(previous.ball[axis], endpoint, ballWeight);
      for (let i = 0; i < 22; i++) {
        // The sender waits for launch. An unchanged carrier follows the same easing as the ball.
        const weight = following && i === previous.owner ? ballWeight : crewWeight;
        output.players[i][axis] = lerp(previous.players[i][axis], next.players[i][axis], weight);
      }
    }
    return output;
  };
}
