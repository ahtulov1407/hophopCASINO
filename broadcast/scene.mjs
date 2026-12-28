import { attackDirection, center, clamp, distance, pitchPoint, progress, supportOptions, teamLines } from './tactics.mjs';

const lerp = (a, b, weight) => a + (b - a) * weight;
const ease = (value) => value * value * (3 - 2 * value);
const breaks = new Set(['HALF_TIME', 'REGULATION_END', 'EXTRA_TIME', 'FULL_TIME']);
const flights = new Set(['GOAL', 'PENALTY_KICK', 'SAVE', 'PASS', 'INTERCEPTION', 'SHOT_WIDE']);
const loose = new Set(['GOAL', 'SHOT_WIDE', 'PENALTY_KICK']);
const receptions = new Set(['PASS', 'INTERCEPTION', 'SAVE']);
const maxCarryDistance = 10;
const speeds = { carry: 7, short: 18, long: 24, cross: 15, shot: 30, reset: 40 };
const driftPhases = Array.from({ length: 22 }, (_, i) => i * 1.94);

export function formation(side, phase = 'first', kicker = 0) {
  const direction = attackDirection(side, phase);
  const players = teamLines(direction);
  players[9] = pitchPoint(direction, side === kicker ? 50.85 : 40, 34);
  players[10] = pitchPoint(direction, 48.5, 45);
  return players;
}

