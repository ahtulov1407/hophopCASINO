export function element(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value !== false && value != null) node.setAttribute(name, value === true ? '' : String(value));
  }
  node.append(...children.flat().filter((child) => child != null));
  return node;
}

export function button(text, onClick, attrs = {}) {
  const node = element('button', { type: 'button', ...attrs }, text);
  node.onclick = onClick;
  return node;
}

export const money = (value) => `$${value.toLocaleString('ru-RU')}`;
export const delta = (value) => `${value > 0n ? '+' : value < 0n ? '−' : ''}${money(value < 0n ? -value : value)}`;
export const formatNames = { world: 'World Cup', champions: 'Champions Cup' };
const rounds = {
  playoffs: 'Стыковые матчи', 'round-of-32': '1/16 финала', 'round-of-16': '1/8 финала',
  quarterfinals: 'Четвертьфинал', semifinals: 'Полуфинал', 'third-place': 'Матч за третье место', final: 'Финал',
};
export const stageName = (id) => rounds[id] ?? `Тур ${id.split(':')[1]}`;
export const pairName = ([a, b]) => `${a} — ${b}`;
export const categoryNames = { '1X2': '1X2', score: 'Точный счёт', total: 'Тоталы', btts: 'Обе забьют' };
export const betStates = { RESERVED: 'В резерве', CANCELLED: 'Отменена', WON: 'Выигрыш', LOST: 'Проигрыш' };

export function outcomeName(id, teams) {
  if (id === '1') return `Победа ${teams[0]}`;
  if (id === '2') return `Победа ${teams[1]}`;
  if (id === 'X') return 'Ничья';
  const [kind, first, second] = id.split(':');
  if (kind === 'score') return first === 'other' ? 'Любой другой счёт' : `${first}:${second}`;
  if (kind === 'btts') return first === 'yes' ? 'Обе забьют' : 'Хотя бы одна не забьёт';
  return `${kind === 'over' ? 'Больше' : 'Меньше'} ${first}`;
}

export function resultLabel(result) {
  const score = result.finalScore.join(':');
  if (result.penalties) return `${score} (пен. ${result.penalties.goals.join(':')})`;
  if (result.extraTime) return `${score} (д. в.; осн. ${result.regulation.join(':')})`;
  return score;
}

export function table(caption, headers, rows) {
  return element('div', { class: 'table-wrap', tabindex: '0' },
    element('table', {},
      element('caption', {}, caption),
      element('thead', {}, element('tr', {}, headers.map((header) => element('th', { scope: 'col' }, header)))),
      element('tbody', {}, rows.map((row) => element('tr', {}, row.map((item) => element('td', {}, String(item))))))));
}

export function readings(values, className = 'readings') {
  return element('dl', { class: className }, values.map(([label, value]) =>
    element('div', {}, element('dt', {}, label), element('dd', {}, value))));
}

export function panel(heading, ...children) {
  return element('section', { class: 'panel inset' }, element('h2', {}, heading), children);
}
