export function summarize(rows, kind) {
  if (kind === 'blackjack') {
    const hands = rows.flatMap(({ result }) => result.hands);
    const count = (test) => hands.filter(test).length;
    const debit = rows.reduce((sum, row) => sum + row.debit, 0);
    const initial = rows.reduce((sum, row) => sum + row.initial, 0);
    const returns = rows.reduce((sum, row) => sum + row.returned, 0);
    const net = returns - debit;
    return [
      ['Раздачи / руки', `${rows.length} / ${hands.length}`],
      ['Победы / поражения / push', `${count((h) => ['win', 'natural'].includes(h.result))} / ${count((h) => ['loss', 'surrender'].includes(h.result))} / ${count((h) => h.result === 'push')}`],
      ['Natural / bust / split / double / surrender', [
        count((h) => h.natural),
        count((h) => h.status === 'bust'), rows.filter(({ result }) => result.hands.length > 1).length,
        count((h) => h.doubled), count((h) => h.result === 'surrender'),
      ].join(' / ')],
      ['Оборот / возвраты / итог', `${debit / 100} / ${returns / 100} / ${net / 100}`],
      ['RTP Initial / RTP Total', initial
        ? `${((1 + net / initial) * 100).toFixed(2)}% / ${(returns / debit * 100).toFixed(2)}%` : '—'],
    ];
  }
  const played = rows.filter(({ result }) => result.seats[0].start > 0);
  const lines = played.map(({ result }) => result.log.filter(({ seat }) => seat === 0));
  const stats = [
    ['VPIP', (log) => log.some(({ move, phase }) => ['call', 'raise'].includes(move) && phase === 'preflop')],
    ['Raise', (log) => log.some(({ move }) => move === 'raise')],
    ['Fold', (log) => log.some(({ move }) => move === 'fold')],
  ];
  const showdowns = rows.filter(({ result }) => result.seats[0].start > 0 &&
    !result.seats[0].folded && result.seats.filter((seat) => !seat.folded).length > 1);
  return [
    ['Раздачи', String(played.length)],
    ...stats.map(([label, test]) => [label, played.length ? `${(lines.filter(test).length / played.length * 100).toFixed(1)}%` : '—']),
    ['Победы на вскрытии', showdowns.length
      ? `${(showdowns.filter(({ result }) => result.pots.some((pot) => !pot.refund && pot.winners.includes(0))).length / showdowns.length * 100).toFixed(1)}%` : '—'],
    ['Итог, BB', rows.reduce((sum, row) => sum + row.net / row.result.bb, 0).toFixed(2)],
  ];
}

export function asCsv(rows) {
  const keys = ['id', 'kind', 'mode', 'clock', 'initial', 'debit', 'returned', 'rawReturned', 'net', 'scale', 'posted'];
  const quote = (value) => '"' + String(value ?? '').replaceAll('"', '""') + '"';
  return [keys.join(','), ...rows.map((row) => keys.map((key) => quote(row[key])).join(','))].join('\r\n');
}