function playersFor(event, ball, possession) {
  return [0, 1].flatMap((side) => {
    if (event.type === 'KICK_OFF' || breaks.has(event.type)) return formation(side, event.phase, event.side);
    const forward = attackDirection(side, event.phase);
    const players = teamLines(forward);
    if (event.type.startsWith('PENALTY')) {
      // Both teams shoot at the right goal. Keep the next taker nearby.
      const waiting = players.map((_, i) => [48 + side * 8 + (i % 3) * 1.3, 29 + Math.floor(i / 3) * 3.2]);
      if (event.side !== undefined) {
        waiting[10] = side === event.side ? [92.35, 34] : [87, 39];
        waiting[0] = side === event.side ? [104.3, 54.5] : [104.3, 34];
      }
      return waiting;
    }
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

function playerAtBall(ball, origin, direction) {
  const length = distance(origin, ball);
  const x = length < 0.001 ? -direction : (origin[0] - ball[0]) / length;
  const y = length < 0.001 ? 0 : (origin[1] - ball[1]) / length;
  return [clamp(ball[0] + x * 1.65, 0.8, 104.2), clamp(ball[1] + y * 1.65, 0.8, 67.2)];
}

function ownerFor(event, side, previous, ball, moved) {
  if (side === null) return null;
  const first = 11 * side;
  if (event.type === 'KICK_OFF') return first + 9;
  if (event.type === 'PENALTY_READY') return first + 10;
  if (event.type === 'SAVE') return first;
  if (event.type === 'TACKLE_WON' && previous.press?.side === side) return previous.press.presser;
  const old = previous.owner;
  const teammate = old !== null && Math.floor(old / 11) === side;
  const transfer = moved && (receptions.has(event.type) || ['short', 'long', 'cross', 'shot'].includes(event.motion) ||
    distance(previous.ball, ball) > maxCarryDistance);
  if (teammate && !transfer) return old;
  const direction = attackDirection(side, event.phase);
  const target = playerAtBall(ball, previous.ball, direction);
  let best = null;
  let travel = Infinity;
  const inOwnBox = progress(direction, ball) <= 16.5 && Math.abs(ball[1] - 34) <= 20.16;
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

function defensiveShape(event, previous, ball, side, players) {
  if (side === null || event.type === 'KICK_OFF' || breaks.has(event.type) || event.type.startsWith('PENALTY')) return null;
  if (!event.motion && !event.lane && !event.phase) return null; // Legacy scene-only fixtures.
  const opposing = 1 - side;
  const inDuel = event.type === 'PRESS' || event.type === 'TACKLE_MISSED';
  const direction = attackDirection(side, event.phase);
  const lane = event.lane ?? supportOptions(ball, direction)[0].ball;
  const point = (x, y) => [clamp(x, 2, 103), clamp(y, 2, 66)];
  const pressPoint = point(ball[0] + direction * (inDuel ? 1.25 : 4.5), ball[1]);
  const screenPoint = point(lerp(ball[0], lane[0], 0.57), lerp(ball[1], lane[1], 0.57));
  const coverPoint = point(ball[0] + direction * 11, lerp(ball[1], 34, 0.52));
  const assigned = new Set();
  function assign(target, preferred) {
    let best = preferred;
    if (best === undefined || assigned.has(best)) {
      let nearest = Infinity;
      for (let i = opposing * 11 + 1; i < opposing * 11 + 11; i++) {
        const meters = distance(previous.players[i], target);
        if (!assigned.has(i) && meters < nearest) {
          nearest = meters;
          best = i;
        }
      }
    }
    assigned.add(best);
    players[best] = target;
    return best;
  }
  const old = previous.press?.side === opposing ? previous.press : null;
  return { side: opposing, presser: assign(pressPoint, old?.presser),
    screen: assign(screenPoint, old?.screen), cover: assign(coverPoint, old?.cover),
    lane, active: inDuel };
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
  const press = defensiveShape(event, previous, ball, side, positions);
  if (owner !== null) {
    const origin = event.type === 'KICK_OFF' ? ball : previous.ball;
    const direction = event.type === 'PENALTY_READY' ? 1 : attackDirection(side, event.phase);
    positions[owner] = owner === previous.owner && !moved
      ? previous.players[owner] : playerAtBall(ball, event.type === 'PENALTY_READY' ? ball : origin, direction);
  }
  const travel = distance(previous.ball, ball);
  const speed = speeds[event.motion];
  const ballWindow = Math.min(gap, speed ? Math.max(0.25, travel / speed) : flights.has(event.type) ? 1.35 : 0.7);
  const players = positions.map((point, i) => {
    if (i === owner || event.type === 'KICK_OFF' || event.type === 'PENALTY_SHOOTOUT') return point;
    if (gap === 0 || (i === previous.owner && !moved)) return previous.players[i];
    const rate = (press?.presser === i && press.active) || (event.type === 'PENALTY_KICK' && i % 11 === 0) ? 8 : 4.1;
    return boundedStep(previous.players[i], point, rate * (i === previous.owner ? ballWindow : gap));
  });
  return { ball, players, owner, moved, ballWindow, gap, press };
}

function motionProgress(value, motion) {
  const fraction = ease(value);
  if (motion === 'shot') return ease(value + value * (1 - value) * 0.36);
  if (motion === 'cross') return ease(value - value * (1 - value) * 0.20);
  return fraction;
}

export function sceneFor(events) {
  const idle = { ball: center, players: [...formation(0), ...formation(1)], owner: null };
  let last = idle;
  const frames = events.map((event, i) => {
    last = frameFor(event, last, event.at - (events[i - 1]?.at ?? 0));
    return last;
  });
  const sameTimeEnd = [];
  for (let i = events.length - 1; i >= 0; i--) {
    sameTimeEnd[i] = events[i].at === events[i + 1]?.at ? sameTimeEnd[i + 1] : i;
  }
  const output = { ball: [...center], players: idle.players.map((position) => [...position]),
    owner: null, receiver: null, press: null };
  // Reuse the output buffer. Consumers draw it synchronously.
  return (seconds, index) => {
    const previous = frames[index] ?? idle;
    const next = frames[index + 1] ?? previous;
    const following = events[index + 1];
    const lastAtArrival = sameTimeEnd[index + 1];
    const kickoff = events[lastAtArrival]?.type === 'KICK_OFF';
    const crewTarget = kickoff ? frames[lastAtArrival] : next;
    const until = (following?.at ?? seconds) - seconds;
    const ballWindow = Math.max(0.001, next.ballWindow ?? 0);
    const gap = Math.max(0.001, next.gap ?? 0);
    const travel = clamp(1 - until / ballWindow, 0, 1);
    const ballWeight = motionProgress(travel, following?.motion);
    const crew = clamp(1 - until / gap, 0, 1);
    const isGoal = following?.type === 'GOAL' || (following?.type === 'PENALTY_KICK' && following.scored);
    const releasing = following && next.moved && ballWeight > 0 &&
      (flights.has(following.type) || next.owner !== previous.owner);
    output.owner = releasing ? null : previous.owner;
    output.receiver = releasing ? next.owner : null;
    output.press = previous.press ?? null;
    const dx = (isGoal ? clamp(next.ball[0], 0, 105) : next.ball[0]) - previous.ball[0];
    const dy = next.ball[1] - previous.ball[1];
    const length = Math.hypot(dx, dy) || 1;
    const curve = Math.min(7, length * 0.22) * (following?.curve ?? 0) * 4 * ballWeight * (1 - ballWeight);
    output.ball[0] = lerp(previous.ball[0], previous.ball[0] + dx, ballWeight) - dy / length * curve;
    if (isGoal) output.ball[0] = clamp(output.ball[0], 0, 105);
    output.ball[1] = clamp(lerp(previous.ball[1], next.ball[1], ballWeight) + dx / length * curve, 0, 68);
    const repositioning = kickoff || breaks.has(following?.type);
    for (let i = 0; i < 22; i++) {
      const phase = driftPhases[i];
      const involved = i === previous.owner || i === crewTarget.owner;
      const weight = i === previous.owner && following ? ballWeight :
        ease(clamp(crew + (0.15 * Math.sin(phase)) * crew * (1 - crew), 0, 1));
      const drift = !involved && !repositioning && following
        ? Math.min(0.35, gap * 0.16) * Math.sin(Math.PI * crew) ** 2 : 0;
      output.players[i][0] = lerp(previous.players[i][0], crewTarget.players[i][0], weight) +
        drift * Math.sin(seconds * 1.5 + phase);
      output.players[i][1] = lerp(previous.players[i][1], crewTarget.players[i][1], weight) +
        drift * Math.cos(seconds * 1.36 + phase);
    }
    return output;
  };
}
