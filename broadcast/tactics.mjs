export const center = [52.5, 34];
export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
export const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const attackDirection = (side, phase) => (side === 0 ? 1 : -1) *
  (phase === 'second' || phase === 'extra-first' ? -1 : 1);
export const pitchPoint = (direction, x, y) => [direction > 0 ? x : 105 - x, y];
export const progress = (direction, ball) => direction > 0 ? ball[0] : 105 - ball[0];
const columns = [5, 23, 45, 70];
const ranks = [[34], [9, 25.5, 42.5, 59], [9, 25.5, 42.5, 59], [23, 45]];

export function teamLines(direction) {
  return ranks.flatMap((rows, column) => rows.map((y) => pitchPoint(direction, columns[column], y)));
}

export function supportOptions(ball, direction) {
  const x = progress(direction, ball);
  const y = ball[1];
  const lane = y < 34 ? 1 : -1;
  const point = (forward, lateral) => pitchPoint(direction,
    clamp(x + forward, 7, 99), clamp(y + lateral, 3, 65));
  const support = teamLines(direction).slice(1).map(([fieldX, fieldY]) => [
    fieldX + (ball[0] - 52.5) * 0.19 + direction * 4, fieldY + (y - 34) * 0.15,
  ]);
  const carrier = support.reduce((nearest, player) => distance(player, ball) < distance(nearest, ball) ? player : nearest);
  return [point(12, lane * 6), point(18, -lane * 15), point(5, lane * 20), point(-11, lane * 13)]
    .map((target) => ({ ball: target,
      run: support.reduce((nearest, player) => player === carrier ? nearest : Math.min(nearest, distance(player, target)), Infinity),
    }));
}

function laneClearance(from, to, markers) {
  const delta = [to[0] - from[0], to[1] - from[1]];
  const squared = delta[0] ** 2 + delta[1] ** 2;
  if (!squared) return 0;
  return markers.reduce((minimum, [x, y]) => {
    const along = clamp(((x - from[0]) * delta[0] + (y - from[1]) * delta[1]) / squared, 0.18, 1);
    return Math.min(minimum, Math.hypot(x - from[0] - delta[0] * along, y - from[1] - delta[1] * along));
  }, 24);
}

export function defensiveRead(ball, direction, defender, rng) {
  const x = progress(direction, ball);
  const squeeze = (defender.DEF + defender.STB) / 200;
  const pressure = clamp(0.12 + squeeze * 0.26 + (x > 64 ? 0.2 : 0) +
    (Math.abs(ball[1] - 34) > 24 ? 0.08 : 0) + rng() * 0.46, 0, 1);
  const options = supportOptions(ball, direction);
  const lane = options[x > 73 ? 0 : 1].ball;
  const from = (fraction) => [ball[0] + (lane[0] - ball[0]) * fraction, ball[1] + (lane[1] - ball[1]) * fraction];
  return { pressure, lane, markers: [from(0.54), pitchPoint(direction, Math.min(101, x + 12), 34)] };
}

// Local decisions for the visual play only. Distances and lanes are measured in metres.
export function chooseAction({ ball, direction, pressure, teammates = supportOptions(ball, direction), markers }, rng) {
  const x = progress(direction, ball);
  const lateral = Math.abs(ball[1] - 34);
  const goal = pitchPoint(direction, 105, 34);
  const shotLane = laneClearance(ball, goal, markers);
  if (x >= 76 && distance(ball, goal) <= 32 && lateral <= 19 &&
      ((pressure < 0.82 && shotLane >= 2.8) || (x >= 91 && lateral <= 12))) {
    return { type: 'SHOT', reason: 'open-shot' };
  }
  const passes = teammates.map((partner) => ({
    ...partner, gain: progress(direction, partner.ball) - x, length: distance(ball, partner.ball),
    room: laneClearance(ball, partner.ball, markers),
  })).filter(({ length }) => length >= 5);
  const qualities = passes.filter(({ gain, room }) => gain >= 0 && room >= 2.6)
    .map((pass) => ({ ...pass, value: pass.gain * 0.5 + Math.min(pass.room, 11) - Math.min(pass.run ?? 0, 20) * 0.12 +
      (x >= 76 ? (lateral - Math.abs(pass.ball[1] - 34)) * 0.55 : 0) + rng() * 2 }))
    .sort((a, b) => b.value - a.value);
  if (x < 78 && pressure < 0.48 && rng() < 0.55) {
    return { type: 'ATTACK', reason: 'carry-space',
      ball: pitchPoint(direction, Math.min(91, x + 5.5 + rng() * 3), ball[1] + (34 - ball[1]) * 0.1) };
  }
  if (qualities.length) {
    const pass = qualities[0];
    return { type: 'PASS', ball: pass.ball, reason: 'open-partner',
      motion: x >= 74 && lateral >= 17 ? 'cross' : pass.length >= 19 ? 'long' : 'short' };
  }
  const outlet = passes.filter(({ gain, room }) => gain < -1 && room >= 2.6)
    .sort((a, b) => b.room - a.room)[0];
  if (outlet && pressure >= 0.55) {
    return { type: 'PASS', ball: outlet.ball, motion: outlet.length >= 19 ? 'long' : 'short', reason: 'escape-pressure' };
  }
  return { type: 'ATTACK', reason: 'protect-ball',
    ball: pitchPoint(direction, Math.min(100, x + 2.2), clamp(ball[1] + (ball[1] < 34 ? 3.2 : -3.2), 3, 65)) };
}
