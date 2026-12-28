const headers = {
  world: 'Команда;Конфедерация;Корзина;ATK;DEF;STB;FRM;UNP',
  champions: 'Клуб;Страна;ATK;DEF;STB;FRM;UNP',
};

const sources = {
  world: new URL('./data/world-cup.csv', import.meta.url),
  champions: new URL('./data/champions-cup.csv', import.meta.url),
};

export function strength({ ATK, DEF, STB }) {
  return Math.round((2 * ATK + 2 * DEF + STB) / 5);
}

export function parseTeams(csv, format) {
  const [header, ...rows] = csv.trim().split(/\r?\n/);
  if (!Object.hasOwn(headers, format) || header !== headers[format]) {
    throw new Error('Invalid team CSV header');
  }
  const names = new Set();
  return rows.map((row) => {
    const [name, region, ...values] = row.split(';');
    const pot = format === 'world' ? Number(values.shift()) : undefined;
    const [ATK, DEF, STB, FRM, rawUNP] = values.map(Number);
    const special = format === 'world' ? name === 'Russia' : region === 'Russia';
    const UNP = special && values[4] === '25-90' ? [25, 90] : rawUNP;
    if (!name || !region || names.has(name) || values.length !== 5 ||
        (format === 'world' && (!Number.isInteger(pot) || pot < 1 || pot > 4)) ||
        (special && !Array.isArray(UNP)) ||
        ![ATK, DEF, STB, FRM, ...(Array.isArray(UNP) ? UNP : [UNP])]
          .every((value) => Number.isInteger(value) && value >= 1 && value <= 100)) {
      throw new Error(`Invalid team row: ${row}`);
    }
    names.add(name);
    return { name, region, ...(pot !== undefined ? { pot } : {}), ATK, DEF, STB, FRM, UNP };
  });
}

export async function loadTeams(format) {
  if (!Object.hasOwn(sources, format)) throw new Error('Unknown tournament format');
  const response = await fetch(sources[format]);
  if (!response.ok) throw new Error(`Team CSV: HTTP ${response.status}`);
  return parseTeams(await response.text(), format);
}
