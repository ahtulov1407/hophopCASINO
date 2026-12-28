function accumulate(names, fixtures) {
  const rows = new Map(names.map((name) => [name, {
    name, played: 0, wins: 0, draws: 0, losses: 0, points: 0, gf: 0, ga: 0, gd: 0,
  }]));
  for (const { teams: [first, second], result: { regulation: [a, b] } } of fixtures) {
    if (!rows.has(first) || !rows.has(second)) continue;
    for (const [name, gf, ga] of [[first, a, b], [second, b, a]]) {
      const row = rows.get(name);
      row.played++;
      row.wins += Number(gf > ga);
      row.draws += Number(gf === ga);
      row.losses += Number(gf < ga);
      row.points += gf > ga ? 3 : Number(gf === ga);
      row.gf += gf;
      row.ga += ga;
      row.gd += gf - ga;
    }
  }
  return [...rows.values()];
}

export function compareOverall(a, b) {
  return b.points - a.points || b.gd - a.gd || b.gf - a.gf;
}

export function standings(names, fixtures, lottery) {
  const sorted = accumulate(names, fixtures).sort(compareOverall);
  const ranked = [];
  for (let start = 0; start < sorted.length;) {
    let end = start + 1;
    while (end < sorted.length && compareOverall(sorted[start], sorted[end]) === 0) end++;
    const tied = sorted.slice(start, end);
    if (tied.length > 1) {
      const mini = new Map(accumulate(tied.map(({ name }) => name), fixtures)
        .map((row) => [row.name, row]));
      tied.sort((a, b) => compareOverall(mini.get(a.name), mini.get(b.name)) ||
        lottery[a.name] - lottery[b.name]);
    }
    ranked.push(...tied);
    start = end;
  }
  return ranked;
}
