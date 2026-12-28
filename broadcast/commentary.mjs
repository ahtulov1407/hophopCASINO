import { broadcastRandom } from './timeline.mjs';

const words = {
  KICK_OFF: [(team) => `${team} разыгрывает мяч с центра.`],
  PASS: [(team) => `${team} играет в пас.`],
  INTERCEPTION: [(team) => `${team} перехватывает мяч.`, (team) => `Перехват. Мяч у ${team}.`],
  PRESS: [(team) => `${team} накрывает игрока с мячом.`],
  TACKLE_WON: [(team) => `${team} выигрывает отбор.`, (team) => `Мяч отобран. Теперь атакует ${team}.`],
  TACKLE_MISSED: [(team) => `${team} пытается отобрать мяч. Соперник сохраняет владение.`],
  ATTACK: [(team) => `${team} ускоряет атаку.`, (team) => `${team} приближается к штрафной.`],
  SHOT: [(team) => `Удар команды ${team}!`, (team) => `${team} бьёт по воротам!`],
  SHOT_WIDE: [(team) => `Удар команды ${team} прошёл мимо.`, (team) => `${team} не попадает в створ.`],
  SAVE: [(team) => `Вратарь команды ${team} спасает ворота.`, (team) => `Сейв! ${team} отбивается.`],
  GOAL: [(team) => `Гол! Отличилась команда ${team}.`, (team) => `Мяч в сетке! Забивает ${team}.`],
  CORNER: [(team) => `${team} подаёт угловой.`],
  FOUL: [(team) => `Нарушение команды ${team}.`],
  FREE_KICK: [(team) => `Стандарт разыгрывает ${team}.`],
  OFFSIDE: [(team) => `${team} в положении вне игры.`],
  HALF_TIME: [() => 'Свисток на перерыв.'],
  REGULATION_END: [() => 'Основное время закончилось.'],
  EXTRA_TIME: [() => 'Начинается дополнительное время.'],
  PENALTY_SHOOTOUT: [(_, event) => event.reconstructed
    ? 'Серия пенальти. Порядок ударов восстановлен по итогам серии.'
    : 'Впереди серия пенальти.'],
  PENALTY_KICK: [(team, event) => event.scored ? `${team} реализует пенальти.` : `${team} не забивает с точки.`,
    (team, event) => event.scored ? `Точный удар команды ${team} с одиннадцати метров.` : `Промах команды ${team}.`],
  FULL_TIME: [() => 'Финальный свисток.', () => 'Матч завершён.'],
};

export function commentate(timeline, teams) {
  const random = broadcastRandom(timeline.matchId, `commentary:${timeline.seed}`);
  const score = [0, 0];
  const penalties = [0, 0];
  return timeline.events.map((event) => {
    if (event.type === 'GOAL') score[event.side]++;
    if (event.type === 'PENALTY_KICK') penalties[event.side] += Number(event.scored);
    const options = words[event.type];
    if (!options) return null;
    const message = options[Math.floor(random() * options.length)](teams[event.side]?.name, event);
    const marker = event.phase === 'post' && event.type.startsWith('PENALTY') ? 'Пенальти' : `${event.minute}′`;
    const series = event.type === 'PENALTY_KICK' || (event.type === 'FULL_TIME' && timeline.duration > 335)
      ? ` · пен. ${penalties.join(':')}` : '';
    return `${marker} · ${message} ${score.join(':')}${series}`;
  });
}
