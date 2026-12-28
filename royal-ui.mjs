import { createCasino } from './finance/casino.mjs';
import { royalCost, royalDraw, stakes, symbols } from './royal-family.mjs';

const fmt = (n) => n.toLocaleString('ru-RU');

export async function mountRoyal(casino, {
  document: doc = document, confirm: ask = globalThis.confirm, prompt: input = globalThis.prompt,
} = {}) {
  const $ = (id) => doc.getElementById(id);
  for (const value of stakes) {
    const option = doc.createElement('option');
    option.value = option.textContent = String(value);
    $('stake').add(option);
  }
  $('stake').value = '10';
  const selection = () => [Number($('mode').value), Number($('stake').value)];
  const buttons = ['spin', 'loan', 'repay'];
  let busy = false;
  let account;
  function show(board) {
    $('board').replaceChildren(...board.map((value) => {
      const cell = doc.createElement('div');
      cell.className = 'cell';
      cell.textContent = symbols[value];
      return cell;
    }));
  }
  function render() {
    const cost = royalCost(...selection());
    $('cost').textContent = 'Общая ставка: $' + fmt(cost);
    if (!account || busy) {
      for (const id of buttons) $(id).disabled = true;
      return;
    }
    const { balance, available, debt, capital } = account.wallet;
    $('account').textContent = `Баланс: $${fmt(balance)} | Долг: $${fmt(debt)} | Капитал: $${fmt(capital)}`;
    $('spin').disabled = available < cost;
    $('loan').disabled = balance > 1_000_000n;
    $('loan').title = balance > 1_000_000n ? 'Заём доступен при балансе не более $1 000 000' : '';
    $('repay').disabled = available === 0n || debt === 0n;
    const labels = { MIGRATION: 'Перенос истории', GAME_DEBIT: 'Вращение', GAME_PAYOUT: 'Выплата',
      LOAN: 'Заём', REPAYMENT: 'Погашение' };
    const history = account.history.map(({ at, type, delta, totals }) =>
      `${at} ${labels[type] ?? type}: ${fmt(delta.balance)} | баланс ${fmt(totals.balance)} | долг ${fmt(totals.debt)}`)
      .reverse();
    if (account.archive) {
      // Display whole dollars while retaining the original historical entries in the archive.
      for (const item of JSON.parse(account.archive.raw).history.slice().reverse()) {
        history.push(`${item.date} ${item.type}: ${fmt(Math.ceil(item.amount))} | баланс ${fmt(Math.ceil(item.balance))} | долг ${fmt(Math.ceil(item.debt))}`);
      }
    }
    $('history').textContent = history.join('\n');
  }
  async function execute(operation) {
    if (busy) return;
    busy = true;
    render();
    try {
      await operation();
      $('storage').textContent = 'Сохранено на этом устройстве';
    } catch (error) {
      $('storage').textContent = `Операция не выполнена: ${error.message}`;
    } finally {
      try { account = await casino.royalAccount(); } catch { account = undefined; }
      busy = false;
      render();
    }
  }
  $('spin').onclick = () => execute(async () => {
    const { board, legend, payout } = await casino.royalSpin(...selection());
    show(board);
    $('result').textContent = `${legend ? 'LEGEND. ' : ''}Выплата: $${fmt(payout)}`;
  });
  $('loan').onclick = () => {
    if (ask('Добавить $1 000 000 виртуального баланса и долга?')) return execute(() => casino.royalLoan());
  };
  $('repay').onclick = () => {
    if (!account) return;
    const { available, debt } = account.wallet;
    const maximum = available < debt ? available : debt;
    if (maximum < 1n) return;
    const value = input('Сумма возврата виртуального долга в целых долларах', String(maximum));
    if (value !== null && /^\d+$/.test(value.trim()) && BigInt(value) > 0n) {
      return execute(() => casino.royalRepay(BigInt(value)));
    }
  };
  $('mode').onchange = $('stake').onchange = render;
  show(royalDraw());
  render();
  account = await casino.royalAccount();
  $('storage').textContent = 'Сохранено на этом устройстве';
  render();
}

if (typeof window !== 'undefined') {
  const telegram = window.Telegram?.WebApp;
  telegram?.ready();
  telegram?.expand();
  createCasino(String(telegram?.initDataUnsafe?.user?.id || 'local'))
    .then((casino) => mountRoyal(casino))
    .catch((error) => {
      for (const id of ['spin', 'loan', 'repay']) document.getElementById(id).disabled = true;
      document.getElementById('storage').textContent = `Кошелёк недоступен: ${error.message}`;
    });
}
